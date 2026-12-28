import { z } from 'zod';
import { clientReader, readSnapshot, strings } from '../../checks/snapshot.js';
import { writeClaim, writeUnit } from '../../checks/write.js';
import { writeStatement } from '../../checks/statement.js';
import { corpusWork, currentVerdicts } from '../../checks/work.js';
import { corpusSummary } from '../../checks/summary.js';
import { corpusReport } from '../../checks/report.js';
import { ACCEPT, personVerdict, recordVerdict } from '../../checks/verdict.js';
import { corpusRepairs } from '../../checks/repair.js';
import { answerSample, correctedFaults, currentAnswers, drawSample, openMisses, processOf, seenOf } from '../../checks/sample.js';
import { ChthoniosError } from '../client.js';
import { capturedUnits, judgedClaims } from '../../update/carry.js';
import { REQUESTS } from './requests.js';
import { CONTEXT_API, enc, segment, tool } from './util.js';

// Tools over one corpus: write a claim or unit out for a judge, list what a check has to judge, turn a judge's answer
// or a person's word into a Verdict, draw the passages a person checks, summarise the Verdicts, and report on the corpus.
// A local session and the agent server call the same ones. They only read, except that a report
// is uploaded when the caller asks to keep it.

const EVAL = 'eval.chthonios.org/v1';
const CORE = 'iac.chthonios.org/v1';

const namespace = segment.describe('The corpus namespace');
const member = segment.describe('The source member\'s name, such as "supplier-handbook"');

export async function notFound(promise, fallback) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return fallback;
    throw e;
  }
}

export const listVerdicts = async (client, ns) =>
  (await notFound(client.listAll(`/namespaces/${enc(ns)}/Verdict`, { apiVersion: EVAL }), { items: [] })).items;

// Every SpotCheck on the Chthonios server, because clean answers add up across corpora. One whose pack is older doesn't
// have the kind and says so, and then there are no answers yet. Any other error is one: the answers can't be read.
export async function listSpotChecks(client) {
  try { return (await client.listAll('/kinds/SpotCheck', { apiVersion: EVAL })).items; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 400 && /eval\.chthonios\.org\/v1\/SpotCheck not supported/i.test(e.body ?? '')) return [];
    throw e;
  }
}

const readAssessment = (client, s) =>
  notFound(client.get(`/namespaces/${enc(s.namespace)}/CorpusAssessment/${enc(`${s.corpus}-assessment`)}`, { apiVersion: EVAL }), undefined);

export const listEvents = async (client, requests) =>
  (await notFound(client.listAll(`/namespaces/${enc(requests)}/Event`, { apiVersion: CORE }), { items: [] })).items;

const byName = (events) => new Map(events.map((e) => [e.metadata?.name, e]));

// The items of one check that failed: each item request labelled part-of: <check>, with a TaskFailed result.
export async function checkFailures(client, check, requests = REQUESTS) {
  const items = await listEvents(client, requests);
  const events = byName(items);
  return items
    .filter((e) => e.metadata?.labels?.['part-of'] === check && e.spec?.reason === 'TaskRequested')
    .flatMap((e) => {
      const result = events.get(`result-${e.metadata.name}`);
      const { task, refs: [target] = [] } = e.spec.context ?? {};
      if (result?.spec?.reason !== 'TaskFailed' || !target?.part) return [];
      const id = task === 'check-claim' ? { claim: target.part } : { unit: target.part };
      return [{ member: target.name, ...id, failure: result.spec.context?.failure ?? 'failed' }];
    });
}

// The completed checks of one corpus namespace, oldest first, each with the items it found at fault or was unsure of,
// and those it couldn't judge. An older result doesn't list the latter.
export async function checkHistory(client, ns, requests = REQUESTS) {
  const items = await listEvents(client, requests);
  const events = byName(items);
  return items
    .flatMap((e) => {
      const { task, refs: [target] = [] } = e.spec?.context ?? {};
      if (e.spec?.reason !== 'TaskRequested' || task !== 'check-corpus' || target?.namespace?.toLowerCase() !== ns.toLowerCase()) return [];
      const final = events.get(`result-${e.metadata.name}-final`);
      if (final?.spec?.reason !== 'TaskCompleted') return [];
      const { faults = [], unsure = [], unchecked = [] } = final.spec.context?.output ?? {};
      const itemOf = ({ member, claim, unit }) => ({ member, ...(claim !== undefined ? { claim } : { unit }) });
      const listed = [...faults, ...unsure].map((f) => ({ ...itemOf(f), ...(f.judged !== undefined && { judged: f.judged }) }));
      return [{ check: e.metadata.name, finished: final.spec.time, listed, unchecked: unchecked.map(itemOf) }];
    })
    .sort((a, b) => a.finished - b.finished || a.check.localeCompare(b.check));
}

// What may still be repaired in a corpus, from its current Verdicts and its earlier checks.
export async function repairs(client, s, requests) {
  const summary = corpusSummary(s, await listVerdicts(client, s.namespace));
  return corpusRepairs(s, summary, await checkHistory(client, s.namespace, requests), await listSpotChecks(client));
}

async function drawn(client, s) {
  const [verdicts, spotChecks, assessment] = await Promise.all([listVerdicts(client, s.namespace), listSpotChecks(client), readAssessment(client, s)]);
  return { verdicts, spotChecks, assessment, sample: drawSample({ snapshot: s, verdicts, spotChecks, assessment }) };
}

export const SAMPLE_COUNT = 5;

// The sample that a person checks, with the next passages to ask about. left says how many there are in all.
export async function sample(client, s, { count = SAMPLE_COUNT } = {}) {
  const { sample: all } = await drawn(client, s);
  return { ...all, items: all.items.slice(0, count) };
}

async function lastReport(client, path) {
  const text = await notFound(client.getText(path), undefined);
  if (text === undefined) return undefined;
  try { return JSON.parse(text); } catch { return null; }
}

// The report on a corpus, compared with the last one kept. With keep, it is uploaded beside the corpus as
// <corpus>.report.json, in place of the last one.
export async function report(client, s, { keep = false, unsettled } = {}) {
  const at = `/namespaces/${enc(s.namespace)}`;
  const name = `${s.corpus}.report.json`;
  const [verdicts, spotChecks, assessment, { items }, previous] = await Promise.all([
    listVerdicts(client, s.namespace),
    listSpotChecks(client),
    readAssessment(client, s),
    notFound(client.listAll(`${at}/Assessment`, { apiVersion: EVAL }), { items: [] }),
    lastReport(client, `/documents/${enc(s.namespace)}/${enc(name)}`),
  ]);
  // Eval clears an Assessment whose Statement is gone when it next rescores.
  const assessments = items.filter(({ spec }) => !spec?.eval?.assesses?.name || s.stored.has(spec.eval.assesses.name.toLowerCase()));
  const summary = corpusSummary(s, verdicts);
  const out = corpusReport({ snapshot: s, summary: { ...summary, faults: correctedFaults(s, summary.faults, spotChecks) }, assessment, assessments, previous,
    sample: drawSample({ snapshot: s, verdicts, spotChecks, assessment }), open: openMisses(s, spotChecks), spotChecks, unsettled });
  if (!keep) return out;
  await client.uploadBytes(s.namespace, name, Buffer.from(JSON.stringify(out, null, 1) + '\n', 'utf8'), 'application/json');
  return { ...out, kept: name };
}

const UNSETTLED = "Eval hasn't assessed the corpus with all of its Verdicts, so its figures may be from before the newest.";
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

// When a Verdict was stored. One that an update carried over keeps the time it was given, so the server's time counts.
function storedAt(verdict) {
  const a = verdict.metadata?.annotations ?? {};
  const at = Number(a['iac.chthonios.org/modified-at'] ?? a['iac.chthonios.org/created-at']);
  return Math.max(at || 0, Date.parse(strings(verdict.spec?.prov?.generatedAtTime)[0]) || 0);
}

// Waits until eval's assessment is newer than the newest Verdict and counts as many checked claims and captured units as
// there are. A rescore that began before the last Verdicts can end after them. Eval gives its time in whole seconds. When
// the assessment is newer, but no count changes for stillMs, the two count differently, and waiting longer would change
// nothing.
// Returns undefined, or a note for the report when the counts never agreed.
export async function settle(client, ns, { waitMs = 300_000, everyMs = 5000, stillMs = 60_000 } = {}) {
  const end = Date.now() + waitMs;
  let last;
  for (;;) {
    const s = await readSnapshot(clientReader(client), ns);
    const [verdicts, assessment] = await Promise.all([listVerdicts(client, ns), readAssessment(client, s)]);
    const newest = Math.max(0, ...verdicts.map(storedAt));
    if (!newest) return undefined;
    const [time] = strings(assessment?.spec?.prov?.generatedAtTime);
    if (Date.parse(time) >= newest) {
      const { claimsChecked: claims, unitsCaptured: units } = assessment.spec.eval ?? {};
      const own = { claims: judgedClaims(s, verdicts), units: capturedUnits(s, verdicts) };
      if (claims === own.claims && units === own.units) return undefined;
      const now = [time, claims, units, own.claims, own.units, newest].join();
      if (last?.now !== now) last = { now, since: Date.now() };
      if (Date.now() - last.since >= stillMs) return `Eval's assessment is newer than every Verdict and counts ${claims ?? 'no'} checked claims and ${units ?? 'no'} units with nothing left out. The toolkit counts ${own.claims} and ${own.units}. Either the two count some differently, or eval is still assessing.`;
    } else last = undefined;
    if (Date.now() + everyMs > end) return UNSETTLED;
    await pause(everyMs);
  }
}

// What was written out, with the question it asks a judge and the revision of the source it was cut from.
const asked = (question, w) => (w.unchecked ? w : { ...w, question, revision: w.sourceDigest });

export function register(server, ctxFor) {
  const snapshot = (profile, ns) => readSnapshot(clientReader(ctxFor(profile).client), ns);

  tool(server, 'write_claim',
    'Write one claim of a corpus out as plain text, the way a judge sees it: its Statements by label, background, and the passage and context cut from the source by code. Read-only. Returns {text, statements, sourceDigest, context, question, revision}, or {unchecked} with the reason it can\'t be judged.',
    { namespace, member, claim: z.string().min(1).describe('The claim ID, such as "s02-c01"') },
    async ({ profile, namespace: ns, member: m, claim }) => asked('faithful', writeClaim(await snapshot(profile, ns), m, claim)));

  tool(server, 'write_statement',
    'Write one Statement out as a judge reads it: its claim, with references as namespace:name and literals as their value, beside its evidence annotation, as JSON. Read-only. Returns {text, statements, revision}.',
    { namespace, name: segment.describe('The Statement\'s name') },
    async ({ profile, namespace: ns, name }) => {
      const written = writeStatement(await ctxFor(profile).client.get(`/namespaces/${enc(ns)}/Statement/${enc(name)}`, { apiVersion: CONTEXT_API }));
      return { ...written, revision: written.statements[0].revision };
    });

  tool(server, 'write_unit',
    'Write one unit of a corpus out as plain text with every claim the ledger links to it, the way a judge of completeness sees it. Read-only. Returns {text, statements, sourceDigest, context, question, revision, seen}, or {unchecked} with the reason. seen is the digest of text that answer_sample takes.',
    { namespace, member, unit: z.string().min(1).describe('The unit ID, such as "u9-33de"') },
    async ({ profile, namespace: ns, member: m, unit }) => {
      const written = asked('complete', writeUnit(await snapshot(profile, ns), m, unit));
      return written.unchecked ? written : { ...written, seen: seenOf(written.text) };
    });

  tool(server, 'record_verdict',
    'Turn a judge\'s answer on one claim or unit into the Verdict to store. It stores nothing. Returns {resource}, or {refused} with the reason the answer can\'t be used, such as an omission that quotes words the unit doesn\'t have.',
    {
      request: z.looseObject({}).describe('The request\'s context: its first ref is the source member, with the claim or unit as its part'),
      prepared: z.looseObject({}).describe('What write_claim or write_unit returned'),
      judgement: z.looseObject({}).describe('The judge\'s {verdict, votes, answer, model, provider}'),
      versions: z.looseObject({}).optional().describe('The versions of the skill and persona that judged'),
    },
    async ({ request, prepared, judgement, versions }) => recordVerdict({ request, prepared, judgement, versions }));

  tool(server, 'overrule_verdict',
    'Make the Verdict that passes a claim or unit a check faulted or was unsure of. Call it only on the user\'s explicit word that the check is wrong, with their reason. It stores nothing: apply stores the result. Returns {resource}. Give claim or unit, not both. Refused unless the item\'s current Verdict fails or is unsure.',
    {
      namespace, member,
      claim: z.string().min(1).optional().describe('The claim ID, such as "s02-c01"'),
      unit: z.string().min(1).optional().describe('The unit ID, such as "u9-33de"'),
      reason: z.string().describe('The user\'s reason the check is wrong'),
    },
    async ({ profile, namespace: ns, member: m, claim, unit, reason }) => {
      if ((claim === undefined) === (unit === undefined)) throw new Error('Give claim or unit, and not both');
      if (!reason.trim()) throw new Error("The reason is blank. Give the user's reason");
      const s = await snapshot(profile, ns);
      const [question, id, write] = claim !== undefined ? ['faithful', claim, writeClaim] : ['complete', unit, writeUnit];
      const written = write(s, m, id);
      const what = `${claim !== undefined ? 'claim' : 'unit'} ${id} of ${m}`;
      if (written.unchecked) throw new Error(`Nothing to overrule: ${what} is unchecked: ${written.unchecked}`);
      const verdicts = await listVerdicts(ctxFor(profile).client, ns);
      const v = currentVerdicts(s, verdicts)({ question, member: m, claim, unit, written });
      if (!v) throw new Error(`Nothing to overrule: ${what} has no current Verdict`);
      if (v.spec.eval.answer === ACCEPT[question]) {
        throw new Error(`Nothing to overrule: the current Verdict of ${what} passes it`);
      }
      return personVerdict({ member: written.source, question, id, written, reason });
    });

  tool(server, 'corpus_sample',
    'Draw the passages of a corpus that a person checks, so that models aren\'t its only judges. Code draws them from the units found complete and the skipped ones, and the same records always give the same passages in the same order. The size is 30, then 10 once 100 clean answers have added up for the same genre and process, then 5 once 300 have. A miss in the genre puts it back to 30, and it stays 30 while the ledger doesn\'t say what wrote it. Read-only. Returns {seed, size, clean, answered, left, misses, answers, notShown, items}. items are the next passages not yet answered, each {member, unit, unitState, text, seen, reason}: text is the passage with its claims, seen is what answer_sample takes, and reason says why a skipped one was skipped. answers are the current answers, each {member, unit, unitState, answer, missing}. notShown are the passages too long to show, each {member, unit, unitState, reason}. Show them to the user one at a time, and never answer for them.',
    { namespace, count: z.number().int().min(1).optional().describe(`How many passages to give. Default: ${SAMPLE_COUNT}`) },
    async ({ profile, namespace: ns, count }) => sample(ctxFor(profile).client, await snapshot(profile, ns), { count }));

  tool(server, 'answer_sample',
    'Make the SpotCheck that records the user\'s answer on one passage of the sample. Call it only on the user\'s explicit word on that passage, in the user\'s own words. Never answer for them. Without missing, nothing in the passage is missing. With it, a unit that isn\'t skipped also gets the Verdict that fails it, so that it is repaired. The newest answer on a passage counts, and every answer stays in the record. A second miss on a passage replaces the first, so put everything that is missing in one answer. To correct one, call it again on the same unit: show the user the text of write_unit and give its seen. A corrected miss still starts the count of clean answers again. It stores nothing: apply stores every one of the resources. Returns {resources, text}: text says when a person\'s failing Verdict is still there after a correction, which overrule_verdict passes. Refused unless the unit is in the current sample, answered or not, and seen matches its text now.',
    {
      namespace, member,
      unit: z.string().min(1).describe('The unit ID, such as "u9-33de"'),
      seen: z.string().min(1).describe('The seen value that came with the text the user was shown'),
      missing: z.string().optional().describe('What is missing from the Statements, in the user\'s own words. Leave it out only when the user says that nothing is'),
    },
    async ({ profile, namespace: ns, member: m, unit, seen, missing }) => {
      const s = await snapshot(profile, ns);
      const { verdicts, spotChecks, assessment, sample: { seed, items, answers } } = await drawn(ctxFor(profile).client, s);
      const item = [...items, ...answers].find((i) => i.member === m && i.unit === unit);
      if (!item) throw new Error(`Unit ${unit} of ${m} isn't in the current sample. The corpus may have changed. Read corpus_sample again`);
      const written = writeUnit(s, m, unit);
      if (written.unchecked) throw new Error(`Unit ${unit} of ${m} can't be shown: ${written.unchecked}`);
      if (seenOf(written.text) !== seen) throw new Error(`The text of unit ${unit} of ${m} has changed since the user saw it. Read corpus_sample again, or write_unit to correct an answer, and show them the new text`);
      const from = s.members.find((x) => x.ref.name === m);
      const previous = currentAnswers(spotChecks)(from, from.ledger.units.find((u) => u.id === unit), () => written);
      const verdict = currentVerdicts(s, verdicts)({ question: 'complete', member: m, unit, written });
      return answerSample({ item, written, member: written.source, seed, process: processOf(s, m, verdicts, assessment), genre: from.genre, missing, previous, verdict }, new Date());
    });

  tool(server, 'corpus_work',
    'List what a check of a corpus has to judge: each claim with Statements and each claimed unit that has no current Verdict. Read-only. Returns {namespace, corpus, items, requests, current, unchecked}: requests[i] is the context of the check-claim or check-unit request for items[i]. With again, current Verdicts are ignored, except a person\'s.',
    { namespace, corpus: segment.optional().describe('The Corpus to check. Refused unless it is the namespace\'s current one'),
      again: z.boolean().optional().describe('Judge everything again. A person\'s current Verdict is still kept') },
    async ({ profile, namespace: ns, corpus, again = false }) => {
      const { client } = ctxFor(profile);
      const s = await snapshot(profile, ns);
      if (corpus !== undefined && corpus !== s.corpus) throw new Error(`${corpus} is not the current corpus of ${ns}. Link ${s.corpus}`);
      return corpusWork(s, await listVerdicts(client, ns), { again });
    });

  tool(server, 'corpus_summary',
    'Summarise the check of a whole corpus from its current Verdicts: how many claims and units passed, failed, were unsure or unchecked, each fault with its correction or omissions, each unsure item, how many a person passed, why anything is unchecked, and each unit the ledger records as a gap with its reason, with all of it written out in text. Read-only. With check, failures of that check\'s items explain what is unchecked.',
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

  tool(server, 'corpus_report',
    'Report on a whole corpus: eval\'s figures for completeness, fidelity, skipped and accounted-for units and its Statements, each with its counts, or unknown with the reason; the faults, unsure and unchecked items and gaps; each Statement the checks hold back, with the reason; each Statement escalated to a person and not yet decided; how much of the sample a person has answered, with each miss that no check carries in sample.open and each passage too long to show in sample.notShown; how many misses a person confirmed, by cause, in misses; and what changed since the last kept report. notes says where eval\'s counts and what is stored now disagree. text has it all written out, with the figures, the changes and what needs a person first. Read-only unless keep is given. Returns {namespace, corpus, figures, notes, faults, unsure, unchecked, gaps, heldBack, escalated, sample, misses, changes, text}, and kept with the document\'s name.',
    { namespace, keep: z.boolean().optional().describe('Upload the report as the document <corpus>.report.json in the namespace, in place of the last one. The next report is compared with it') },
    async ({ profile, namespace: ns, keep }) => report(ctxFor(profile).client, await snapshot(profile, ns), { keep }));

  tool(server, 'keep_report',
    'Report on a whole corpus once eval has caught up, and keep the report. It waits, up to 5 minutes, until eval has assessed the corpus with all of its Verdicts. If eval doesn\'t, or the two still count the checked claims differently after a minute, notes says so. Then it uploads the report as the document <corpus>.report.json in the namespace, in place of the last one. Returns what corpus_report does.',
    { namespace },
    async ({ profile, namespace: ns }) => {
      const { client } = ctxFor(profile);
      const unsettled = await settle(client, ns);
      return report(client, await snapshot(profile, ns), { keep: true, unsettled });
    });

  tool(server, 'corpus_repairs',
    'List what the checks of a corpus found that may still be repaired, and what is out of passes: a fault and an unsure item each get 3 repairs. A repair is counted for each new Verdict that the completed checks list for it since it last passed one, so a check that judges nothing anew counts none, and one that couldn\'t judge the item neither counts nor starts the count again. A check requested with again judges unchanged items anew, and uses up a pass. An item whose gap the ledger records is in gaps, not in repair, whatever its passes. A skipped unit in which a person found something missing has the state wrong-skip, and one that the ledger says is captured has the state missed. Each is listed until its state in the ledger changes or the person corrects the answer. A fault with judgedBy person is what a person found missing, or a claim that they found wrong, with their words as its reason. If it has corrected, they have since withdrawn it: don\'t repair it, but offer overrule_verdict. Read-only. Returns {namespace, repair, gaps, unchecked}: repair[i] has pass and of, gaps[i] has reason and recorded, which says the ledger already has the gap.',
    { namespace, requests: segment.optional().describe('The namespace that holds requests and results. Default: context-requests') },
    async ({ profile, namespace: ns, requests }) => repairs(ctxFor(profile).client, await snapshot(profile, ns), requests));
}
