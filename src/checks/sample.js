import { createHash } from 'node:crypto';
import { EVAL, refs, strings } from './snapshot.js';
import { currentVerdicts, isCurrent, verdictName } from './work.js';
import { passagesOf, unitWriter, writeUnit } from './write.js';
import { ACCEPT, personVerdict } from './verdict.js';

// The sample of passages that a person checks, so that models aren't the only judges of a corpus. Code counts and
// draws, and the same stored records always give the same sample. A person's answers are SpotChecks, which nothing
// replaces: those of the same genre, from every corpus on the Chthonios server, set the size.

const FIRST = 30;
const SMALLER = [[300, 5], [100, 10]];
const MISSING = 'missing';
const CLEAN = 'nothing-missing';
const NOT_KNOWN = 'unknown';

const lc = (x) => String(x ?? '').toLowerCase();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// Tells one written text from another, so that an answer is stored only for the text that the person saw.
export const seenOf = (text) => sha256(text).slice(0, 12);
const timeOf = (check) => Date.parse(strings(check.spec?.prov?.generatedAtTime)[0]);

// What made and checked a member, as one line. Answers count together only while it stays the same. It reads every
// Verdict of the member, current or not, so that a change to one Statement doesn't change the process.
export function processOf(s, member, verdicts, assessment) {
  const { ledger } = s.members.find((m) => m.ref.name === member);
  const judged = verdicts.flatMap((v) => {
    const e = v.spec?.eval;
    const own = e && e.judgedBy !== 'person' && v.metadata?.name === verdictName(e.question, member, e.claim ?? e.unit);
    return own ? [e] : [];
  });
  const distinct = (field) => [...new Set(judged.map((e) => e[field]).filter((x) => x !== undefined && x !== null).map(String))].sort();
  const [method] = refs(assessment?.spec?.eval?.computedBy);
  return [ledger.madeBy ?? NOT_KNOWN, ledger.splitter ?? NOT_KNOWN, ...distinct('judgeModel'), ...distinct('skillVersion'), method?.name ?? NOT_KNOWN].join('; ');
}

// How many passages to check for one genre and process, from its clean answers since the genre's last miss. A miss of
// any process counts: it takes the place of a judge's Verdict, which can itself change the process. Clean answers on the
// same unit, source and Statements count once. An answer at the same moment as a miss doesn't count. Without a time, a
// clean answer doesn't count, and a miss is the last one. The size never falls while nothing says what wrote the ledger.
export function sampleSize(spotChecks, { genre, process }) {
  const own = spotChecks.map((c) => ({ e: c.spec?.eval, time: timeOf(c), said: strings(c.spec?.prov?.generatedAtTime)[0], at: c.metadata?.namespace }))
    .filter(({ e }) => e && lc(e.documentGenre) === lc(genre));
  const [last] = own.filter(({ e }) => e.answer === MISSING).map((c) => ({ ...c, time: Number.isNaN(c.time) ? Infinity : c.time })).sort((a, b) => b.time - a.time);
  const looked = ({ e, at }) => {
    const [source] = refs(e.inSource);
    return [lc(source?.namespace ?? at), lc(source?.kind), lc(source?.name), lc(e.unit), e.sourceDigest, e.revisions].join('\0');
  };
  const clean = new Set(own.filter(({ e, time }) => e.answer === CLEAN && e.process === process && time > (last?.time ?? -Infinity)).map(looked)).size;
  const known = !process.startsWith(`${NOT_KNOWN}; `);
  const size = (known && SMALLER.find(([from]) => clean >= from)?.[1]) || FIRST;
  return { size, clean, lastMiss: last?.said };
}

// Whether an answer still holds for a unit. It does as a Verdict does, while the source, the Statements and the
// passages are unchanged. No Statement answers for a skipped unit. So a miss on one holds while the source is unchanged:
// with the unit's ID, that fixes the passage. A clean answer on one also needs the same passages, context included, and
// one given before the unit was skipped was about its Statements, so it doesn't clear the skip.
function holds(check, m, u, written) {
  const e = check.spec.eval;
  if (u.state !== 'skipped') return isCurrent(check, written);
  if (e.answer === MISSING) return e.sourceDigest === m.sha256;
  if (e.unitState !== 'skipped') return isCurrent(check, written);
  return e.sourceDigest === m.sha256 && (!e.judgedText || !written.text || passagesOf(e.judgedText) === passagesOf(written.text));
}

// Whether a later answer on the same source replaced this miss, be it clean or another miss. It stays replaced when that
// answer goes stale. An answer replaces a miss only when both were about the same thing: the same Statements, or a unit
// skipped both times. A clean one given after a repair says that the repair worked, and not that nothing was missing.
// Of two misses at the same moment, the one whose name sorts last counts.
const replaced = (check, all) => check.spec.eval.answer === MISSING && all.some((c) => {
  const [e, miss] = [c.spec.eval, check.spec.eval];
  const later = (timeOf(c) || 0) - (timeOf(check) || 0) || (e.answer === MISSING && c.metadata.name > check.metadata.name ? 1 : 0);
  return later > 0 && e.sourceDigest === miss.sourceDigest
    && (e.revisions === miss.revisions || (e.unitState === 'skipped' && miss.unitState === 'skipped'));
});

const idOf = (at, unit) => [at.namespace, at.kind, at.name, unit].map(lc).join('\0');

// The answers on each unit, by the unit's document and ID. One that names no document is alone: it answers for no unit,
// and replaces nothing.
function answersByUnit(spotChecks) {
  const byUnit = new Map();
  for (const c of spotChecks) {
    const [source] = refs(c.spec?.eval?.inSource);
    if (![MISSING, CLEAN].includes(c.spec?.eval?.answer)) continue;
    const id = !source ? c : idOf({ ...source, namespace: source.namespace ?? c.metadata?.namespace }, c.spec.eval.unit);
    byUnit.set(id, [...(byUnit.get(id) ?? []), c]);
  }
  return byUnit;
}

// Every miss that no later answer replaced, whether or not it was repaired since. Nothing but the answers is read.
export const confirmedMisses = (spotChecks) => [...answersByUnit(spotChecks).values()]
  .flatMap((answers) => answers.filter((c) => c.spec.eval.answer === MISSING && !replaced(c, answers)));

// Gives the newest answer that still holds for one unit: (member, unit, write) -> SpotCheck or undefined, where member
// and unit are the snapshot's own, and write gives the written unit. It is called only for a unit with an answer. A newer answer corrects an older one. Of two at the same moment, the miss counts.
export function currentAnswers(spotChecks) {
  const byUnit = answersByUnit(spotChecks);
  const newest = (a, b) => (timeOf(b) || 0) - (timeOf(a) || 0) || (b.spec.eval.answer === MISSING) - (a.spec.eval.answer === MISSING);
  return (m, u, write) => {
    const answers = byUnit.get(idOf(m.ref, u.id));
    if (!answers) return undefined;
    const written = write();
    return answers.filter((c) => holds(c, m, u, written) && !replaced(c, answers)).sort(newest)[0];
  };
}

const commentOf = (check) => strings(check.spec.rdfs?.comment)[0];

// The sample of a corpus: the units already answered, then the next ones by rank. A unit is drawn when it is captured,
// or skipped, which no check judges. A unit that a person answered counts as answered even when the answer took it out
// of the pool, as a miss does. A unit too long to write out can't be shown, so notShown lists it instead. A claimed one
// that long has no Verdict, so the summary lists it as unchecked.
export function drawSample({ snapshot: s, verdicts, spotChecks, assessment }) {
  const seed = sha256([s.corpus, ...s.members.map((m) => sha256(m.ledgerBytes))].join(' '));
  const sizes = s.members.map((m) => sampleSize(spotChecks, { genre: m.genre ?? NOT_KNOWN, process: processOf(s, m.ref.name, verdicts, assessment) }));
  const { size, clean } = sizes.sort((a, b) => b.size - a.size || a.clean - b.clean)[0] ?? { size: FIRST, clean: 0 };
  const answerOn = currentAnswers(spotChecks);
  const verdictOn = currentVerdicts(s, verdicts);
  const [pool, done, long] = [[], [], []];
  for (const m of s.members) {
    const member = m.ref.name;
    for (const u of m.ledger.units.filter((x) => x.state !== 'structure')) {
      const written = writeUnit(s, member, u.id);
      const rank = sha256(`${seed} ${member} ${u.id}`);
      const head = { member, unit: u.id, unitState: u.state === 'skipped' ? 'skipped' : 'captured' };
      const answer = answerOn(m, u, () => written);
      if (answer) {
        const missed = answer.spec.eval.answer === MISSING;
        done.push({ rank, item: { ...head, answer: answer.spec.eval.answer, ...(missed && { missing: commentOf(answer) }) } });
        continue;
      }
      const passed = () => verdictOn({ question: 'complete', member, unit: u.id, written })?.spec.eval.answer === ACCEPT.complete;
      if (u.state !== 'skipped' && u.state !== 'captured' && !(u.state === 'claimed' && !written.unchecked && passed())) continue;
      if (written.unchecked) long.push({ rank, item: { ...head, reason: written.unchecked } });
      else pool.push({ rank, item: { ...head, text: written.text, seen: seenOf(written.text), ...(written.reason !== undefined && { reason: written.reason }) } });
    }
  }
  const [next, answers, notShown] = [pool, done, long].map((list) => list.sort((a, b) => (a.rank < b.rank ? -1 : 1)).map((x) => x.item));
  const items = next.slice(0, Math.max(0, size - answers.length));
  return { seed, size, clean, answered: answers.length, left: items.length, misses: answers.filter((a) => a.answer === MISSING).length, answers, notShown, items };
}

// Each miss that no Verdict carries, because a check reads complete Verdicts for claimed units only: on a unit still
// skipped, which was wrong to skip, or on one that the ledger itself says is captured.
export function openMisses(s, spotChecks) {
  if (!spotChecks.length) return [];
  const states = { skipped: 'wrong-skip', captured: 'missed' };
  const answerOn = currentAnswers(spotChecks);
  return s.members.flatMap((m) => {
    const write = unitWriter(s, m.ref.name);
    return m.ledger.units.filter((u) => Object.hasOwn(states, u.state)).flatMap((u) => {
      const answer = answerOn(m, u, () => write(u.id));
      return answer?.spec.eval.answer === MISSING ? [{ member: m.ref.name, unit: u.id, state: states[u.state], reason: commentOf(answer) }] : [];
    });
  });
}

const CORRECTED = 'The person has since said that nothing is missing. overrule_verdict clears it.';

// Whether a person's newest answer on a unit is that nothing is missing, still holds, and came after a time:
// (member's name, unit's ID, time) -> boolean.
function correctedAfter(s, spotChecks) {
  const answerOn = currentAnswers(spotChecks);
  return (member, unit, time) => {
    const m = s.members.find((x) => x.ref.name === member);
    const u = m?.ledger.units.find((x) => x.id === unit);
    const answer = u && answerOn(m, u, () => writeUnit(s, member, unit));
    return answer?.spec.eval.answer === CLEAN && timeOf(answer) > (Date.parse(time) || 0);
  };
}

// Whether a Verdict on a member is a person's fault that they have withdrawn: Verdict -> boolean. s is the corpus that the
// fault is about. One given after the clean answer isn't withdrawn, and a clean answer that no longer holds withdraws nothing.
export function withdrawnFaults(s, member, spotChecks) {
  const corrected = correctedAfter(s, spotChecks);
  return (verdict) => {
    const e = verdict?.spec?.eval;
    return e?.judgedBy === 'person' && e.question === 'complete' && e.answer !== ACCEPT.complete
      && verdict.metadata?.name === verdictName('complete', member, e.unit)
      && corrected(member, e.unit, strings(verdict.spec.prov?.generatedAtTime)[0]);
  };
}

// The faults of a summary. Each that a person's own Verdict made, and that a later clean answer corrected, says so: the
// Verdict stays until a person overrules it, and there is nothing to repair.
export function correctedFaults(s, faults, spotChecks) {
  const corrected = correctedAfter(s, spotChecks);
  return faults.map((f) => (f.judgedBy === 'person' && f.unit !== undefined && corrected(f.member, f.unit, strings(f.judged)[0]) ? { ...f, corrected: CORRECTED } : f));
}

// A person's answer on one passage of the sample, to store. missing is what the person said is missing, or undefined
// when nothing is. member: the member's ref. written: what writeUnit returned. previous: the answer that this one
// corrects, if any. verdict: the unit's current complete Verdict, if any. It writes nothing. A correction is a SpotCheck
// of its own, at least a second later than the one it corrects, so that it is the newer one and both stay.
export function answerSample({ item, written, member, seed, process, genre, missing, previous, verdict }, now) {
  if (missing !== undefined && !missing.trim()) throw new Error("Say what is missing, in the user's words. Leave it out when nothing is");
  const when = new Date(Math.max(now.getTime(), (previous && timeOf(previous) + 1000) || 0));
  const time = when.toISOString();
  const spotCheck = {
    apiVersion: EVAL,
    kind: 'SpotCheck',
    metadata: { namespace: member.namespace, name: `spot-${member.name}-${item.unit}-${time.slice(0, 19).replace(/\D/g, '')}` },
    spec: {
      ...(missing !== undefined && { rdfs: { comment: { value: missing, language: 'en' } } }),
      eval: {
        unit: item.unit,
        inSource: written.source,
        sourceDigest: written.sourceDigest,
        revisions: JSON.stringify(written.statements),
        judgedText: written.text,
        unitState: item.unitState,
        answer: missing === undefined ? CLEAN : MISSING,
        seed,
        process,
        documentGenre: genre,
      },
      prov: { generatedAtTime: time },
    },
  };
  const resources = [spotCheck];
  const text = [`${missing === undefined ? 'Nothing is' : 'Something is'} missing from unit ${item.unit} of ${member.name}, on the user's word. Store it with apply.`];
  if (missing === undefined) {
    const e = verdict?.spec?.eval;
    if (e?.judgedBy === 'person' && e.answer !== ACCEPT.complete) {
      text.push("The person's failing Verdict is still there, so the unit still fails its check. overrule_verdict passes it.");
    }
  } else if (item.unitState !== 'skipped') {
    // The claims leave something out, so the unit fails its check until they are repaired.
    resources.push(personVerdict({ member, question: 'complete', id: item.unit, written, reason: missing, answer: 'incomplete' }, when).resource);
  }
  return { resources, text: text.join(' ') };
}
