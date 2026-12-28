import { createHash } from 'node:crypto';
import { EVAL, refs, strings } from './snapshot.js';
import { currentVerdicts, isCurrent, verdictName } from './work.js';
import { writeUnit } from './write.js';
import { ACCEPT, personVerdict } from './verdict.js';

// The sample of passages that a person checks, so that models aren't the only judges of a corpus. Code counts and
// draws, and the same stored records always give the same sample. A person's answers are SpotChecks, which nothing
// replaces: those with the same genre and process, from every corpus on the Chthonios server, set the size.

const FIRST = 30;
const SMALLER = [[300, 5], [100, 10]];
const MISSING = 'missing';
const CLEAN = 'nothing-missing';
const NOT_KNOWN = 'unknown';

const lc = (x) => String(x ?? '').toLowerCase();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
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

// How many passages to check for one genre and process, from the clean answers since the last miss. An answer at the
// same moment as a miss doesn't count. Without a time, a clean answer doesn't count, and a miss is the last one.
export function sampleSize(spotChecks, { genre, process }) {
  const own = spotChecks.map((c) => ({ e: c.spec?.eval, time: timeOf(c), said: strings(c.spec?.prov?.generatedAtTime)[0] }))
    .filter(({ e }) => e?.process === process && lc(e.documentGenre) === lc(genre));
  const [last] = own.filter(({ e }) => e.answer === MISSING).map((c) => ({ ...c, time: Number.isNaN(c.time) ? Infinity : c.time })).sort((a, b) => b.time - a.time);
  const clean = own.filter(({ e, time }) => e.answer === CLEAN && time > (last?.time ?? -Infinity)).length;
  const size = SMALLER.find(([from]) => clean >= from)?.[1] ?? FIRST;
  return { size, clean, lastMiss: last?.said };
}

// Gives the newest current answer on one unit: (member, unit, written) -> SpotCheck or undefined. A SpotCheck is
// current as a Verdict is. Of two at the same moment, the miss counts.
export function currentAnswers(spotChecks) {
  const idOf = (at, unit) => [at.namespace, at.kind, at.name, unit].map(lc).join('\0');
  const byUnit = new Map();
  for (const c of spotChecks) {
    const [source] = refs(c.spec?.eval?.inSource);
    if (!source || ![MISSING, CLEAN].includes(c.spec.eval.answer)) continue;
    const id = idOf({ ...source, namespace: source.namespace ?? c.metadata?.namespace }, c.spec.eval.unit);
    byUnit.set(id, [...(byUnit.get(id) ?? []), c]);
  }
  const newest = (a, b) => (timeOf(b) || 0) - (timeOf(a) || 0) || (b.spec.eval.answer === MISSING) - (a.spec.eval.answer === MISSING);
  return (member, unit, written) => (byUnit.get(idOf(member.ref, unit)) ?? []).filter((c) => isCurrent(c, written)).sort(newest)[0];
}

// The sample of a corpus: the units already answered, then the next ones by rank. A unit is drawn when it is captured,
// or skipped, which no check judges. A unit that a person answered counts as answered even when the answer took it out
// of the pool, as a miss does. A passage too long to write out can't be shown, so it isn't drawn.
export function drawSample({ snapshot: s, verdicts, spotChecks, assessment }) {
  const seed = sha256([s.corpus, ...s.members.map((m) => sha256(m.ledgerBytes))].join(' '));
  const sizes = s.members.map((m) => sampleSize(spotChecks, { genre: m.genre ?? NOT_KNOWN, process: processOf(s, m.ref.name, verdicts, assessment) }));
  const { size, clean } = sizes.sort((a, b) => b.size - a.size || a.clean - b.clean)[0] ?? { size: FIRST, clean: 0 };
  const answerOn = currentAnswers(spotChecks);
  const verdictOn = currentVerdicts(s, verdicts);
  const pool = [];
  let answered = 0;
  let misses = 0;
  for (const m of s.members) {
    const member = m.ref.name;
    for (const u of m.ledger.units.filter((x) => x.state !== 'structure')) {
      const written = writeUnit(s, member, u.id);
      if (written.unchecked) continue;
      const answer = answerOn(m, u.id, written);
      if (answer) {
        answered++;
        if (answer.spec.eval.answer === MISSING) misses++;
        continue;
      }
      const passed = () => verdictOn({ question: 'complete', member, unit: u.id, written })?.spec.eval.answer === ACCEPT.complete;
      const unitState = u.state === 'skipped' ? 'skipped' : u.state === 'captured' || (u.state === 'claimed' && passed()) ? 'captured' : undefined;
      if (!unitState) continue;
      pool.push({ rank: sha256(`${seed} ${member} ${u.id}`),
        item: { member, unit: u.id, unitState, text: written.text, ...(written.reason !== undefined && { reason: written.reason }) } });
    }
  }
  pool.sort((a, b) => (a.rank < b.rank ? -1 : 1));
  const items = pool.slice(0, Math.max(0, size - answered)).map((p) => p.item);
  return { seed, size, clean, answered, left: items.length, misses, items };
}

// Each unit still skipped in which a person found something missing. No check judges a skipped unit, so only this says
// that skipping it was wrong.
export function wrongSkips(s, spotChecks) {
  if (!spotChecks.length) return [];
  const answerOn = currentAnswers(spotChecks);
  return s.members.flatMap((m) => m.ledger.units.filter((u) => u.state === 'skipped').flatMap((u) => {
    const answer = answerOn(m, u.id, writeUnit(s, m.ref.name, u.id));
    return answer?.spec.eval.answer === MISSING ? [{ member: m.ref.name, unit: u.id, reason: strings(answer.spec.rdfs?.comment)[0] }] : [];
  }));
}

// A person's answer on one passage of the sample, to store. missing is what the person said is missing, or undefined
// when nothing is. member: the member's ref. written: what writeUnit returned. It writes nothing.
export function answerSample({ item, written, member, seed, process, genre, missing }, now) {
  if (missing !== undefined && !missing.trim()) throw new Error("Say what is missing, in the user's words. Leave it out when nothing is");
  const time = now.toISOString();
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
  if (missing === undefined || item.unitState === 'skipped') return { resources: [spotCheck] };
  // The claims leave something out, so the unit fails its check until they are repaired.
  const { resource } = personVerdict({ member, question: 'complete', id: item.unit, written, reason: missing, answer: 'incomplete' }, now);
  return { resources: [spotCheck, resource] };
}
