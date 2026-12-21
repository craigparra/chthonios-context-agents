import { z } from 'zod';
import { clientReader, readSnapshot } from '../../checks/snapshot.js';
import { writeClaim, writeUnit } from '../../checks/write.js';
import { writeStatement } from '../../checks/statement.js';
import { corpusWork } from '../../checks/work.js';
import { corpusSummary } from '../../checks/summary.js';
import { ChthoniosError } from '../client.js';
import { CONTEXT_API, enc, segment, tool } from './util.js';

// Read-only tools over one corpus: write a claim or unit out for a judge, list what a check has to judge, and
// summarise the verdicts. A local session and the agent server call the same ones.

const EVAL = 'eval.chthonios.org/v1';
const CORE = 'iac.chthonios.org/v1';
const REQUESTS = 'context-requests';

const namespace = segment.describe('The corpus namespace');
const member = segment.describe('The source member\'s name, such as "supplier-handbook"');

async function notFound(promise, fallback) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return fallback;
    throw e;
  }
}

export const listVerdicts = async (client, ns) =>
  (await notFound(client.listAll(`/namespaces/${enc(ns)}/Verdict`, { apiVersion: EVAL }), { items: [] })).items;

// The items of one check that failed: each item request labelled check: <check>, with a TaskFailed result.
export async function checkFailures(client, check, requests = REQUESTS) {
  const { items } = await notFound(client.listAll(`/namespaces/${enc(requests)}/Event`, { apiVersion: CORE }), { items: [] });
  const byName = new Map(items.map((e) => [e.metadata?.name, e]));
  return items
    .filter((e) => e.metadata?.labels?.check === check && e.spec?.reason === 'TaskRequested')
    .flatMap((e) => {
      const result = byName.get(`result-${e.metadata.name}`);
      const target = e.spec.context?.claim ?? e.spec.context?.unit;
      if (result?.spec?.reason !== 'TaskFailed' || !target) return [];
      const id = e.spec.context.claim ? { claim: target.id } : { unit: target.id };
      return [{ member: target.member, ...id, failure: result.spec.context?.failure ?? 'failed' }];
    });
}

export function register(server, ctxFor) {
  const snapshot = (profile, ns) => readSnapshot(clientReader(ctxFor(profile).client), ns);

  tool(server, 'write_claim',
    'Write one claim of a corpus out as plain text, the way a judge sees it: its Statements by label, background, and the passage and context cut from the source by code. Read-only. Returns {text, statements, sourceDigest, context}, or {unchecked} with the reason it can\'t be judged.',
    { namespace, member, claim: z.string().min(1).describe('The claim ID, such as "s02-c01"') },
    async ({ profile, namespace: ns, member: m, claim }) => writeClaim(await snapshot(profile, ns), m, claim));

  tool(server, 'write_statement',
    'Write one Statement out as a judge reads it: its claim, with references as namespace:name and literals as their value, beside its evidence annotation, as JSON. Read-only. Returns {text, statements}.',
    { namespace, name: segment.describe('The Statement\'s name') },
    async ({ profile, namespace: ns, name }) => writeStatement(
      await ctxFor(profile).client.get(`/namespaces/${enc(ns)}/Statement/${enc(name)}`, { apiVersion: CONTEXT_API })));

  tool(server, 'write_unit',
    'Write one unit of a corpus out as plain text with every claim the ledger links to it, the way a judge of completeness sees it. Read-only. Returns {text, statements, sourceDigest, context}, or {unchecked} with the reason.',
    { namespace, member, unit: z.string().min(1).describe('The unit ID, such as "u9-33de"') },
    async ({ profile, namespace: ns, member: m, unit }) => writeUnit(await snapshot(profile, ns), m, unit));

  tool(server, 'corpus_work',
    'List what a check of a corpus has to judge: each claim with Statements and each claimed unit that has no current Verdict. Read-only. Returns {namespace, items, requests, current, unchecked}: requests[i] is the context of the check-claim or check-unit request for items[i]. With again, current Verdicts are ignored.',
    { namespace, again: z.boolean().optional().describe('Judge everything again') },
    async ({ profile, namespace: ns, again = false }) => {
      const { client } = ctxFor(profile);
      const s = await snapshot(profile, ns);
      return corpusWork(s, await listVerdicts(client, ns), { again });
    });

  tool(server, 'corpus_summary',
    'Summarise the check of a whole corpus from its current Verdicts: how many claims and units passed, failed, were unsure or unchecked, each fault with its correction or omissions, and why anything is unchecked. Read-only. With check, failures of that check\'s items explain what is unchecked.',
    {
      namespace,
      check: segment.optional().describe('The check-corpus request\'s name'),
      requests: segment.optional().describe('The namespace that holds requests and results. Default: context-requests'),
    },
    async ({ profile, namespace: ns, check, requests }) => {
      const { client } = ctxFor(profile);
      const s = await snapshot(profile, ns);
      const failures = check ? await checkFailures(client, check, requests) : [];
      return corpusSummary(s, await listVerdicts(client, ns), failures);
    });
}
