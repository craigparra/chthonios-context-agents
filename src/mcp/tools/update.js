import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { openMisses, withdrawnFaults } from '../../checks/sample.js';
import { clientReader, CTX, EVAL, isStatus, isType, keptFor, key, lookup, readSnapshot, refs, strings } from '../../checks/snapshot.js';
import { UNANSWERED } from '../../checks/summary.js';
import { verdictName } from '../../checks/work.js';
import { clean } from '../../checks/workspace.js';
import { splitUnits, SPLITTER } from '../../ledger/units.js';
import { assemble, heldOnly, ledgerName, ledgerText, linksOf, madeHere, placeKept, placer, placeWords, readParts, shortReason, staleLabels, thingsOf, withUnits, wordsAtRisk } from '../../update/assemble.js';
import { planAgain, unansweredIn } from '../../update/again.js';
import { segments } from '../../update/align.js';
import { passageBrief, renamesIn, termsToRead, wordsShown } from '../../update/brief.js';
import { carryVerdicts } from '../../update/carry.js';
import { planUpdate } from '../../update/plan.js';
import { earlierIn } from '../../update/stays.js';
import { linksIn, recordLinks, waitingAt, waitingIn } from '../../update/waits.js';
import { ChthoniosError } from '../client.js';
import { listEvents, listSpotChecks, listVerdicts, notFound } from './corpus.js';
import { offeredTask, REQUESTS, requestTask } from './requests.js';
import { enc, mapLimit, segment, tool } from './util.js';

// Takes a new version of a corpus's source from upload to stored. update_work lists the changed passages, passage_brief
// writes one out for a model, and finish_update stores the version when each has an answer. Until its member names the
// new file, readers and eval see the old version. Every step can run again: names come from content, and what is stored
// already is left alone.
//
// Nothing waits for eval. A new claim's evidence is linked only when the live ledger has the claim, so this needs an eval
// that reads the ledger again before it accepts anything new.

const CORE = 'iac.chthonios.org/v1';
const PROV = 'prov.chthonios.org/v1';
const REVISION = 'iac.chthonios.org/revision';
const AT_ONCE = 8;
const ROUNDS = 4;
const RUNNING = 7 * 24 * 3600 * 1000; // an update without an end is given up after this
const PASSAGE = /^(.+)#(u\d+-[0-9a-f]{4})-([1-9]\d*)$/;

const sha = (data) => createHash('sha256').update(data).digest('hex');
const at = (ns, kind, name) => `/namespaces/${enc(ns)}/${enc(kind)}${name === undefined ? '' : `/${enc(name)}`}`;
const lc = (s) => String(s ?? '').toLowerCase();
const docKey = (r) => lc(key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }));
const passageOf = (file, g) => `${file}#${g.units[0]}-${g.units.length}`;
const AGAIN = 'Run "chth-ctx corpus update" again';
const read = (client, apiVersion, ns, kind, name) => notFound(client.get(at(ns, kind, name), { apiVersion }), undefined);
// How long an update waits before each further try of a write, in milliseconds.
export const RETRY = { waits: [250, 1000, 3000] };

// Tries a write or a delete again when the Chthonios server fails or the connection is lost, and never when it refuses. The write may have
// been done all the same, so doing it twice must be as good as once.
export async function persist(write) {
  for (let tried = 1; ; tried++) {
    try {
      return await write();
    } catch (e) {
      if (!(e instanceof ChthoniosError) || !(e.status === 0 || e.status >= 500)) throw e;
      const wait = RETRY.waits[tried - 1];
      if (wait === undefined) throw new ChthoniosError(`${e.message}. It was tried ${tried} times. Give the same file again to finish the update`, e);
      await new Promise((done) => { setTimeout(done, wait); });
    }
  }
}
const upload = (client, ...file) => persist(() => client.uploadBytes(...file));
const revisionOf = (r) => r?.metadata.annotations?.[REVISION];
const claimsIn = (m) => new Set(m.ledger.units.flatMap((u) => u.claims ?? []));

// Stores a resource over the one that was read, or in place of none. false when something has changed that one since: the
// Chthonios server refuses a revision older than its own. One that replaces nothing has no revision, so a further try looks first
// whether something is there by now: this one, or somebody else's.
async function applyOver(client, doc, last) {
  const revision = revisionOf(last);
  const own = revision === undefined ? doc : { ...doc, metadata: { ...doc.metadata, annotations: { ...doc.metadata.annotations, [REVISION]: revision } } };
  const { apiVersion, kind, metadata: { namespace, name } } = doc;
  let tried = false;
  try {
    return await persist(async () => {
      if (tried && !last && await read(client, apiVersion, namespace, kind, name)) return false;
      tried = true;
      await client.post('/resources', {}, own);
      return true;
    });
  } catch (e) {
    if (e instanceof ChthoniosError && e.status === 409) return false;
    throw e;
  }
}

function memberOf(s, name) {
  const m = s.members.find((x) => x.ref.name === name);
  if (!m) throw new Error(`the corpus has no member ${name}`);
  if (lc(m.ref.namespace) !== lc(s.namespace)) throw new Error(`${name} is in the namespace ${m.ref.namespace}, not in ${s.namespace}. Only a source in its corpus's own namespace can be updated`);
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

// The plan of an update, with what its briefs need. s is the corpus with the old version. When the source is the same, it is
// to ask again about the passages that got no answer. old has what waits for those too, and Verdicts are on the rest. verdicts leaves out a person's faults that they have withdrawn.
async function planned(client, s, member, bytes) {
  const m = memberOf(s, member);
  if (m.ledger.splitter !== SPLITTER) throw new Error(`the ledger of ${member} was made with the splitter ${m.ledger.splitter}, and this one is ${SPLITTER}, so its units can't be compared. Ingest the source again`);
  const [old, present] = [heldOnly(s), heldOnly(s, { waiting: false })];
  const [verdicts, spotChecks] = await Promise.all([listVerdicts(client, s.namespace), listSpotChecks(client)]);
  const isWithdrawn = withdrawnFaults(present, member, spotChecks);
  const plan = sha(bytes) === m.sha256 ? planAgain({ snapshot: present, member }) : planUpdate({ snapshot: present, member, bytes, verdicts, misses: openMisses(present, spotChecks), isWithdrawn });
  return { old, plan, verdicts: verdicts.filter((v) => !isWithdrawn(v)) };
}

// Reads resources by reference, each kind as one list. Those that aren't there are left out.
async function readAll(client, ns, wanted) {
  const things = lookup(clientReader(client), ns);
  await things.first(wanted);
  return (await mapLimit(wanted, AT_ONCE, (r) => things.one(r))).filter(Boolean);
}
const readTerms = (client, old) => readAll(client, old.namespace, termsToRead(old));
const briefOf = ({ old, terms }, member, source, g) => passageBrief(old, { member, source, ...g, terms });

// The update-corpus requests of one member, oldest first. from and to are the versions that update_work recorded.
function updatesOf(events, ns, member) {
  const byName = new Map(events.map((e) => [e.metadata?.name, e]));
  return events.flatMap((e) => {
    const { task, refs: [ref] = [] } = e.spec?.context ?? {};
    if (e.spec?.reason !== 'TaskRequested' || task !== 'update-corpus' || lc(ref?.namespace) !== lc(ns) || lc(ref?.name) !== lc(member)) return [];
    const { name } = e.metadata;
    const [first, last] = [byName.get(`result-${name}`), byName.get(`result-${name}-final`)];
    const { from, to, again, finished } = outputOf(first);
    const failed = first?.spec?.reason === 'TaskFailed' || last?.spec?.reason === 'TaskFailed';
    return [{ name, time: e.spec.time, file: ref.part, from, to, again, finished, failed, planFailed: first?.spec?.reason === 'TaskFailed', done: last?.spec?.reason === 'TaskCompleted' }];
  }).sort((a, b) => a.time - b.time || (a.name < b.name ? -1 : 1));
}
// The agents server puts what a tool gives beside its requests in output, and this tool names it output too.
function outputOf(result) {
  const out = result?.spec?.context?.output;
  return out?.output ?? out ?? {};
}

// The last update to this file, when it ended after the member took the file, with something left to do.
function unfinished(updates, file) {
  const last = updates.findLast((u) => u.file === file && u.from && (u.again || u.from.sha256 !== u.to?.sha256));
  return last?.done ? undefined : last;
}

// The name of the check that an update requests at its end, made from the update's.
function checkName(request) {
  const h = sha(`check after ${request}`);
  return `request-${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Whether all that follows the switch from one version to another was done once: the update that made it ended well or
// has requested its check, or the plan of a later one says that it finished it. Then a person may have closed a gap since.
function isSettled({ updates, events }, from, to, request) {
  const names = new Set(events.map((e) => e.metadata?.name));
  const ended = (u) => u.done || names.has(checkName(u.name)) || updates.some((x) => x.finished === u.name);
  const between = (u, a, b) => u.from?.sha256 === a && u.to?.sha256 === b;
  // One that asked again changed no version, so it speaks only for itself.
  if (from === to) return updates.some((u) => u.name === request && ended(u));
  // Not one before the member last left that version.
  const away = updates.findLastIndex((u) => u.from?.sha256 === to && u.to?.sha256 !== to && ended(u));
  return updates.slice(away + 1).some((u) => between(u, from, to) && ended(u));
}

// The name a new version is stored under: the current file's, with the digest of the new bytes.
export function versionedName(m, sha256) {
  const { dir, name, ext } = path.posix.parse(m.file);
  const own = `.${m.sha256.slice(0, 8)}`;
  return path.posix.join(dir, `${name.endsWith(own) ? name.slice(0, -own.length) : name}.${sha256.slice(0, 8)}${ext}`);
}

// Uploads a new version of a member's source, and asks for the update. Returns { file, requested, said }.
export async function startUpdate(client, ns, member, bytes, { now = Date.now(), restart = false } = {}) {
  readable(bytes, 'the file');
  const s = await readSnapshot(clientReader(client), ns);
  const m = memberOf(s, member);
  const sha256 = sha(bytes);
  const same = sha256 === m.sha256;
  const file = same ? m.file : versionedName(m, sha256);
  const updates = updatesOf(await listEvents(client, REQUESTS), ns, member);
  const running = updates.findLast((u) => u.file === file && !u.done && !u.failed && now - u.time < RUNNING);
  if (running && !restart) {
    return { file, said: `${running.name} is already updating ${member} to this version, so nothing is requested. If it has stopped, run finish_update for it, or give --restart to request the update anew` };
  }
  const open = same && unansweredIn(m).length;
  if (same && !open && !unfinished(updates, file)) return { file, said: `${member} already has this version, so nothing is requested` };
  await offeredTask(client, 'update-corpus');
  if (!same) await upload(client, ns, file, bytes, file.endsWith('.txt') ? 'text/plain' : 'text/markdown');
  const { apiVersion, kind, namespace, name } = m.ref;
  const { request } = await requestTask(client, { task: 'update-corpus', refs: [{ apiVersion, kind, namespace, name, part: file }], note: `Update ${name} to ${file}` });
  return { file, requested: request.name, said: `requested ${request.name}${open ? ', to ask again about the passages that got no answer' : same ? ', to finish an earlier update to this version' : ''}` };
}

// Finishes the update that made a member's present version, if it stopped after the switch. The next one builds on what it
// carries over. Returns { live, finished }: the corpus as it is then, and the update's name if this finished it.
async function finishPresent(client, s, member, requests) {
  const m = memberOf(s, member);
  const events = await listEvents(client, requests);
  const updates = updatesOf(events, s.namespace, member);
  const made = updates.findLast((u) => u.to?.sha256 === m.sha256 && u.from && u.from.sha256 !== m.sha256);
  if (!made || isSettled({ updates, events }, made.from.sha256, m.sha256)) return { live: s };
  try {
    await settleVersion(client, s, { ns: s.namespace, member, bytes: m.bytes, from: made.from, to: { file: m.file, sha256: m.sha256 }, request: made.name, requests });
  } catch (e) {
    throw new Error(`${made.name}, which gave ${member} its present version ${m.file}, isn't finished, and can't be: ${e.message}`);
  }
  return { live: await readSnapshot(clientReader(client), s.namespace), finished: made.name };
}

// The passages that a model has to turn into claims, one request for each. When the member has this version already, they
// are those that got no answer.
export async function updateWork(client, ns, member, file, { requests = REQUESTS } = {}) {
  let s = await readSnapshot(clientReader(client), ns);
  const m = memberOf(s, member);
  const bytes = await fileBytes(client, ns, file);
  readable(bytes, file);
  const to = { file, sha256: sha(bytes) };
  const same = to.sha256 === m.sha256;
  if (same && !unansweredIn(m).length) {
    const left = unfinished(updatesOf(await listEvents(client, requests), ns, member), m.file);
    return { requests: [], output: { from: left?.from ?? to, to: { ...to, file: m.file }, passages: 0, ...(left?.again && { again: true }) } };
  }
  let finished;
  ({ live: s, finished } = await finishPresent(client, s, member, requests));
  const { plan } = await planned(client, s, member, bytes);
  const { apiVersion, kind, namespace, name } = m.ref;
  return {
    requests: plan.segments.map((g) => ({ task: 'ingest-passages', refs: [{ apiVersion, kind, namespace, name, part: passageOf(file, g) }] })),
    output: { from: { file: m.file, sha256: m.sha256 }, to, passages: plan.segments.length, ...(same && { again: true }), ...(finished && { finished }) },
  };
}

export async function passageText(client, ns, member, part, { requests = REQUESTS } = {}) {
  const [, file, first, count] = PASSAGE.exec(part) ?? [];
  if (!file) return { unchecked: `${part} isn't a passage: give <file>#<first unit>-<count>` };
  // An answer to an update that has been replaced would be thrown away.
  const updates = updatesOf(await listEvents(client, requests), ns, member);
  const newer = newerIn(updates, updates.findLastIndex((u) => u.file === file));
  if (newer) return { unchecked: notTaken(newer, member, file) };
  const s = await readSnapshot(clientReader(client), ns);
  const bytes = await fileBytes(client, ns, file);
  const { old, plan } = await planned(client, s, member, bytes);
  const g = plan.segments.find((x) => x.units[0] === first && x.units.length === Number(count));
  if (!g) return { unchecked: 'the corpus has changed since this passage was listed, so it is no longer one to ask about' };
  const { leftOut: _l, ...brief } = briefOf({ old, terms: await readTerms(client, old) }, member, bytes, g);
  return brief;
}

// What update_work planned, and what came of each part.
async function readRequest(client, { requests = REQUESTS, request: name, namespace: ns, member, part: file }) {
  const [event, result] = await Promise.all([name, `result-${name}`].map((n) => read(client, CORE, requests, 'Event', n)));
  if (!event) throw new Error(`there is no request ${requests}/${name}`);
  const { task, refs: [ref] = [] } = event.spec?.context ?? {};
  if (task !== 'update-corpus' || lc(ref?.namespace) !== lc(ns) || lc(ref?.name) !== lc(member) || ref?.part !== file) {
    throw new Error(`${name} doesn't ask for ${file} of ${ns}/${member}`);
  }
  const { from, to, again } = outputOf(result);
  if (!from || !to) throw new Error(`${name} has no result that says which version it was planned from`);
  const parts = await mapLimit(result.spec.context.items ?? [], AT_ONCE, async (item) => {
    const [asked, got] = await Promise.all([item, `result-${item}`].map((n) => read(client, CORE, requests, 'Event', n)));
    if (!got) throw new Error(`the passage ${item} has no result yet`);
    const c = got.spec?.context ?? {};
    const part = asked?.spec?.context?.refs?.[0]?.part;
    if (got.spec?.reason !== 'TaskCompleted') return { part, failure: [c.failure ?? 'failed', c.detail].filter(Boolean).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(': ') };
    return { part, answer: c.answer, revision: c.judged?.revision, shown: c.judged?.text, model: c.model };
  });
  return { event, from, to, again, parts };
}

// The claims that went, or wait, each with the old unit that held it, or that it waited for.
function wentOf(m, units) {
  const held = new Set(units.flatMap((u) => u.claims ?? []));
  const went = new Map();
  for (const u of m.ledger.units) for (const c of [...(u.claims ?? []), ...waitingIn([u])]) if (!held.has(c) && !went.has(c)) went.set(c, u.id);
  return went;
}

// The words of a person that these parts' briefs showed a model that answered. One that gave no answer took nothing in.
function shownIn(m, parts) {
  const open = new Set(unapplied(m, parts));
  return parts.filter((p) => p.answer !== undefined && typeof p.shown === 'string' && !open.has(p)).flatMap((p) => wordsShown(p.shown));
}

// Whether an earlier run has put these answers in the ledger of the version they are from. It puts them there all at once, so
// one is enough: a claim made here, or a gap or a skipped passage with the answer's reason. What a person or a repair did to a
// passage meanwhile is none of these.
async function isApplied(client, s, member, bytes, parts) {
  const snapshot = heldOnly(s);
  const m = memberOf(snapshot, member);
  const { units } = m.ledger;
  const terms = await readTerms(client, snapshot);
  return parts.some(({ part, answer }) => {
    if (answer === undefined) return false;
    const own = unitsOf(units, part);
    if (own.some((u) => (u.stays && !u.stays.earlier) || u.claims?.some(madeHere))) return true;
    // Read as the brief was made, so that each reason comes out as it did then.
    const asked = own.map((u) => u.id);
    const others = units.map((u) => u.id).filter((id) => !asked.includes(id));
    const [segment] = segments({ same: new Map(others.map((id) => [id, id])), changed: asked, gone: [], alike: new Map() }, units);
    if (!segment) return false;
    // What the earlier claims cited isn't known any more, so it is read with all of the source as context too.
    // Nor is whose views a judge had passed there, so it is read both ways.
    const readings = [[], [{ units: others }]].flatMap((cited) => [false, true].map((yes) => readParts({ old: snapshot, plan: { segments: [{ ...segment, cited }] }, bytes, parts: [{ answer }], terms, accepted: () => yes })[0]));
    const [skipped, gaps] = ['skipped', 'gaps'].map((what) => readings.flatMap((r) => r[what]));
    const said = (list, u) => list.some((x) => x.unit === u.id && !x.reason.startsWith(UNANSWERED) && u.reason?.startsWith(shortReason(x.reason)));
    return own.some((u) => (u.state === 'gap' && said(gaps, u)) || (u.state === 'skipped' && said(skipped, u)));
  });
}
// The units of a part, in a ledger of the version that the part is from.
function unitsOf(units, part) {
  const [, , first, count] = PASSAGE.exec(part) ?? [];
  const from = units.findIndex((u) => u.id === first);
  return from < 0 ? [] : units.slice(from, from + Number(count));
}

// The parts whose passages still have no answer. A person or a repair can have settled the others.
function unapplied(m, parts) {
  const open = new Set(unansweredIn(m));
  return parts.filter((p) => { const [, , first] = PASSAGE.exec(p.part) ?? []; return open.has(first); });
}

// Works the whole new version out from the old one and the answers. It stores nothing. Refuses when the answers are to
// other questions than the corpus now asks.
async function compose(client, s, job) {
  const { ns, member, bytes, to } = job;
  const { old, plan, verdicts } = await planned(client, s, member, bytes);
  const parts = job.again ? unapplied(memberOf(old, member), job.parts) : job.parts;
  const terms = await readTerms(client, old);
  const byPart = new Map(parts.map((p) => [p.part, p]));
  const own = plan.segments.map((g) => byPart.get(passageOf(to.file, g)));
  const changed = `the corpus has changed since the update was planned, so its answers don't fit. Nothing was switched. ${AGAIN}`;
  if (own.length !== parts.length || own.includes(undefined)) throw new Error(changed);
  const leftOut = plan.segments.map((g, i) => {
    if (own[i].failure !== undefined) return undefined;
    const brief = briefOf({ old, terms }, member, bytes, g);
    if (own[i].revision !== brief.revision) throw new Error(changed);
    return brief.leftOut;
  });
  const raw = await clientReader(client).list(CTX, ns, 'Statement');
  const earlier = earlierIn({ old, member, plan, bytes, verdicts, raw });
  const got = readParts({ old, plan, bytes, parts: own, terms, earlier, renames: plan.segments.map((g) => renamesIn(old, { member, source: bytes, ...g })) }).map((r, i) => (leftOut[i] ? { ...r, leftOut: leftOut[i] } : r));
  const candidates = thingsOf({ old, terms, read: got });
  const forms = candidates.flatMap((byId) => [...byId.values()].flat());
  const stored = new Map((await readAll(client, ns, forms.map((r) => ({ apiVersion: r.apiVersion, namespace: ns, kind: r.kind, name: r.metadata.name }))))
    .map((r) => [docKey(r), r]));
  const entities = await clientReader(client).list(PROV, ns, 'Entity');
  const there = new Set([...stored.keys(), ...entities.map(docKey)]);
  const went = wentOf(memberOf(old, member), plan.units);
  const kept = old.statements.filter((x) => x.member === member && went.has(x.claim)).flatMap((x) => {
    const status = keptFor(s.statuses.get(lc(x.name)));
    return status ? [{ statement: x.name, status, was: went.get(x.claim) }] : [];
  });
  const built = assemble({ old, member, bytes, file: to.file, sha256: to.sha256, plan, read: got, candidates, stored, raw, entities, verdicts, kept, earlier, models: own.map((p) => p.model).filter(Boolean) });
  const names = new Set(raw.map((x) => lc(x.metadata.name)));
  const evidence = new Set((await clientReader(client).list(EVAL, ns, 'Evidence')).map((x) => lc(x.metadata.name)));
  const pending = [
    ['things', built.things.filter((r) => !there.has(docKey(r)))],
    ['Statements', built.statements.filter((x) => !names.has(lc(x.metadata.name)))],
    ['statuses', built.statuses.filter((x) => !names.has(lc(x.metadata.name)))],
    ['evidence', built.evidence.filter((x) => !evidence.has(lc(x.metadata.name)))],
  ].filter(([, docs]) => docs.length);
  const ledger = Buffer.from(ledgerText(built.ledger));
  const last = await clientReader(client).file(ns, ledgerName(to.file, to.sha256));
  return { ...built, went, plan, pending, ledger, last, ledgerStored: !!last && Buffer.compare(Buffer.from(last), ledger) === 0 };
}

async function storeAll(client, what, docs) {
  let left = docs;
  await persist(async () => {
    const { missing, refused, batches, reapplyBatches } = await client.applyYaml(left);
    if (!missing.length && !refused.length) return;
    const failed = [...reapplyBatches, ...batches].filter((b) => b.error);
    const said = `not all ${what} were stored${failed.length ? `: ${failed[0].error}` : ''}`;
    if (refused.length || !failed.length || failed.some((b) => b.status >= 400 && b.status < 500)) throw new Error(`${said}. Run finish_update again`);
    const names = new Set(missing.map((r) => lc(key(r))));
    left = left.filter((d) => names.has(docKey(d)));
    throw new ChthoniosError(said, { status: failed[0].status });
  });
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
  // As a reader will look for it, because the corpus can't be read at all without its source and ledger.
  const reader = clientReader(client);
  const named = decodeURIComponent(next.split(mark)[1]);
  const [source, ledger] = [await reader.file(namespace, named), await reader.file(namespace, ledgerName(named, to.sha256))];
  if (!source || sha(source) !== to.sha256 || !ledger) throw new Error(`${named} or its ledger can't be read in ${namespace}, so ${name} still has ${from.file}`);
  return applyOver(client, { ...clean(doc), spec: { ...doc.spec, bibo: { ...doc.spec.bibo, uri: Array.isArray(uri) ? uri.map((v, i) => (i ? v : value(v))) : value(uri) } } }, doc);
}

// The newest version that was asked for after an update, if any. An update whose plan failed doesn't count.
const newerIn = (updates, own) => (own < 0 ? undefined : updates.slice(own + 1).findLast((u) => !u.planFailed));
const notTaken = (newer, member, file) => `${newer.name} asks for a newer version (${newer.file}) of ${member}, so ${file} isn't taken`;
// Refuses when another version was asked for after this one.
async function newerThan(client, { requests, request, ns, member }) {
  const events = await listEvents(client, requests);
  const updates = updatesOf(events, ns, member);
  const own = updates.findIndex((u) => u.name === request);
  return { updates, events, newer: newerIn(updates, own) };
}
async function refuseOlder(client, job) {
  const { newer } = await newerThan(client, job);
  if (newer?.file === job.to.file) throw new Error(`${newer.name} asks for ${newer.file} again, so ${job.request} no longer stands`);
  if (newer) throw new Error(notTaken(newer, job.member, job.to.file));
}

// The corpus as it was before the switch. Its Statements are there until its Verdicts have been carried.
async function before(client, live, member, from) {
  const reader = clientReader(client);
  const [bytes, ledgerBytes] = [await reader.file(live.namespace, from.file), await reader.file(live.namespace, ledgerName(from.file, from.sha256))];
  if (!bytes || sha(bytes) !== from.sha256 || !ledgerBytes) throw new Error(`the earlier version ${from.file} or its ledger can't be read, so what it leaves can't be worked out. Put ${from.file} and ${ledgerName(from.file, from.sha256)} back in ${live.namespace} as they were, and try again`);
  return { ...live, members: live.members.map((m) => (m.ref.name === member
    ? { ...m, file: from.file, bytes, ledgerBytes, sha256: from.sha256, source: new TextDecoder('utf-8', { fatal: true }).decode(bytes), ledger: JSON.parse(Buffer.from(ledgerBytes).toString('utf8')) } : m)) };
}

const pointsAt = (x, ns) => (t) => t?.kind === 'Statement' && lc(t.namespace ?? ns) === lc(ns) && lc(t.name) === lc(x);
const isLink = (p) => p?.namespace === 'eval' && (p.name === 'supports' || p.name === 'refutes');
// The status that a person gave in one status Statement, or undefined.
function givenBy(doc, ns) {
  const [to] = refs(doc?.spec?.object);
  return to && keptFor(`${to.namespace ?? ns}:${to.name}`);
}

const isEvals = (doc) => refs(doc.spec?.object).some((t) => t.namespace === 'eval');

// Stores each Verdict that still holds. What a person says meanwhile comes first: a Verdict on the new version is never
// replaced, and when one has changed since the list was read, what to carry is worked out again. first gets what each round
// works out, before any of it is stored: a Verdict can take the name of another whose words must be kept.
async function carryOver(client, { old, now, plan, ns, member, sha256, first }) {
  const isNew = (v) => v?.spec?.eval?.sourceDigest === sha256;
  for (let round = 1; round <= ROUNDS; round++) {
    const [verdicts, spotChecks] = await Promise.all([listVerdicts(client, ns), listSpotChecks(client)]);
    const isWithdrawn = withdrawnFaults(old, member, spotChecks);
    const listed = new Map(verdicts.map((v) => [lc(v.metadata.name), v]));
    const carried = carryVerdicts(old, now, verdicts, plan.alignment, { isWithdrawn });
    await first(carried, verdicts);
    let whole = true;
    for (const v of carried.store) {
      const last = await read(client, EVAL, ns, 'Verdict', v.metadata.name);
      if (isNew(last)) continue;
      const seen = listed.get(lc(v.metadata.name));
      whole = revisionOf(last) === revisionOf(seen) && !!last === !!seen && await applyOver(client, v, last);
      // Another run of the same update can have stored it first.
      if (!whole) whole = isNew(await read(client, EVAL, ns, 'Verdict', v.metadata.name));
      if (!whole) break;
    }
    if (whole) return { ...carried, isWithdrawn, count: carried.store.length };
  }
  throw new Error('the Verdicts kept changing while they were carried over. Run finish_update again');
}

// All that follows the switch. live is the corpus with the new version. First what went loses its evidence and the statuses
// that eval gave, so that a stop leaves none of it accepted. Then the Verdicts are carried, and the new claims get their
// evidence. The Statements that went are removed last, because a rerun needs them to work out the rest.
async function settleVersion(client, live, job) {
  const { ns, member, bytes, from, to, request } = job;
  const reader = clientReader(client);
  const { old, plan } = await planned(client, await before(client, live, member, from), member, bytes);
  const now = heldOnly(live, { waiting: false });
  const m = memberOf(now, member);
  const held = claimsIn(m);
  const oldClaims = claimsIn(memberOf(old, member));
  // seen: the resource as it was read. A further try doesn't delete one that somebody has changed since.
  const del = (apiVersion, kind, name, seen) => {
    let tried = false;
    return persist(async () => {
      if (tried && seen && revisionOf(await read(client, apiVersion, ns, kind, name) ?? seen) !== revisionOf(seen)) throw new Error(`${kind} ${name} changed while it was being deleted, so it is left. Give the same file again to finish the update`);
      tried = true;
      await notFound(client.del(at(ns, kind, name), { apiVersion }), undefined);
    });
  };

  // What went: the claims of each version that an update took over from, and those of updates that never finished. A
  // newer update may be storing its own, so then those stay for it. A claim's ID is its member's: another can have the same.
  const { updates, events, newer } = await newerThan(client, job);
  // A gap that a person closed since stays closed.
  const settled = isSettled({ updates, events }, from.sha256, to.sha256, request);
  // What waits for a passage's answer loses its links and statuses too, but stays stored.
  const waiting = waitingIn(m.ledger.units);
  const lettingGo = (units) => units.flatMap((x) => [...(x.claims ?? []), ...waitingIn([x])]);
  const earlier = [...memberOf(old, member).ledger.units, ...(job.waited ?? [])];
  const left = new Set(lettingGo(earlier));
  for (const u of updates) {
    const text = u.from && u.from.sha256 !== from.sha256 && await reader.file(ns, ledgerName(u.from.file, u.from.sha256));
    if (text) for (const c of lettingGo(JSON.parse(Buffer.from(text).toString('utf8')).units ?? [])) left.add(c);
  }
  const going = [...live.statements, ...live.waiting].filter((x) => x.member === member && !held.has(x.claim) && (waiting.has(x.claim) || left.has(x.claim) || (!newer && madeHere(x.claim))));

  // A person's link is one from evidence that a person gave.
  const persons = new Set((await reader.list(EVAL, ns, 'Evidence')).filter((e) => refs(e.spec?.eval?.basedOn).some((b) => b.name === 'human')).map((e) => lc(e.metadata.name)));
  const isPersons = (r) => refs(r.spec.subject).some((e) => e.kind === 'Evidence' && persons.has(lc(e.name)));
  const about = (x, raw, what, where) => raw.filter((r) => what(r.spec?.predicate) && [r.spec[where]].flat().some(pointsAt(x.name, ns)));
  // Its statuses, as they are now.
  const statusesOf = async (x, raw) => {
    const out = [];
    for (const { metadata: { name } } of about(x, raw, isStatus, 'subject')) out.push(await read(client, CTX, ns, 'Statement', name));
    return out.filter(Boolean);
  };
  // Removes them, but none that a person gave meanwhile: that ends it, and is returned.
  const dropStatuses = async (statuses) => {
    for (const r of statuses) {
      const late = givenBy(await read(client, CTX, ns, 'Statement', r.metadata.name), ns);
      if (late) return late;
      await del(CTX, 'Statement', r.metadata.name, r);
    }
    return undefined;
  };
  // Removes the links and statuses of a Statement, but none that a person gave. Returns the status that a person set. Eval
  // finds no check of a waiting claim, because no ledger holds it, and would accept it by a person's evidence. So that link goes
  // too, once the ledger has it.
  const strip = async (x, raw) => {
    const statuses = await statusesOf(x, raw);
    const said = statuses.map((r) => givenBy(r, ns)).find(Boolean);
    if (said) return said;
    const links = about(x, raw, isLink, 'object');
    if (waiting.has(x.claim) && links.some(isPersons)) {
      recordLinks(units, x.claim, links.filter(isPersons).map((r) => ({ name: r.metadata.name, spec: r.spec })));
      await saveLedger();
    }
    for (const r of links) if (waiting.has(x.claim) || !isPersons(r)) await del(CTX, 'Statement', r.metadata.name);
    return dropStatuses(statuses);
  };
  // Claims that stay in spite of an answer were accepted on a check of the earlier text. So their Statements lose the status
  // that eval set, until the check has a Verdict on the new version: eval then sets one again. They keep their links. A type
  // isn't checked, so it keeps its status too. A draft and a candidate stay: neither says that it is accepted, and without a
  // draft's, eval would accept what is due for another look.
  const suspend = async (raw) => {
    for (const claim of new Set(units.flatMap((u) => (u.stays && !u.stays.earlier ? u.stays.claims : [])))) {
      if ((await read(client, EVAL, ns, 'Verdict', verdictName('faithful', member, claim)))?.spec?.eval?.sourceDigest === to.sha256) continue;
      for (const x of now.statements.filter((s) => s.member === member && s.claim === claim && !isType(s.predicate))) {
        await dropStatuses((await statusesOf(x, raw)).filter(isEvals));
      }
    }
  };

  // The new version's units, and where to say in them what a person must see.
  const oldUnits = memberOf(old, member).ledger.units;
  const unitOf = wentOf(memberOf(old, member), m.ledger.units);
  let current;
  let units;
  let place;
  let ledger;
  const use = (s) => {
    current = memberOf(s, member).ledger;
    units = structuredClone(current.units);
    place = placer({ oldUnits, units, plan });
    ledger = ledgerText(current);
  };
  const saveLedger = async () => {
    const text = ledgerText(withUnits(current, units));
    if (text === ledger) return;
    await upload(client, ns, ledgerName(to.file, to.sha256), Buffer.from(text), 'application/json');
    ledger = text;
  };
  // What a person said goes in a gap, unless one has it or a model that answered was shown it. Only the briefs that were
  // answered tell that: a new plan has what was said since. Without them, as for another update's, nothing was.
  const shown = shownIn(m, job.parts ?? []);
  const unplaced = new Map();
  const keepWords = async (v) => {
    const { claim, unit } = v.spec.eval;
    const was = unit ?? unitOf.get(claim) ?? oldUnits.find((u) => u.claims?.includes(claim))?.id;
    if (!wordsAtRisk(v, shown, units, [was, place.standIn(was)])) return true;
    if (!placeWords(units, was, v, place)) {
      unplaced.set(v.metadata.name, { verdict: v.metadata.name, words: strings(v.spec.rdfs?.comment)[0] });
      return false;
    }
    unplaced.delete(v.metadata.name);
    await saveLedger();
    return true;
  };

  use(live);
  let raw = await reader.list(CTX, ns, 'Statement');
  for (const x of going) await strip(x, raw);
  await suspend(raw);

  // A failing Verdict that doesn't hold any more, on a claim or a unit that is still there: the check replaces it.
  const carried = await carryOver(client, { old, now, plan, ns, member, sha256: to.sha256, first: async ({ open }, verdicts) => {
    if (settled) return;
    const names = new Set(open.map((x) => verdictName(x.claim === undefined ? 'complete' : 'faithful', member, x.claim ?? x.unit)));
    for (const v of verdicts) if (names.has(v.metadata.name)) await keepWords(v);
  } });

  // Links for each claim made here that has evidence without one. The live ledger holds them, so eval sees them as
  // unchecked. An ingest and a repair name their own evidence, so their claims are left alone.
  raw = await reader.list(CTX, ns, 'Statement');
  const rawOf = new Map(raw.map((x) => [x.metadata.name, x]));
  const evidence = new Set((await reader.list(EVAL, ns, 'Evidence')).map((e) => lc(e.metadata.name)));
  const linked = new Set(raw.filter((r) => isLink(r.spec?.predicate)).map((r) => lc(`${refs(r.spec.subject)[0]?.name}\0${refs(r.spec.object)[0]?.name}`)));
  const missing = [...held].filter((c) => madeHere(c) && evidence.has(`${c}-ev-1`))
    .flatMap((c) => linksOf(c, now.statements.filter((x) => x.member === member && x.claim === c).map((x) => rawOf.get(x.name)).filter(Boolean)))
    .filter((r) => !linked.has(lc(`${r.spec.subject.name}\0${r.spec.object.name}`)));
  // The links to what waited come back once the claim is held again, but not when their evidence has been removed since.
  const names = new Set(raw.map((x) => lc(x.metadata.name)));
  const back = (settled ? [] : m.ledger.units.flatMap((u) => u.links ?? [])).filter(({ spec }) => {
    const [by, to] = [spec.subject, spec.object].map((r) => refs(r)[0]?.name);
    return evidence.has(lc(by)) && names.has(lc(to)) && !linked.has(lc(`${by}\0${to}`));
  }).map(({ name, spec }) => ({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace: ns }, spec }))
    .filter((r) => !missing.some((x) => lc(x.metadata.name) === lc(r.metadata.name)));
  if (missing.length || back.length) await storeAll(client, 'links', [...missing, ...back]);

  // A status that a person set keeps its Statement, even one set since the version was worked out.
  const again = await readSnapshot(reader, ns);
  if (memberOf(again, member).sha256 !== to.sha256) throw new Error(`${member} has another version now, so nothing more is removed`);
  const statusIn = (x) => keptFor(again.statuses.get(lc(x.name)));
  use(again);
  let placed = [];
  const keep = async (these, where) => {
    placed = [...placed, ...placeKept(units, these.map(([x, status]) => ({ statement: x.name, status, was: unitOf.get(x.claim) })), where)];
    await saveLedger();
  };
  await keep(going.filter(statusIn).map((x) => [x, statusIn(x)]), settled ? { placeOf: () => undefined } : place);
  if (settled) placed = placed.filter((k) => k.unit);

  // Before the Statements, because a rerun can only tell which words a person said, and to whom, while they are here. Each
  // is read just before it goes, because a person may have answered since.
  const removed = { statements: 0, verdicts: 0 };
  const stays = new Set(carried.withdrawn);
  // A claim that waited kept its Verdict until now. After a stop, the ledger doesn't say any more that it waited.
  const gone = new Set(going.filter((x) => !waiting.has(x.claim)).map((x) => verdictName('faithful', member, x.claim)));
  for (const name of new Set([...carried.remove, ...gone, ...stays])) {
    const v = await read(client, EVAL, ns, 'Verdict', name);
    if (!v || v.spec?.eval?.sourceDigest === to.sha256) continue;
    // A new fault in the place of a withdrawn one, on what is still there: its words are kept, and the check replaces it.
    if (!carried.isWithdrawn(v) && (!await keepWords(v) || stays.has(name))) continue;
    await del(EVAL, 'Verdict', name, v);
    removed.verdicts += 1;
  }

  const touched = [];
  const recorded = linksIn(earlier);
  const goes = new Set(going.filter((x) => !statusIn(x) && !waiting.has(x.claim)).map((x) => lc(x.name)));
  raw = await reader.list(CTX, ns, 'Statement');
  for (const x of going) {
    if (statusIn(x)) continue;
    const late = await strip(x, raw); // eval can have given it a status again
    if (late) {
      await keep([[x, late]], place);
      continue;
    }
    if (waiting.has(x.claim)) continue;
    for (const r of raw) {
      if (goes.has(lc(r.metadata.name)) || isStatus(r.spec?.predicate) || (isLink(r.spec?.predicate) && !isPersons(r))) continue;
      if ([r.spec?.subject, r.spec?.object].flat().some(pointsAt(x.name, ns))) touched.push({ statement: r.metadata.name, about: x.name });
    }
    // A person's evidence whose link went while this waited.
    for (const { spec } of recorded.get(x.claim) ?? []) if (refs(spec.object).some(pointsAt(x.name, ns))) touched.push({ evidence: refs(spec.subject)[0].name, about: x.name });
    await del(CTX, 'Statement', x.name);
    removed.statements += 1;
  }
  await suspend(await reader.list(CTX, ns, 'Statement')); // eval can have given one again
  return { old, now, plan, units, fresh: [...held].filter((c) => !oldClaims.has(c)), carried, kept: placed, unplaced: [...unplaced.values()], touched, removed };
}

// One check of the whole corpus. Returns its name, and whether this made it.
async function requestCheck(client, { requests, request, event }, s) {
  const name = checkName(request);
  if (await read(client, CORE, requests, 'Event', name)) return { check: name, made: false };
  const participants = event.metadata.annotations?.['context.chthonios.org/participants'];
  await applyOver(client, {
    apiVersion: CORE, kind: 'Event',
    metadata: { namespace: requests, name, annotations: {
      'context.chthonios.org/protocol': '1', 'context.chthonios.org/process': 'task', 'context.chthonios.org/transition': 'requested', ...(participants && { 'context.chthonios.org/participants': participants }) } },
    spec: { type: 'Normal', reason: 'TaskRequested', time: Date.now(), note: `Check the corpus after ${request}`,
      context: { task: 'check-corpus', refs: [{ apiVersion: EVAL, kind: 'Corpus', namespace: s.namespace, name: s.corpus }] } },
  });
  return { check: name, made: true };
}

// Puts the answers to passages that had none in the ledger of the version that the member has. The ledger comes after
// all that it names, as the switch does.
async function answerAgain(client, s, job) {
  const { ns, member, from, to, request, requests } = job;
  let live = s;
  for (let round = 1; round <= ROUNDS; round++) {
    if (memberOf(live, member).sha256 !== to.sha256) throw new Error(`${member} no longer has ${from.file}, which the passages are from, so their answers aren't taken. ${AGAIN}`);
    // What an earlier run applied changes the briefs, so its answers can't be compared with them again.
    const present = memberOf(live, member);
    if (!unapplied(present, job.parts).length || await isApplied(client, live, member, job.bytes, job.parts)) return { live };
    await refuseOlder(client, job);
    if (round === 1) ({ live } = await finishPresent(client, live, member, requests));
    const built = await compose(client, live, job);
    for (const [what, docs] of built.pending) await storeAll(client, what, docs);
    if (!built.pending.length) {
      await refuseOlder(client, job);
      // Documents have no revision, so this is the last look at what a repair or a person may have added.
      const ledger = ledgerName(to.file, to.sha256);
      const last = await clientReader(client).file(ns, ledger);
      if (last && Buffer.compare(Buffer.from(last), Buffer.from(memberOf(live, member).ledgerBytes)) === 0) {
        // The ledger that says what waited is replaced, and the requests that led to it can be gone.
        job.waited = memberOf(live, member).ledger.units.filter((u) => u.waits);
        if (!built.ledgerStored) await upload(client, ns, ledger, built.ledger, 'application/json');
        return { live: await readSnapshot(clientReader(client), ns), built };
      }
    }
    live = await readSnapshot(clientReader(client), ns);
  }
  throw new Error(`the corpus kept changing while the answers of ${request} were stored. Run finish_update again`);
}

// Stores the new version of a member's source, when each changed passage has an answer or a failure.
export async function finishUpdate(client, { namespace: ns, member, part: file, request, requests = REQUESTS }) {
  const { event, from, to, again, parts } = await readRequest(client, { namespace: ns, member, part: file, request, requests });
  if (from.sha256 === to.sha256 && !again) return { member, from, to, changed: false };
  const bytes = await fileBytes(client, ns, file);
  if (sha(bytes) !== to.sha256) throw new Error(`${file} has changed since the update was planned. ${AGAIN}`);
  const job = { ns, member, bytes, from, to, again, parts, request, requests, event };
  const reader = clientReader(client);

  let live = await readSnapshot(reader, ns);
  let built;
  if (again) ({ live, built } = await answerAgain(client, live, job));
  else if (memberOf(live, member).sha256 !== to.sha256) {
    // Each round works everything out from what is stored at that moment. Only a round that finds nothing left to store
    // may switch, so what people did meanwhile is in it. Another run of the same update can switch first.
    for (let round = 1; memberOf(live, member).sha256 !== to.sha256; round++) {
      if (round > ROUNDS) throw new Error(`the corpus kept changing while ${file} was stored, so ${member} still has ${from.file}. Run finish_update again`);
      if (memberOf(live, member).sha256 !== from.sha256) throw new Error(`${member} no longer has ${from.file}, which the update was planned from, so ${file} isn't taken. ${AGAIN}`);
      await refuseOlder(client, job);
      if (round === 1) ({ live } = await finishPresent(client, live, member, requests));
      built = await compose(client, live, job);
      for (const [what, docs] of built.pending) await storeAll(client, what, docs);
      if (!built.ledgerStored) await upload(client, ns, ledgerName(to.file, to.sha256), built.ledger, 'application/json');
      if (!built.pending.length && built.ledgerStored) {
        await refuseOlder(client, job);
        await switchTo(client, memberOf(live, member), from, to);
      }
      live = await readSnapshot(reader, ns);
    }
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
  if (!built && !again) notes.push('An earlier run stored the version, and what was wrong with the answers can no longer be worked out. The gaps have the reasons.');

  // The units and claims of an update that asked again. Its version is the old one's, so a comparison finds neither.
  const askedOf = new Set(again && parts.flatMap(({ part }) => unitsOf(done.units, part).map((u) => u.id)));
  const fresh = again ? [...new Set(done.units.filter((u) => askedOf.has(u.id)).flatMap((u) => (u.claims ?? []).filter((c) => !u.stays?.claims.includes(c))))] : done.fresh;
  const heldNow = new Set(done.units.flatMap((u) => u.claims ?? []));
  const planUnits = new Map(done.plan.units.map((u) => [u.id, u]));
  const terms = await readTerms(client, done.old);
  const labels = new Map(terms.map((r) => [docKey(r), ['rdfs.label', 'skos.prefLabel', 'foaf.name', 'dcterms.title'].flatMap((f) => { const [a, b] = f.split('.'); return strings(r.spec?.[a]?.[b]); })]));
  const homeless = done.kept.filter((k) => !k.unit);
  const unplaced = [...(built?.unplaced ?? []), ...done.unplaced.filter((x) => !built?.unplaced.some((y) => y.verdict === x.verdict))];
  return {
    member, from, to, changed: true,
    counts: {
      passages: again ? parts.length : done.plan.segments.length, claims: fresh.length,
      statements: done.now.statements.filter((x) => fresh.includes(x.claim) && x.member === member).length,
      ...(built && { things: built.things.length, citationsAdded: built.citationsAdded }),
      verdictsCarried: done.carried.count, statementsRemoved: done.removed.statements, verdictsRemoved: done.removed.verdicts,
    },
    gaps: done.units.filter((u) => u.state === 'gap' && (again ? askedOf.has(u.id) : !(planUnits.get(u.id)?.state === 'gap' && planUnits.get(u.id).reason === u.reason))).map((u) => ({ unit: u.id, lines: u.lines, reason: u.reason })),
    // The passages whose earlier claims stay, because the answer gave nothing that can take their place. A judge reads them again.
    stayed: done.units.filter((u) => u.stays && !u.stays.earlier && (!again || askedOf.has(u.id))).map((u) => ({ unit: u.id, lines: u.lines, claims: u.stays.claims, reason: u.stays.reason })),
    problems: (built?.problems ?? []).map((p) => ({ ...p, reason: shortReason(p.reason) })),
    // Answers to an earlier ask let go of what waited, and only the run that takes them can tell.
    went: [...(again ? built?.went ?? [] : wentOf(memberOf(done.old, member), done.units))].filter(([claim]) => !waitingIn(done.units).has(claim) && !heldNow.has(claim)).map(([claim, unit]) => ({ claim, unit })),
    // What stays stored until a passage has an answer, each with the passage's unit.
    waiting: waitingAt(done.units),
    staleLabels: staleLabels({ old: done.old, next: done.now, member, labelsOf: (t) => labels.get(lc(key(t, ns))) ?? [] }),
    kept: done.kept.filter((k) => k.unit),
    // What a person decided or said that no gap could hold, because every passage near it has claims. It stays where it was.
    keptWithoutGap: [...homeless, ...unplaced],
    // A person's own links, evidence and Statements about something that was removed. They stay, and are about nothing.
    ...(done.touched.length && { aboutWhatWent: done.touched }),
    ...(notes.length && { notes }),
    check,
  };
}

export function register(server, ctxFor) {
  const namespace = segment.describe('The corpus namespace');
  const member = segment.describe('The source member\'s name');
  tool(server, 'update_work',
    'List the changed passages of a new version of a corpus\'s source, with the ingest-passages request for each. part is the uploaded file\'s name. output says which version it was planned from. When the member has this version already, it lists only the passages that got no answer, because their part failed. It first finishes an update that stopped after the member took its present version, and names it as finished in output. Otherwise it stores nothing. "chth-ctx corpus update" uploads the file and starts the work. An update scores its new claims by evidence, and eval can accept them. For a corpus where a person decides on every Statement, use the ingest skill instead.',
    { namespace, member, part: z.string().min(1).describe('The uploaded file\'s name, such as "essay.1a2b3c4d.md"'),
      requests: segment.optional().describe(`The namespace of the requests, default ${REQUESTS}`) },
    async ({ profile, namespace: ns, member: m, part, requests }) => updateWork(ctxFor(profile).client, ns, m, part, { requests }));
  tool(server, 'passage_brief',
    'Write out one changed passage for the model that turns it into claims, with the corpus\'s own terms and what stood there before. part is one that update_work listed. Returns {text, revision}, or {unchecked} with the reason, such as that a newer update has replaced this one. It stores nothing.',
    { namespace, member, part: z.string().min(1).describe('<file>#<first unit>-<count>, as update_work gives it'),
      requests: segment.optional().describe(`The namespace of the requests, default ${REQUESTS}`) },
    async ({ profile, namespace: ns, member: m, part, requests }) => passageText(ctxFor(profile).client, ns, m, part, { requests }));
  tool(server, 'finish_update',
    'Store a new version of a corpus\'s source, when each passage of the update-corpus request has a result: its claims with evidence, its ledger and the Verdicts that still hold. The new claims are candidates that eval can accept, whatever review mode the corpus was ingested with. The member takes the new file last. Then what the old version alone had is removed, and one check of the corpus is requested. A passage whose part failed is a gap, and giving the same file again asks for it again. What stood there before stays stored until then, and is no part of the corpus. An update that stopped after giving the member its present version is finished first. Refuses when that fails, when the member no longer has the version that the work was planned from, or a newer version was asked for. It can be run again after a failure. When only what a passage depends on changed, an answer with a gap or a fault leaves the claims that had passed there, and they are judged again. Returns the counts, the gaps, the problems with the answers, which claims stayed for that and why, what went, what a person\'s status kept, and the check\'s name.',
    { namespace, member, part: z.string().min(1).describe('The uploaded file\'s name'),
      request: segment.describe('The name of the update-corpus request'),
      requests: segment.optional().describe(`The namespace of the requests, default ${REQUESTS}`) },
    async ({ profile, ...job }) => finishUpdate(ctxFor(profile).client, job));
}
