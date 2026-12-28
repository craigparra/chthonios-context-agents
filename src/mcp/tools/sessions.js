import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ChthoniosError } from '../client.js';
import { CORE, PARENT } from '../graph.js';
import { versionItem } from '../../kit/version.js';
import { refToKey } from '../refs.js';
import { CONTEXT_API, enc, segment, tool } from './util.js';

const graphInput = z.object({ namespace: segment, name: segment, kind: segment, apiVersion: z.string().min(1) });
const session = z.string().min(1).describe('Stable ID for this conversation or corpus run');
const setting = z.string().trim().min(1);
const execution = z.object({
  agent: setting.optional().describe('Agent or harness identifier reported by the host'),
  model: setting.optional().describe('Model identifier reported for this run'),
  reasoningLevel: setting.optional().describe('Configured reasoning effort reported for this run'),
  kit: z.array(z.string().refine(versionItem, 'a version name, such as "reconcile-0123456789ab", as load_skill returns it')).optional()
    .describe('The versions of skills, hook handlers or personas that load_skill returned and this run followed'),
}).strict().optional().describe('Known runtime settings. Omit unavailable values.');
const common = { graph: graphInput, session, execution };
const EXECUTION = 'context.chthonios.org/session-execution';
const reasons = [
  'IngestCompleted', 'IngestFailed',
  'ReviewCompleted', 'ReviewFailed', 'RevisionCompleted', 'RevisionFailed',
];
const digest = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 32);
const resourcePath = ref => `/namespaces/${enc(ref.namespace)}/${enc(ref.kind)}/${enc(ref.name)}`;
const get = (client, ref) => client.get(resourcePath(ref), { apiVersion: ref.apiVersion });
const document = (ref, spec, parent) => ({
  apiVersion: ref.apiVersion, kind: ref.kind,
  metadata: { namespace: ref.namespace, name: ref.name, ...(parent && { annotations: { [PARENT]: refToKey(parent) } }) },
  spec,
});

async function readExisting(client, ref) {
  try { return await get(client, ref); } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}

async function link(ctx, graph, object, predicate, stem = object.name) {
  const ref = { namespace: graph.namespace, apiVersion: CONTEXT_API, kind: 'Statement', name: stem + '-link' };
  await ctx.client.post('/resources', {}, document(ref, { subject: graph, predicate, object, context: graph }, graph));
  return ref;
}

export function register(server, ctxFor) {
  tool(server, 'session_actor', 'Identify the profile subject through IAM and create or reuse their vCard Individual. Supply orgGraph only when the user designates their employee graph.', {
    namespace: segment.describe('Namespace for the card unless orgGraph is supplied'), orgGraph: graphInput.optional(),
  }, async ({ profile, namespace, orgGraph }) => {
    const { client, cache } = ctxFor(profile);
    const subject = await client.sessionSubject();
    const card = { namespace: orgGraph?.namespace ?? namespace, apiVersion: 'vcard.chthonios.org/v1', kind: 'Individual', name: 'actor-' + digest(subject) };
    if (orgGraph) await get(client, orgGraph);
    const existing = await readExisting(client, card);
    if (!existing) {
      const schema = await cache.kindSchema(card.apiVersion, card.kind);
      if (!schema?.groups.vcard?.fn) throw new Error('The service needs vcard:Individual with vcard:fn');
      await client.post('/resources', {}, document(card, { vcard: { fn: subject } }, orgGraph));
    } else if (orgGraph && existing.metadata.annotations?.[PARENT] !== refToKey(orgGraph)) {
      await client.post(resourcePath(card) + '/-/annotations', { apiVersion: card.apiVersion }, { [PARENT]: refToKey(orgGraph) });
    }
    return { subject, card };
  });

  tool(server, 'save_session_transcript', 'Save the visible session turns as a text/plain Document under its graph and link it with a graph-context Statement. Reuse session to update a transcript.', {
    ...common, text: z.string().min(1), actor: graphInput.optional().describe('Card returned by session_actor'),
  }, async ({ profile, graph, session, text, actor, execution }) => {
    const ctx = ctxFor(profile);
    await get(ctx.client, graph);
    const predicate = await ctx.resolver.ref('dcterms:hasPart');
    const contributor = actor && await ctx.resolver.ref('dcterms:contributor');
    const stem = 'session-' + digest(refToKey(graph), session);
    // The link refers to the document, and a Statement's reference allows no dot in a name, so it has no extension.
    const ref = { namespace: graph.namespace, kind: 'Document', apiVersion: CORE, name: stem };
    // Upload can replace Document metadata. Keep previously recorded settings on a legacy retry.
    const previous = await readExisting(ctx.client, ref);
    const recorded = execution ? JSON.stringify(execution) : previous?.metadata?.annotations?.[EXECUTION];
    const { url } = await ctx.client.uploadBytes(graph.namespace, ref.name, text, 'text/plain');
    // The parent-upload route infers the parent's API group from kind alone.
    await ctx.client.post(resourcePath(ref) + '/-/annotations', { apiVersion: CORE }, { [PARENT]: refToKey(graph), ...(recorded && { [EXECUTION]: recorded }) });
    const saved = await get(ctx.client, ref);
    if (saved.metadata?.annotations?.[PARENT] !== refToKey(graph)) throw new Error('Uploaded transcript has an unexpected parent');
    const statement = await link(ctx, graph, ref, predicate, stem);
    if (actor) {
      const attribution = { ...statement, name: stem + '-actor-' + digest(refToKey(actor)) };
      await ctx.client.post('/resources', {}, document(attribution, { subject: ref, predicate: contributor, object: actor, context: graph }, graph));
    }
    return { document: ref, url, statement };
  });

  tool(server, 'record_graph_event', 'Record one outcome per graph-level ingest, review round or revision. Summarize changes, decisions and outstanding work in the note. Reuse the workflow ID and timestamp if recording is retried.', {
    ...common, workflow: z.string().min(1).describe('Stable ID for the whole workflow attempt or review round'), reason: z.enum(reasons), note: z.string().min(1),
    time: z.number().int().nonnegative().describe('Occurrence time in epoch milliseconds'),
    actor: graphInput.optional().describe('Card returned by session_actor'),
  }, async ({ profile, graph, session, workflow, reason, note, time, actor, execution }) => {
    const ctx = ctxFor(profile);
    await get(ctx.client, graph);
    const predicate = await ctx.resolver.ref('dcterms:hasPart');
    const ref = { namespace: graph.namespace, apiVersion: CORE, kind: 'Event', name: 'activity-' + digest(refToKey(graph), session, workflow) };
    const recorded = execution ?? (await readExisting(ctx.client, ref))?.spec?.context?.execution;
    const spec = { type: reason.endsWith('Failed') ? 'Error' : 'Normal', reason, note, time,
      action: reason.startsWith('Review') ? 'review' : reason.startsWith('Revision') ? 'revise' : 'ingest',
      reporter: 'chthonios-context-agents', context: { session, workflow, ...(actor && { actor }), ...(recorded && { execution: recorded }) } };
    await ctx.client.post('/resources', {}, document(ref, spec, graph));
    return { event: ref, statement: await link(ctx, graph, ref, predicate) };
  });

  tool(server, 'graph_children', 'List direct children by their fully qualified kind and parent, including Statements stored in other namespaces.', {
    graph: graphInput, kind: segment, apiVersion: z.string(), offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().positive().max(200).default(100),
  }, async ({ profile, graph, kind, apiVersion, offset, limit }) => {
    const { items, count, url } = await ctxFor(profile).client.list('/kinds/' + enc(kind), {
      apiVersion, w: 'parent = ' + refToKey(graph), offset, limit,
    });
    return { items, count, url, truncated: offset + items.length < count };
  });

  tool(server, 'graph_activity', 'Read a chronological page of session events for an ontologist, earliest first.', {
    graph: graphInput, offset: z.number().int().nonnegative().default(0), limit: z.number().int().positive().max(200).default(100),
  }, async ({ profile, graph, offset, limit }) => {
    const { items } = await ctxFor(profile).client.listAll('/namespaces/' + enc(graph.namespace) + '/Event', {
      apiVersion: CORE, w: 'parent = ' + refToKey(graph),
    });
    const events = items.filter(e => e.spec?.reporter === 'chthonios-context-agents')
      .sort((a, b) => a.spec.time - b.spec.time || a.metadata.name.localeCompare(b.metadata.name));
    return { count: events.length, events: events.slice(offset, offset + limit).map(({ spec, metadata }) => ({
      name: metadata.name, time: spec.time, reason: spec.reason, note: spec.note, ...spec.context,
    })), truncated: offset + limit < events.length };
  });
}
