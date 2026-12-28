import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { decidedAs } from '../../checks/report.js';
import { openMisses } from '../../checks/sample.js';
import { clientReader, CTX, EVAL, isStatus, key, readSnapshot, strings } from '../../checks/snapshot.js';
import { clean } from '../../checks/workspace.js';
import { splitUnits, SPLITTER } from '../../ledger/units.js';
import { assemble, heldOnly, ledgerName, ledgerText, linksOf, madeHere, placeKept, placer, readParts, shortReason, staleLabels, thingsOf, withUnits, wordsAtRisk } from '../../update/assemble.js';
import { passageBrief, termsToRead } from '../../update/brief.js';
import { carryVerdicts } from '../../update/carry.js';
import { planUpdate } from '../../update/plan.js';
import { ChthoniosError } from '../client.js';
import { listEvents, listSpotChecks, listVerdicts, notFound } from './corpus.js';
import { REQUESTS, requestTask } from './requests.js';
import { enc, mapLimit, segment, tool } from './util.js';

// Takes a new version of a corpus's source from upload to stored. update_work lists the changed passages, passage_brief
// writes one out for a model, and finish_update stores the version when each has an answer. Until its member names the
// new file, readers and eval see the old version. Every step can run again: names come from content, and what is stored
// already is left alone.

const CORE = 'iac.chthonios.org/v1';
const REVISION = 'iac.chthonios.org/revision';
const AT_ONCE = 8;
const ROUNDS = 4;
// Eval holds a corpus it has read for 10 seconds. The links to new evidence wait longer than that after the switch, or eval
// could accept a new claim by the old ledger, which doesn't have it. Tests shorten it.
export const timing = { evalHoldsMs: 12_000 };
const RUNNING = 7 * 24 * 3600 * 1000; // an update without an end is given up after this
const PASSAGE = /^(.+)#(u\d+-[0-9a-f]{4})-([1-9]\d*)$/;

const sha = (data) => createHash('sha256').update(data).digest('hex');
const at = (ns, kind, name) => `/namespaces/${enc(ns)}/${enc(kind)}${name === undefined ? '' : `/${enc(name)}`}`;
const lc = (s) => String(s ?? '').toLowerCase();
const passageOf = (file, g) => `${file}#${g.units[0]}-${g.units.length}`;
const AGAIN = 'Run "chth-ctx corpus update" again';
const read = (client, apiVersion, ns, kind, name) => notFound(client.get(at(ns, kind, name), { apiVersion }), undefined);
const apply = (client, doc) => client.post('/resources', {}, doc);

function memberOf(s, name) {
  const m = s.members.find((x) => x.ref.name === name);
  if (!m) throw new Error(`the corpus has no member ${name}`);
  return m;
}

function readable(bytes, what) {
  let units;
  try { units = splitUnits(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); } catch (e) { throw new Error(`${what} can't be read as a source: ${e.message}`); }
  if (!units.length) throw new Error(`${what} is empty`);
}

async function fileBytes(client, ns, file) {
  const bytes = await clientReader(client).file(ns, file);
  if (!bytes) throw new Error(`there is no document ${ns}/${file}`);
  return bytes;
}

// The plan of an update, with what its briefs need. s is the corpus with the old version.
async function planned(client, s, member, bytes) {
  const m = memberOf(s, member);
  if (m.ledger.splitter !== SPLITTER) throw new Error(`the ledger of ${member} was made with the splitter ${m.ledger.splitter}, and this one is ${SPLITTER}, so its units can't be compared. Ingest the source again`);
  const old = heldOnly(s);
  const [verdicts, spotChecks] = await Promise.all([listVerdicts(client, s.namespace), listSpotChecks(client)]);
  const plan = planUpdate({ snapshot: old, member, bytes, verdicts, misses: openMisses(old, spotChecks) });
  return { old, plan, verdicts };
}
const readTerms = async (client, old) =>
  (await mapLimit(termsToRead(old), AT_ONCE, (r) => read(client, r.apiVersion, r.namespace ?? old.namespace, r.kind, r.name))).filter(Boolean);
const briefOf = ({ old, terms }, member, source, g) => passageBrief(old, { member, source, ...g, terms });

// The update-corpus requests of one member, oldest first. from and to are the versions that update_work recorded.
function updatesOf(events, ns, member) {
  const byName = new Map(events.map((e) => [e.metadata?.name, e]));
  return events.flatMap((e) => {
    const { task, refs: [ref] = [] } = e.spec?.context ?? {};
    if (e.spec?.reason !== 'TaskRequested' || task !== 'update-corpus' || lc(ref?.namespace) !== lc(ns) || lc(ref?.name) !== lc(member)) return [];
    const { name } = e.metadata;
    const [first, last] = [byName.get(`result-${name}`), byName.get(`result-${name}-final`)];
    const { from, to } = outputOf(first);
    const failed = first?.spec?.reason === 'TaskFailed' || last?.spec?.reason === 'TaskFailed';
    return [{ name, time: e.spec.time, file: ref.part, from, to, failed, planFailed: first?.spec?.reason === 'TaskFailed', done: last?.spec?.reason === 'TaskCompleted' }];
  }).sort((a, b) => a.time - b.time || (a.name < b.name ? -1 : 1));
}
// The agents server puts what a tool gives beside its requests in output, and this tool names it output too.
function outputOf(result) {
  const out = result?.spec?.context?.output;
  return out?.output ?? out ?? {};
}

// The last update to this file, when it ended after the member took the file, with something left to do.
function unfinished(updates, file) {
  const last = updates.findLast((u) => u.file === file && u.from && u.from.sha256 !== u.to?.sha256);
  return last?.done ? undefined : last;
}

// The name a new version is stored under: the current file's, with the digest of the new bytes.
export function versionedName(m, sha256) {
  const { dir, name, ext } = path.posix.parse(m.file);
  const own = `.${m.sha256.slice(0, 8)}`;
  return path.posix.join(dir, `${name.endsWith(own) ? name.slice(0, -own.length) : name}.${sha256.slice(0, 8)}${ext}`);
}

// Uploads a new version of a member's source, and asks for the update. Returns { file, requested, said }.
export async function startUpdate(client, ns, member, bytes, { now = Date.now() } = {}) {
  readable(bytes, 'the file');
  const s = await readSnapshot(clientReader(client), ns);
  const m = memberOf(s, member);
  const sha256 = sha(bytes);
  const same = sha256 === m.sha256;
  const file = same ? m.file : versionedName(m, sha256);
  const updates = updatesOf(await listEvents(client, REQUESTS), ns, member);
  const running = updates.findLast((u) => u.file === file && !u.done && !u.failed && now - u.time < RUNNING);
  if (running) return { file, said: `${running.name} is already updating ${member} to this version, so nothing is requested` };
  if (same && !unfinished(updates, file)) return { file, said: `${member} already has this version, so nothing is requested` };
  if (!same) await client.uploadBytes(ns, file, bytes, file.endsWith('.txt') ? 'text/plain' : 'text/markdown');
  const { apiVersion, kind, namespace, name } = m.ref;
  const { request } = await requestTask(client, { task: 'update-corpus', refs: [{ apiVersion, kind, namespace, name, part: file }], note: `Update ${name} to ${file}` });
  return { file, requested: request.name, said: `requested ${request.name}${same ? ', to finish an earlier update to this version' : ''}` };
}

// The passages that a model has to turn into claims, one request for each.
export async function updateWork(client, ns, member, file) {
  const s = await readSnapshot(clientReader(client), ns);
  const m = memberOf(s, member);
  const bytes = await fileBytes(client, ns, file);
  readable(bytes, file);
  const to = { file, sha256: sha(bytes) };
  if (to.sha256 === m.sha256) {
    const left = unfinished(updatesOf(await listEvents(client, REQUESTS), ns, member), m.file);
    return { requests: [], output: { from: left?.from ?? to, to: { ...to, file: m.file }, passages: 0 } };
  }
  const { plan } = await planned(client, s, member, bytes);
  const { apiVersion, kind, namespace, name } = m.ref;
  return {
    requests: plan.segments.map((g) => ({ task: 'ingest-passages', refs: [{ apiVersion, kind, namespace, name, part: passageOf(file, g) }] })),
    output: { from: { file: m.file, sha256: m.sha256 }, to, passages: plan.segments.length },
  };
}

export async function passageText(client, ns, member, part) {
  const [, file, first, count] = PASSAGE.exec(part) ?? [];
  if (!file) return { unchecked: `${part} isn't a passage: give <file>#<first unit>-<count>` };
  const s = await readSnapshot(clientReader(client), ns);
  const bytes = await fileBytes(client, ns, file);
  const { old, plan } = await planned(client, s, member, bytes);
  const g = plan.segments.find((x) => x.units[0] === first && x.units.length === Number(count));
  if (!g) return { unchecked: 'the corpus has changed since this passage was listed, so it is no longer one to ask about' };
  return briefOf({ old, terms: await readTerms(client, old) }, member, bytes, g);
}

// What update_work planned, and what came of each part.
async function readRequest(client, requests, name) {
  const [event, result] = await Promise.all([name, `result-${name}`].map((n) => read(client, CORE, requests, 'Event', n)));
  if (!event) throw new Error(`there is no request ${requests}/${name}`);
  const { from, to } = outputOf(result);
  if (!from || !to) throw new Error(`${name} has no result that says which version it was planned from`);
  const parts = await mapLimit(result.spec.context.items ?? [], AT_ONCE, async (item) => {
    const [asked, got] = await Promise.all([item, `result-${item}`].map((n) => read(client, CORE, requests, 'Event', n)));
    if (!got) throw new Error(`the passage ${item} has no result yet`);
    const c = got.spec?.context ?? {};
    const part = asked?.spec?.context?.refs?.[0]?.part;
    if (got.spec?.reason !== 'TaskCompleted') return { part, failure: [c.failure ?? 'failed', c.detail].filter(Boolean).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(': ') };
    return { part, answer: c.answer, revision: c.judged?.revision, model: c.model };
  });
  return { event, from, to, parts };
}

// The claims that went, each with the old unit that held it.
function wentOf(m, units) {
  const held = new Set(units.flatMap((u) => u.claims ?? []));
  const went = new Map();
  for (const u of m.ledger.units) for (const c of u.claims ?? []) if (!held.has(c) && !went.has(c)) went.set(c, u.id);
  return went;
}

// Works the whole new version out from the old one and the answers. It stores nothing. Refuses when the answers are to
// other questions than the corpus now asks.
async function compose(client, s, job) {
  const { ns, member, bytes, to, parts } = job;
  const { old, plan, verdicts } = await planned(client, s, member, bytes);
  const terms = await readTerms(client, old);
  const byPart = new Map(parts.map((p) => [p.part, p]));
  const own = plan.segments.map((g) => byPart.get(passageOf(to.file, g)));
  const changed = `the corpus has changed since the update was planned, so its answers don't fit. Nothing was switched. ${AGAIN}`;
  if (own.length !== parts.length || own.includes(undefined)) throw new Error(changed);
  plan.segments.forEach((g, i) => {
    if (own[i].failure === undefined && own[i].revision !== briefOf({ old, terms }, member, bytes, g).revision) throw new Error(changed);
  });
  const got = readParts({ old, plan, bytes, parts: own, terms });
  const candidates = thingsOf({ old, terms, read: got });
  const forms = candidates.flatMap((byId) => [...byId.values()].flat());
  const stored = new Map((await mapLimit(forms, AT_ONCE, (r) => read(client, r.apiVersion, ns, r.kind, r.metadata.name))).filter(Boolean)
    .map((r) => [lc(key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind })), r]));
  const raw = await clientReader(client).list(CTX, ns, 'Statement');
  const went = wentOf(memberOf(old, member), plan.units);
  const kept = old.statements.filter((x) => x.member === member && went.has(x.claim)).flatMap((x) => {
    const status = decidedAs(s.statuses, x.name);
    return status ? [{ statement: x.name, status, was: went.get(x.claim) }] : [];
  });
  const built = assemble({ old, member, bytes, file: to.file, sha256: to.sha256, plan, read: got, candidates, stored, raw, verdicts, kept, models: own.map((p) => p.model).filter(Boolean) });
  const names = new Set(raw.map((x) => lc(x.metadata.name)));
  const evidence = new Set((await clientReader(client).list(EVAL, ns, 'Evidence')).map((x) => lc(x.metadata.name)));
  const pending = [
    ['things', built.things.filter((r) => !stored.has(lc(key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }))))],
    ['Statements', built.statements.filter((x) => !names.has(lc(x.metadata.name)))],
    ['statuses', built.statuses.filter((x) => !names.has(lc(x.metadata.name)))],
    ['evidence', built.evidence.filter((x) => !evidence.has(lc(x.metadata.name)))],
  ].filter(([, docs]) => docs.length);
  const ledger = Buffer.from(ledgerText(built.ledger));
  const there = await clientReader(client).file(ns, ledgerName(to.file, to.sha256));
  return { ...built, plan, pending, ledger, ledgerStored: !!there && Buffer.compare(Buffer.from(there), ledger) === 0 };
}

async function storeAll(client, what, docs) {
  const { missing, batches, reapplyBatches } = await client.applyYaml(docs);
  const { error } = [...reapplyBatches, ...batches].find((b) => b.error) ?? {};
  if (missing.length) throw new Error(`not all ${what} were stored${error ? `: ${error}` : ''}. Run finish_update again`);
}

// Points the member at the new file, if nothing has changed it since it was read. Returns false when something has.
async function switchTo(client, m, from, to) {
  const { apiVersion, kind, namespace, name } = m.ref;
  const doc = await client.get(at(namespace, kind, name), { apiVersion });
  const mark = `/documents/${namespace}/`;
  const uri = doc.spec?.bibo?.uri;
  const [text] = strings(uri);
  if (decodeURIComponent(text?.split(mark)[1] ?? '') !== from.file) return false;
  const next = text.slice(0, text.indexOf(mark) + mark.length) + to.file.split('/').map(enc).join('/');
  const value = (v) => (typeof v === 'string' ? next : { ...v, value: next });
  const kept = clean(doc);
  const revision = doc.metadata.annotations?.[REVISION];
  try {
    await apply(client, { ...kept,
      metadata: { ...kept.metadata, annotations: { ...kept.metadata.annotations, ...(revision !== undefined && { [REVISION]: revision }) } },
      spec: { ...doc.spec, bibo: { ...doc.spec.bibo, uri: Array.isArray(uri) ? uri.map((v, i) => (i ? v : value(v))) : value(uri) } } });
  } catch (e) {
    if (e instanceof ChthoniosError && e.status === 409) return false;
    throw e;
  }
  return true;
}

// Refuses when another version was asked for after this one. An update whose plan failed doesn't count.
async function newerThan(client, { requests, request, ns, member }) {
  const updates = updatesOf(await listEvents(client, requests), ns, member);
  const own = updates.findIndex((u) => u.name === request);
  return { updates, newer: own < 0 ? undefined : updates.slice(own + 1).findLast((u) => !u.planFailed) };
}
async function refuseOlder(client, job) {
  const { newer } = await newerThan(client, job);
  if (newer) throw new Error(`${newer.name} asks for a newer version (${newer.file}) of ${job.member}, so ${job.to.file} isn't taken`);
}

// The corpus as it was before the switch. Its Statements are there until its Verdicts have been carried.
async function before(client, live, member, from) {
  const reader = clientReader(client);
  const [bytes, ledgerBytes] = [await reader.file(live.namespace, from.file), await reader.file(live.namespace, ledgerName(from.file, from.sha256))];
  if (!bytes || sha(bytes) !== from.sha256 || !ledgerBytes) throw new Error(`the earlier version ${from.file} or its ledger can't be read, so what it leaves can't be worked out`);
  return { ...live, members: live.members.map((m) => (m.ref.name === member
    ? { ...m, file: from.file, bytes, ledgerBytes, sha256: from.sha256, source: new TextDecoder('utf-8', { fatal: true }).decode(bytes), ledger: JSON.parse(Buffer.from(ledgerBytes).toString('utf8')) } : m)) };
}

const pointsAt = (x, ns) => (t) => t?.kind === 'Statement' && lc(t.namespace ?? ns) === lc(ns) && lc(t.name) === lc(x);
const isLink = (p) => p?.namespace === 'eval' && (p.name === 'supports' || p.name === 'refutes');

// All that follows the switch. live is the corpus with the new version. Nothing that a rerun needs goes before the
// Verdicts are stored.
async function settleVersion(client, live, job) {
  const { ns, member, bytes, from, to } = job;
  const reader = clientReader(client);
  const was = await before(client, live, member, from);
  const { old, plan, verdicts } = await planned(client, was, member, bytes);
  const now = heldOnly(live);
  const m = memberOf(now, member);
  const carried = carryVerdicts(old, now, verdicts, plan.alignment);
  for (const v of carried.store) await apply(client, v);

  // The evidence of the new claims counts only from here. The live ledger holds them, so eval sees them as unchecked.
  let raw = await reader.list(CTX, ns, 'Statement');
  const oldClaims = new Set(memberOf(old, member).ledger.units.flatMap((u) => u.claims ?? []));
  const fresh = [...new Set(m.ledger.units.flatMap((u) => u.claims ?? []))].filter((c) => !oldClaims.has(c));
  const rawOf = new Map(raw.map((x) => [x.metadata.name, x]));
  const links = fresh.flatMap((c) => linksOf(c, now.statements.filter((x) => x.member === member && x.claim === c).map((x) => rawOf.get(x.name)).filter(Boolean)));
  const missing = links.filter((x) => !rawOf.has(x.metadata.name));
  if (missing.length) {
    await new Promise((go) => { setTimeout(go, Math.max(0, job.switchedAt + timing.evalHoldsMs - Date.now())); });
    await storeAll(client, 'links', missing);
  }

  // What went: the claims of each version that an update took over from, and those of updates that never finished. A
  // newer update may be storing its own, so then those stay for it.
  const { updates, newer } = await newerThan(client, job);
  const left = new Set(oldClaims);
  for (const u of updates) {
    const text = u.from && u.from.sha256 !== from.sha256 && await reader.file(ns, ledgerName(u.from.file, u.from.sha256));
    if (text) for (const x of JSON.parse(Buffer.from(text).toString('utf8')).units ?? []) for (const c of x.claims ?? []) left.add(c);
  }
  const held = new Set(live.members.flatMap((x) => x.ledger.units.flatMap((u) => u.claims ?? [])));
  const again = await readSnapshot(reader, ns);
  if (memberOf(again, member).sha256 !== to.sha256) throw new Error(`${member} has another version now, so nothing more is removed`);
  const going = again.statements.filter((x) => x.member === member && !held.has(x.claim) && (left.has(x.claim) || (!newer && madeHere(x.claim))));

  // A status that a person set keeps its Statement, even one set since the version was worked out.
  const unitOf = wentOf(memberOf(old, member), m.ledger.units);
  const statusIn = (x) => decidedAs(again.statuses, x.name);
  const kept = going.filter(statusIn).map((x) => ({ statement: x.name, status: statusIn(x), was: unitOf.get(x.claim) }));
  const units = structuredClone(m.ledger.units);
  const place = placer({ oldUnits: memberOf(old, member).ledger.units, units, plan });
  let placed = placeKept(units, kept, place);
  let ledger = ledgerText(m.ledger);
  const saveLedger = async () => {
    const text = ledgerText(withUnits(m.ledger, units));
    if (text === ledger) return;
    await client.uploadBytes(ns, ledgerName(to.file, to.sha256), Buffer.from(text), 'application/json');
    ledger = text;
  };
  await saveLedger();

  raw = await reader.list(CTX, ns, 'Statement');
  const del = (apiVersion, kind, name) => notFound(client.del(at(ns, kind, name), { apiVersion }), undefined);
  const removed = { statements: 0, verdicts: 0 };
  // Before the Statements, because a rerun can only tell which words a person said, and to whom, while they are here.
  const byName = new Map(verdicts.map((v) => [v.metadata.name, v]));
  const unplaced = [];
  for (const name of carried.remove) {
    const v = byName.get(name);
    if (wordsAtRisk(v, plan, units)) {
      unplaced.push({ verdict: name, words: strings(v.spec.rdfs?.comment)[0] });
      continue;
    }
    await del(EVAL, 'Verdict', name);
    removed.verdicts += 1;
  }
  for (const x of going) {
    if (statusIn(x)) continue;
    const about = raw.filter((r) => r.metadata.name !== x.name && ((isLink(r.spec?.predicate) && [r.spec.object].flat().some(pointsAt(x.name, ns))) || (isStatus(r.spec?.predicate) && [r.spec.subject].flat().some(pointsAt(x.name, ns)))));
    // Once more, just before it goes.
    const status = await read(client, CTX, ns, 'Statement', `${x.name}-status`);
    const said = [status?.spec?.object].flat()[0];
    const late = said?.name && decidedAs(new Map([[lc(x.name), `${said.namespace ?? ns}:${said.name}`]]), x.name);
    if (late) {
      placed = [...placed, ...placeKept(units, [{ statement: x.name, status: late, was: unitOf.get(x.claim) }], place)];
      await saveLedger();
      continue;
    }
    // The Statement goes last, so that a rerun finds what is left of it.
    for (const r of [...about.filter((r) => isLink(r.spec.predicate)), ...about.filter((r) => isStatus(r.spec.predicate))]) await del(CTX, 'Statement', r.metadata.name);
    await del(CTX, 'Statement', x.name);
    removed.statements += 1;
  }
  return { old, now, plan, units, fresh, carried, links, kept: placed, unplaced, removed };
}

// One check of the whole corpus, under a name made from the update's. Returns its name, and whether this made it.
async function requestCheck(client, { requests, request, event }, s) {
  const h = sha(`check after ${request}`);
  const name = `request-${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  if (await read(client, CORE, requests, 'Event', name)) return { check: name, made: false };
  const participants = event.metadata.annotations?.['context.chthonios.org/participants'];
  await apply(client, {
    apiVersion: CORE, kind: 'Event',
    metadata: { namespace: requests, name, annotations: {
      'context.chthonios.org/protocol': '1', 'context.chthonios.org/process': 'task', 'context.chthonios.org/transition': 'requested', ...(participants && { 'context.chthonios.org/participants': participants }) } },
    spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note: `Check the corpus after ${request}`,
      context: { task: 'check-corpus', refs: [{ apiVersion: EVAL, kind: 'Corpus', namespace: s.namespace, name: s.corpus }] } },
  });
  return { check: name, made: true };
}

// Stores the new version of a member's source, when each changed passage has an answer or a failure.
export async function finishUpdate(client, { namespace: ns, member, part: file, request, requests = REQUESTS }) {
  const { event, from, to, parts } = await readRequest(client, requests, request);
  if (to.file !== file) throw new Error(`${request} is for ${to.file}, not ${file}`);
  if (from.sha256 === to.sha256) return { member, from, to, changed: false };
  const bytes = await fileBytes(client, ns, file);
  if (sha(bytes) !== to.sha256) throw new Error(`${file} has changed since the update was planned. ${AGAIN}`);
  const job = { ns, member, bytes, from, to, parts, request, requests, event, switchedAt: Date.now() };
  const reader = clientReader(client);

  let live = await readSnapshot(reader, ns);
  let built;
  if (memberOf(live, member).sha256 !== to.sha256) {
    let switched = false;
    // Each round works everything out from what is stored at that moment. Only a round that finds nothing left to store
    // may switch, so what people did meanwhile is in it.
    for (let round = 1; !switched; round++) {
      if (round > ROUNDS) throw new Error(`the corpus kept changing while ${file} was stored, so ${member} still has ${from.file}. Run finish_update again`);
      if (round > 1) live = await readSnapshot(reader, ns);
      if (memberOf(live, member).sha256 !== from.sha256) throw new Error(`${member} no longer has ${from.file}, which the update was planned from, so ${file} isn't taken. ${AGAIN}`);
      await refuseOlder(client, job);
      built = await compose(client, live, job);
      for (const [what, docs] of built.pending) await storeAll(client, what, docs);
      if (!built.ledgerStored) await client.uploadBytes(ns, ledgerName(to.file, to.sha256), built.ledger, 'application/json');
      if (built.pending.length || !built.ledgerStored) continue;
      await refuseOlder(client, job);
      switched = await switchTo(client, memberOf(live, member), from, to);
      job.switchedAt = Date.now();
    }
    live = await readSnapshot(reader, ns);
    if (memberOf(live, member).sha256 !== to.sha256) throw new Error(`${member} doesn't have ${file} after the switch. Run finish_update again`);
  } else {
    // An earlier run made the switch. What it said of the answers can be worked out again while the old version is whole.
    try { built = await compose(client, await before(client, live, member, from), job); } catch { /* said below */ }
  }

  const done = await settleVersion(client, live, job);
  const { check, made } = await requestCheck(client, job, live);
  // Removing is the only thing that nothing else has eval look at.
  const notes = [];
  if (done.removed.statements && !made) {
    const [any] = done.now.statements;
    try { if (any) await client.post(`${at(ns, 'Statement', any.name)}/rescore`, { apiVersion: CTX }); } catch (e) { notes.push(`eval wasn't asked to rescore: ${e.message}`); }
  }
  if (!built) notes.push('An earlier run stored the version, and what was wrong with the answers can no longer be worked out. The gaps have the reasons.');

  const planUnits = new Map(done.plan.units.map((u) => [u.id, u]));
  const terms = await readTerms(client, done.old);
  const labels = new Map(terms.map((r) => [lc(key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind })), ['rdfs.label', 'skos.prefLabel', 'foaf.name', 'dcterms.title'].flatMap((f) => { const [a, b] = f.split('.'); return strings(r.spec?.[a]?.[b]); })]));
  const homeless = done.kept.filter((k) => !k.unit);
  const unplaced = [...(built?.unplaced ?? []), ...done.unplaced.filter((x) => !built?.unplaced.some((y) => y.verdict === x.verdict))];
  return {
    member, from, to, changed: true,
    counts: {
      passages: done.plan.segments.length, claims: done.fresh.length,
      statements: done.now.statements.filter((x) => done.fresh.includes(x.claim)).length,
      ...(built && { things: built.things.length }),
      verdictsCarried: done.carried.store.length, statementsRemoved: done.removed.statements, verdictsRemoved: done.removed.verdicts,
    },
    gaps: done.units.filter((u) => u.state === 'gap' && !(planUnits.get(u.id)?.state === 'gap' && planUnits.get(u.id).reason === u.reason)).map((u) => ({ unit: u.id, lines: u.lines, reason: u.reason })),
    problems: (built?.problems ?? []).map((p) => ({ ...p, reason: shortReason(p.reason) })),
    went: [...wentOf(memberOf(done.old, member), done.units)].map(([claim, unit]) => ({ claim, unit })),
    staleLabels: staleLabels({ old: done.old, next: done.now, member, labelsOf: (t) => labels.get(lc(key(t, ns))) ?? [] }),
    kept: done.kept.filter((k) => k.unit),
    // What a person decided or said that no gap could hold, because every passage near it has claims. It stays where it was.
    keptWithoutGap: [...homeless, ...unplaced],
    ...(notes.length && { notes }),
    check,
  };
}

export function register(server, ctxFor) {
  const namespace = segment.describe('The corpus namespace');
  const member = segment.describe('The source member\'s name');
  tool(server, 'update_work',
    'List the changed passages of a new version of a corpus\'s source, with the ingest-passages request for each. part is the uploaded file\'s name. output says which version it was planned from. It stores nothing. "chth-ctx corpus update" uploads the file and starts the work.',
    { namespace, member, part: z.string().min(1).describe('The uploaded file\'s name, such as "essay.1a2b3c4d.md"') },
    async ({ profile, namespace: ns, member: m, part }) => updateWork(ctxFor(profile).client, ns, m, part));
  tool(server, 'passage_brief',
    'Write out one changed passage for the model that turns it into claims, with the corpus\'s own terms and what stood there before. part is one that update_work listed. Returns {text, revision}, or {unchecked} with the reason. It stores nothing.',
    { namespace, member, part: z.string().min(1).describe('<file>#<first unit>-<count>, as update_work gives it') },
    async ({ profile, namespace: ns, member: m, part }) => passageText(ctxFor(profile).client, ns, m, part));
  tool(server, 'finish_update',
    'Store a new version of a corpus\'s source, when each passage of the update-corpus request has a result: its claims with evidence, its ledger and the Verdicts that still hold. The member takes the new file last. Then what the old version alone had is removed, and one check of the corpus is requested. Refuses when the member no longer has the version that the work was planned from, or a newer version was asked for. It can be run again after a failure. Returns the counts, the gaps, the problems with the answers, what went, what a person\'s status kept, and the check\'s name.',
    { namespace, member, part: z.string().min(1).describe('The uploaded file\'s name'),
      request: segment.describe('The name of the update-corpus request'),
      requests: segment.optional().describe(`The namespace of the requests, default ${REQUESTS}`) },
    async ({ profile, ...job }) => finishUpdate(ctxFor(profile).client, job));
}
