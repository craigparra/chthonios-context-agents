import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ChthoniosError } from '../client.js';
import { CORE } from '../graph.js';
import { CONTEXT_API, enc, segment, tool } from './util.js';

// The contract with chthonios-context-agents-server: a person asks with one Event, an agent answers with another.
const REQUESTS = 'context-requests';
const CTX = 'context.chthonios.org/';
const AGENT = 'agent.chthonios.org/v1';
const EVAL = 'eval.chthonios.org/v1';
const FINISHED = 20;
const namespace = segment.default(REQUESTS).describe('The namespace that holds requests and results');
const path = (ns, kind, name) => `/namespaces/${enc(ns)}/${kind}${name ? `/${enc(name)}` : ''}`;

async function orNull(promise) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}

// Who is asking, or null when the server can't say
const person = (client) => client.sessionSubject().catch(() => null);

// A route's description, which offers its task to people, or undefined. dcterms:description is a language string.
function description(route) {
  const d = route.spec?.dcterms?.description;
  const text = typeof d === 'string' ? d : d?.value;
  return typeof text === 'string' && text ? text : undefined;
}

// The tasks on offer are the AgentRoutes with a description. A route keeps its task and inputs under spec.agent, and
// its description under spec.dcterms, as the kind stores them. A task is offered only when exactly one route matches
// it, because the agent server fails a request that several routes match. Routes without a description count too.
export async function tasks(client, ns) {
  const listed = await orNull(client.listAll(path(ns, 'AgentRoute'), { apiVersion: AGENT }));
  if (!listed) return { tasks: [], problems: ['this Chthonios server has no AgentRoute kind yet'] };
  const byTask = new Map();
  for (const r of listed.items) {
    const task = r.spec?.agent?.task;
    if (typeof task === 'string') byTask.set(task, [...(byTask.get(task) ?? []), r]);
  }
  const problems = [];
  const out = [];
  for (const [task, routes] of byTask) {
    const [only] = routes;
    if (routes.length > 1) {
      if (routes.some(description)) problems.push(`task ${task} matches several routes: ${routes.map((r) => r.metadata.name).join(', ')}`);
    } else if (description(only)) {
      out.push({ task, description: description(only), takes: [only.spec.agent.takes ?? []].flat() });
    }
  }
  return { tasks: out.sort((a, b) => (a.task < b.task ? -1 : a.task > b.task ? 1 : 0)), problems };
}

const involves = (event, subject) => [event.metadata?.annotations?.[CTX + 'participants'] ?? []].flat().includes(subject);

function outcome(event) {
  const { reason, time, context = {} } = event.spec;
  return reason === 'TaskCompleted'
    ? { state: 'completed', finished: time, answer: context.answer, evidence: context.evidence, ...(context.summary && { summary: context.summary }) }
    : { state: 'failed', finished: time, failure: context.failure };
}

export function register(server, ctxFor) {
  tool(server, 'request_task',
    'Ask for one named task on one Statement or on a whole corpus, as the task takes. Writes a request Event under the profile\'s login, and an agent works on it later, which can incur a model charge. Returns at once with {request, state}; read the result with open_work. Call it only when the user clearly asks for the work. To retry after an uncertain write, pass the same id.',
    {
      task: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(55).describe('A task listed by open_work, such as "ledger-field"'),
      statement: z.object({ namespace: segment, name: segment }).optional().describe('The Statement to work on, for a task that takes a statement'),
      corpus: z.object({ namespace: segment }).optional().describe('The corpus to work on, by its namespace, for a task that takes a corpus'),
      note: z.string().trim().min(1).max(500).describe('The request in the user\'s own words. Kept as a record and readable by others on the server. The agent does not see it'),
      id: z.uuid().optional().describe('Only for a retry: the id from the first attempt'),
      namespace,
    },
    async ({ profile, task, statement, corpus, note, id = randomUUID(), namespace: ns }) => {
      const { client } = ctxFor(profile);
      if (!statement === !corpus) throw new Error('give a statement or a corpus, not both or neither');
      const input = statement ? 'statement' : 'corpus';
      const offered = (await tasks(client, ns)).tasks;
      const chosen = offered.find((t) => t.task === task);
      if (!chosen) {
        throw new Error(`there is no task ${JSON.stringify(task)}. ${offered.length ? `The tasks are ${offered.map((t) => t.task).join(', ')}` : 'This server offers none yet'}`);
      }
      if (!chosen.takes.includes(input)) throw new Error(`task ${task} takes ${chosen.takes.join(' or ') || 'nothing a request can give'}, not a ${input}`);
      if (statement) {
        const source = await client.get(path(statement.namespace, 'Statement', statement.name), { apiVersion: CONTEXT_API });
        if (!source?.metadata?.annotations?.[CTX + 'evidence']) throw new Error(`Statement ${statement.name} has no evidence annotation for the task to work on`);
      } else {
        const found = await orNull(client.list(path(corpus.namespace, 'Corpus'), { apiVersion: EVAL, limit: 1 }));
        if (!found?.items?.length) throw new Error(`there is no corpus in ${corpus.namespace}`);
      }
      const target = statement ? { statement } : { corpus };
      const name = `request-${id}`;
      const read = () => orNull(client.get(path(ns, 'Event', name), { apiVersion: CORE }));
      const same = (event) => event?.spec?.reason === 'TaskRequested' && event.spec.context?.task === task
        && ['namespace', 'name'].every((k) => event.spec.context[input]?.[k] === target[input][k]);
      let stored = await read();
      if (!stored) {
        const subject = await person(client);
        try {
          await client.post('/resources', {}, {
            apiVersion: CORE, kind: 'Event',
            metadata: { namespace: ns, name, annotations: {
              [CTX + 'protocol']: '1', [CTX + 'process']: 'task', [CTX + 'transition']: 'requested',
              ...(subject && { [CTX + 'participants']: [subject] }),
            } },
            spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note, context: { task, ...target } },
          });
          stored = await read();
        } catch (e) {
          e.message += `. The request may or may not be stored. Retry with id ${id}`;
          throw e;
        }
      }
      if (!same(stored)) throw new Error(stored ? `request ${id} is already used for something else` : `The request was not stored. Retry with id ${id}`);
      return { request: { namespace: ns, name }, id, state: 'open' };
    });

  tool(server, 'open_work',
    'What the secretary needs on arrival: the tasks that can be requested, the caller\'s open requests, their latest results with evidence, and open intents that involve them. Read-only, with no model call. identified is false when the server does not know the caller; then everything in the namespace is listed and may belong to others.',
    { namespace },
    async ({ profile, namespace: ns }) => {
      const { client } = ctxFor(profile);
      const events = async (like) => (await orNull(client.listAll(path(ns, 'Event'), { apiVersion: CORE, w: `reason like ${like}%` })))?.items ?? [];
      const [offered, subject, work, intents] = await Promise.all([tasks(client, ns), person(client), events('Task'), events('Intent')]);
      const mine = (e) => !subject || involves(e, subject);
      const results = new Map(work.filter((e) => e.spec.reason !== 'TaskRequested').map((e) => [e.metadata.name, e]));
      // A check's items and summary are part of the check, not rows of their own. A check runs until its summary is in.
      const checkOf = (e) => e.metadata?.labels?.check;
      const state = (e) => {
        const result = results.get(`result-${e.metadata.name}`);
        if (!result) return { state: 'open' };
        const items = result.spec.reason === 'TaskCompleted' && result.spec.context?.items;
        if (!Array.isArray(items)) return outcome(result);
        const summary = results.get(`result-${e.metadata.name}-summary`);
        if (summary) return outcome(summary);
        const finished = work.filter((r) => r.spec.reason !== 'TaskRequested' && checkOf(r) === e.metadata.name
          && r.metadata.name !== `result-${e.metadata.name}-summary`).length;
        return { state: 'running', progress: { total: items.length, finished } };
      };
      const rows = work.filter((e) => e.spec.reason === 'TaskRequested' && !checkOf(e) && mine(e)).map((e) =>
        ({ request: e.metadata.name, ...e.spec.context, note: e.spec.note, requested: e.spec.time, ...state(e) }));
      const closed = new Set(intents.filter((e) => e.spec.reason === 'IntentClosed').map((e) => e.metadata.annotations?.[CTX + 'intent']));
      return {
        identified: !!subject, ...(subject && { person: subject }),
        tasks: offered.tasks,
        open: rows.filter((r) => r.state === 'open' || r.state === 'running').sort((a, b) => a.requested - b.requested),
        finished: rows.filter((r) => r.state !== 'open' && r.state !== 'running').sort((a, b) => b.finished - a.finished).slice(0, FINISHED),
        intents: intents.filter((e) => e.spec.reason === 'IntentOpened' && mine(e) && !closed.has(e.metadata.annotations?.[CTX + 'intent']))
          .map((e) => ({ intent: e.metadata.annotations?.[CTX + 'intent'], title: e.spec.note, opened: e.spec.time })),
        ...(offered.problems.length && { problems: offered.problems }),
      };
    });
}
