import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CTX, EVAL, key, strings, words } from '../checks/snapshot.js';
import { ACCEPT } from '../checks/verdict.js';
import { verdictName } from '../checks/work.js';
import { SPLITTER } from '../ledger/units.js';
import { readAnswer } from './answer.js';
import { unitsIn, vocabularyOf } from './brief.js';
import { carryVerdicts } from './carry.js';

// Builds the whole of a new version from the plan of an update and the answers on its passages: the things, the
// Statements, their evidence and the ledger. It reads and writes nothing, and the same input always gives the same
// output, because every name comes from content.

const CLAIM = 'context.chthonios.org/claim';
const SOURCE = 'context.chthonios.org/source';
const EVIDENCE = 'context.chthonios.org/evidence';
const MADE = /^c-[0-9a-f]{12}$/; // the claim IDs that this module gives
const LONGEST = 500; // characters of a reason that a model gave
const NAME = 63;
const MARK = 'For a person: ';

const digest = (value, n) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, n);
const concept = (ns, name) => ({ namespace: ns, apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', name });
const property = (ns, name) => ({ namespace: ns, apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name });
const claimsOf = (units) => new Set(units.flatMap((u) => u.claims ?? []));

export const madeHere = (claim) => MADE.test(claim);
export const ledgerName = (file, sha256) => `${file}.${sha256.slice(0, 8)}.ledger.json`;
export const ledgerText = (ledger) => `${JSON.stringify(ledger, null, 1)}\n`;

// A corpus with only the Statements that its ledgers hold. An update that stopped part way leaves others.
export function heldOnly(s) {
  const held = new Map(s.members.map((m) => [m.ref.name, claimsOf(m.ledger.units)]));
  return { ...s, statements: s.statements.filter((x) => held.get(x.member)?.has(x.claim)) };
}

export function shortReason(text) {
  const all = [...text];
  return all.length <= LONGEST ? text : `${all.slice(0, LONGEST).join('')}... (cut here: it had ${all.length} characters)`;
}

// Reads each segment's answer. parts: for each segment, { answer } or { failure }. Returns one result for each segment,
// as readAnswer gives it. A passage that failed is a gap with the reason.
export function readParts({ old, plan, bytes, parts, terms }) {
  return plan.segments.map((segment, i) => {
    const { answer, failure } = parts[i];
    if (failure === undefined) return readAnswer(answer, { snapshot: old, source: bytes, ...segment, terms });
    const reason = `nothing turned the passage into claims: ${failure}`;
    return { claims: [], skipped: [], gaps: segment.units.map((unit) => ({ unit, reason })), things: [], problems: segment.units.map((unit) => ({ unit, reason })) };
  });
}

// How the corpus labels its own things of a kind: the field, the language and the scheme they share.
function labelling(kind, things) {
  const own = things.filter((r) => `${r.apiVersion}/${r.kind}` === kind);
  for (const [ns, field] of [['rdfs', 'label'], ['skos', 'prefLabel'], ['foaf', 'name'], ['dcterms', 'title']]) {
    const first = own.find((r) => strings(r.spec?.[ns]?.[field]).length);
    if (!first) continue;
    const { language } = [first.spec[ns][field]].flat()[0] ?? {};
    const scheme = first.spec.skos?.inScheme;
    return { ns, field, language, scheme: scheme && own.every((r) => isDeepStrictEqual(r.spec?.skos?.inScheme, scheme)) ? scheme : undefined };
  }
  return kind.startsWith('skos.') ? { ns: 'skos', field: 'prefLabel' } : { ns: 'rdfs', field: 'label' };
}

// The new things as resources, for each segment by ID: [[plain, other], ...]. other has the name to use when the plain
// one is taken by something else.
export function thingsOf({ old, terms, read }) {
  const own = new Set(vocabularyOf(old).things.map((x) => key(x.ref, old.namespace).toLowerCase()));
  const things = terms.filter((r) => r.metadata.namespace?.toLowerCase() === old.namespace.toLowerCase()
    && own.has(key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }, old.namespace).toLowerCase()));
  return read.map((r) => new Map(r.things.map(({ apiVersion, namespace, kind, name, label }) => {
    const { ns, field, language, scheme } = labelling(`${apiVersion}/${kind}`, things);
    const spec = { [ns]: { [field]: language ? { value: label, language } : { value: label } } };
    if (scheme) spec.skos = { ...spec.skos, inScheme: scheme };
    const named = (n) => ({ apiVersion, kind, metadata: { name: n, namespace }, spec });
    const tail = `-${digest([apiVersion, kind, name, label], 8)}`;
    return [name, [named(name), named(name.slice(0, NAME - tail.length).replace(/-+$/, '') + tail)]];
  })));
}

const thingKey = (r) => key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }).toLowerCase();

// Settles the name of each new thing. stored: what the Chthonios server has under these names, by thingKey. A name is free
// when nothing has it, or when what has it is the same thing, as after a run that stopped part way.
function nameThings(candidates, stored, problems) {
  const taken = new Map(stored);
  return candidates.map((byId) => new Map([...byId].map(([id, forms]) => {
    const use = forms.find((r) => !taken.has(thingKey(r)) || isDeepStrictEqual(taken.get(thingKey(r)).spec, r.spec));
    if (!use) throw new Error(`the names ${forms.map((r) => r.metadata.name).join(' and ')} for a new thing are both taken by other things`);
    if (use !== forms[0]) problems.push({ reason: `the new thing "${id}" is stored as "${use.metadata.name}", because another thing has its name` });
    taken.set(thingKey(use), use);
    return [id, use];
  })));
}

// Finds where in a new version to say what a person must see about an old unit. Only a unit that no claim holds or cites
// is made a gap, because a gap holds its claims back.
export function placer({ oldUnits, units, plan }) {
  const newOf = new Map([...plan.alignment.alike].map(([n, o]) => [o, n]));
  const at = new Map(units.map((u, i) => [u.id, i]));
  const bare = (u) => !!u && !u.claims?.length && !u.citedBy?.length;
  // The unit with the same words, or the one that stands where the old one did.
  const standIn = (was) => {
    if (newOf.has(was)) return newOf.get(was);
    const g = plan.segments.find((x) => x.replaces.includes(was));
    const fresh = g?.units.filter((id) => !plan.alignment.alike.has(id)) ?? [];
    return fresh[Math.min(g?.replaces.filter((id) => !newOf.has(id)).indexOf(was), fresh.length - 1)];
  };
  // That unit, or else the nearest heading above, or else the nearest unit. undefined when each has claims.
  const placeOf = (was) => {
    const own = standIn(was);
    if (own && bare(units[at.get(own)])) return units[at.get(own)];
    const before = oldUnits.slice(0, oldUnits.findIndex((u) => u.id === was)).findLast((u) => newOf.has(u.id));
    const here = own ? at.get(own) : before ? at.get(newOf.get(before.id)) : 0;
    return units.slice(0, here + 1).findLast((u) => u.kind === 'heading' && bare(u))
      ?? units.map((u, i) => [Math.abs(i - here), u]).filter(([, u]) => bare(u)).sort((a, b) => a[0] - b[0])[0]?.[1];
  };
  return { standIn, placeOf };
}

// Makes a unit a gap that says something to a person. Saying it again changes nothing.
function tell(unit, text) {
  if (unit.reason?.includes(text)) return;
  unit.state = 'gap';
  unit.reason = [unit.reason, text.startsWith(MARK) ? text : MARK + text].filter(Boolean).join('; ');
}

// What a gap's reason says to a person, or undefined.
export const toldIn = (reason) => (reason?.includes(MARK) ? reason.slice(reason.indexOf(MARK)) : undefined);
const said = (words) => `a person said of the earlier version: ${words?.trim() || '(they marked it wrong, and gave no reason)'}`;
const keptText = ({ statement, status }) => `the Statement ${statement}, which a person set to ${status}, is kept, but its passage changed or went`;
const names = (text, statement) => !!text?.includes(`the Statement ${statement}, `);

// Records each kept Statement in the gap of its passage, unless one names it. kept: [{ statement, status, was }]. It changes
// units, and returns kept with the unit of each. One without a unit has nowhere to be said.
export function placeKept(units, kept, { placeOf }) {
  return kept.map(({ was, ...k }) => {
    let unit = units.find((u) => u.state === 'gap' && names(u.reason, k.statement));
    // One of an update that never finished has no passage in the version before this one.
    if (!unit && was !== undefined && (unit = placeOf(was))) tell(unit, keptText(k));
    return { ...k, ...(was !== undefined && { was }), ...(unit && { unit: unit.id }) };
  });
}

// The words that a person's failing Verdicts say and that no segment has shown a model.
export const unshown = (plan, open) => open.filter((x) => !plan.segments.some((g) => g.words.some((w) => w.was === x.unit && w.words === x.words)));

function count(units) {
  const counts = { structure: 0, claimed: 0, skipped: 0, gap: 0, unexamined: 0 };
  for (const u of units) counts[u.state] = (counts[u.state] ?? 0) + 1;
  return counts;
}
export const withUnits = (ledger, units) => ({ ...ledger, counts: count(units), units });

// The Statement that links a claim's evidence to one of its Statements. The names are the claim's, so that a later run can
// make the links again from what is stored.
export function linksOf(claim, statements) {
  const evidence = `${claim}-ev-1`;
  return statements.map((x) => ({
    apiVersion: CTX, kind: 'Statement', metadata: { name: `${evidence}-supports-${digest(x.metadata.name, 8)}`, namespace: x.metadata.namespace },
    spec: {
      subject: { namespace: x.metadata.namespace, apiVersion: EVAL, kind: 'Evidence', name: evidence }, predicate: property('eval', 'supports'),
      object: { namespace: x.metadata.namespace, apiVersion: CTX, kind: 'Statement', name: x.metadata.name },
      ...(x.spec.context && { context: x.spec.context }),
    },
  }));
}

const commonest = (values) => {
  const tally = new Map();
  for (const v of values) { const k = JSON.stringify(v); tally.set(k, [(tally.get(k)?.[0] ?? 0) + 1, v]); }
  return [...tally.values()].sort((a, b) => b[0] - a[0])[0]?.[1];
};

// old: the corpus with the old version, held Statements only. bytes, file, sha256: the new version. read: readParts' result.
// candidates: thingsOf's. stored: the resources under those names. raw: the namespace's Statements as the server has
// them. kept: the Statements with a status that a person set, whose claims go. models: what wrote the answers.
//
// Returns { ledger, things, statements, statuses, evidence, kept, problems, unplaced }. unplaced has what a person said that no
// gap could hold.
export function assemble({ old, member, bytes, file, sha256, plan, read, candidates, stored, raw, verdicts, kept, models }) {
  const m = old.members.find((x) => x.ref.name === member);
  const { namespace } = old;
  const units = structuredClone(plan.units);
  const byId = new Map(units.map((u) => [u.id, u]));
  const problems = [];
  const named = nameThings(candidates, stored, problems);

  const rawOf = new Map(raw.map((x) => [x.metadata.name, x]));
  const ownRaw = old.statements.filter((x) => x.member === member).map((x) => ({ claim: x.claim, doc: rawOf.get(x.name) })).filter((x) => x.doc);
  const context = commonest(ownRaw.map((x) => x.doc.spec.context).filter(Boolean));
  const partOf = new Map(ownRaw.map((x) => [x.claim, x.doc.metadata.annotations[SOURCE]]));
  const partIn = (u) => u?.claims?.map((c) => partOf.get(c)).find(Boolean);
  const oldById = new Map(m.ledger.units.map((u) => [u.id, u]));
  const carried = plan.units.map(partIn);
  const index = new Map(units.map((u, i) => [u.id, i]));
  // The document part of a new claim: that of the passage it replaces, or else of the nearest claim before it, or after.
  const sourceFor = (unit, segment) => {
    const i = index.get(unit);
    return segment.replaces.map((id) => partIn(oldById.get(id))).find(Boolean)
      ?? carried.slice(0, i).findLast(Boolean) ?? carried.slice(i).find(Boolean) ?? key(m.ref, namespace);
  };

  const things = new Map();
  const [statements, statuses, evidence, fresh] = [[], [], [], []];
  read.forEach((r, i) => {
    problems.push(...r.problems);
    const refs = named[i];
    for (const t of refs.values()) things.set(thingKey(t), t);
    const settle = (t) => {
      const use = t.namespace === namespace && refs.get(t.name);
      return use && use.kind === t.kind && use.apiVersion === t.apiVersion ? { ...t, name: use.metadata.name } : { ...t };
    };
    for (const c of r.claims) {
      const own = c.statements.map((x) => ({ subject: settle(x.subject), predicate: { ...x.predicate }, object: settle(x.object) }));
      const claim = `c-${digest([m.sha256, sha256, member, c.unit, c.context, c.evidence, own], 12)}`;
      const source = sourceFor(c.unit, plan.segments[i]);
      const unit = byId.get(c.unit);
      unit.claims = [...(unit.claims ?? []), claim];
      for (const id of c.context) byId.get(id).citedBy = [...(byId.get(id).citedBy ?? []), claim];
      own.forEach((x, n) => {
        const name = `${claim}-${n + 1}`;
        fresh.push({ name, claim, member, revision: 'new', ...x });
        const spec = { ...x, ...(context && { context }) };
        statements.push({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace, annotations: { [CLAIM]: claim, [EVIDENCE]: c.evidence, [SOURCE]: source } }, spec });
        statuses.push({ apiVersion: CTX, kind: 'Statement', metadata: { name: `${name}-status`, namespace }, spec: {
          subject: { namespace, apiVersion: CTX, kind: 'Statement', name }, predicate: property('context', 'status'), object: concept('context', 'candidate'), ...(context && { context }) } });
      });
      evidence.push({ apiVersion: EVAL, kind: 'Evidence', metadata: { name: `${claim}-ev-1`, namespace }, spec: {
        rdfs: { comment: { value: `The source states it: ${c.evidence}`, language: 'en' } },
        eval: { basedOn: { namespace: 'eval', apiVersion: EVAL, kind: 'Basis', name: 'corpus-verbatim' }, sourceKey: source.split('/').pop(), quote: c.evidence } } });
    }
    const [skips, gaps] = [r.skipped, r.gaps].map((xs) => new Map(xs.map((x) => [x.unit, shortReason(x.reason)])));
    for (const id of plan.segments[i].units) {
      const u = byId.get(id);
      u.state = gaps.has(id) ? 'gap' : skips.has(id) ? 'skipped' : 'claimed';
      const reason = gaps.get(id) ?? skips.get(id);
      if (reason !== undefined) u.reason = reason; else delete u.reason;
    }
  });

  // What people said. A model that made a claim of the passage has taken it into account, and the check judges that. One that
  // skipped it, or failed, has not.
  const place = placer({ oldUnits: m.ledger.units, units, plan });
  const unplaced = [];
  const say = (was, text, more = {}) => {
    const u = place.placeOf(was);
    if (u) tell(u, text); else unplaced.push({ was, words: text, ...more });
  };
  const passed = (u) => u.state === 'skipped' || u.state === 'gap';
  for (const { units: ids, words: all } of plan.segments) {
    for (const x of all) {
      const at = x.unit ?? place.standIn(x.was);
      const own = x.unit ? [] : ids.filter((id) => !plan.alignment.alike.has(id));
      const to = [at, ...own.filter((id) => byId.get(id).state === 'skipped')].map((id) => byId.get(id)).find((u) => u && passed(u));
      if (to) tell(to, said(x.words));
      else if (!at) say(x.was, said(x.words));
    }
  }
  const shown = new Set(plan.segments.flatMap((g) => g.words.map((w) => w.was)));
  for (const g of plan.gone) if (!shown.has(g.unit)) for (const w of g.words ?? []) say(g.unit, said(w));
  const still = new Set(plan.alignment.same.values());
  for (const u of m.ledger.units) if (!still.has(u.id) && u.state === 'gap' && toldIn(u.reason)) say(u.id, toldIn(u.reason));

  const held = claimsOf(units);
  const next = { ...old, statements: [...old.statements.filter((x) => x.member !== member || held.has(x.claim)), ...fresh],
    members: old.members.map((x) => (x === m ? { ...m, file, bytes, sha256, source: new TextDecoder('utf-8', { fatal: true }).decode(bytes), ledger: { ...m.ledger, units } } : x)) };
  for (const x of unshown(plan, carryVerdicts(old, next, verdicts, plan.alignment).open)) {
    if (plan.gone.some((g) => g.unit === x.unit && g.words?.includes(x.words))) continue; // said above
    say(x.unit, said(x.words), { verdict: verdictName(x.claim === undefined ? 'complete' : 'faithful', member, x.claim ?? x.unit) });
  }
  const placed = placeKept(units, kept, place);

  const { madeBy } = m.ledger;
  const makers = [...new Set(models)].filter((x) => !madeBy?.includes(x));
  const ledger = withUnits({
    format: m.ledger.format, splitter: SPLITTER,
    // A process that isn't known stays unknown, so that the sample stays whole.
    ...(madeBy !== undefined && { madeBy: statements.length ? [madeBy, ...makers].join('; ') : madeBy }),
    source: { name: file, sha256 }, counts: undefined,
  }, units);
  return { ledger, things: [...things.values()], statements, statuses, evidence, kept: placed, problems, unplaced };
}

// A person's failing Verdict on something that went, whose words no gap has and no model was shown. It is kept.
export function wordsAtRisk(verdict, plan, units) {
  const e = verdict?.spec?.eval;
  if (e?.judgedBy !== 'person' || e.answer === ACCEPT[e.question]) return false;
  const text = strings(verdict.spec.rdfs?.comment)[0];
  return !units.some((u) => u.reason?.includes(said(text))) && !plan.segments.some((g) => g.words.some((w) => w.words === text));
}

// The things that the new claims use again, whose label's words were in the old source and aren't in the new one.
export function staleLabels({ old, next, member, labelsOf }) {
  const [before, after] = [old, next].map((s) => s.members.find((m) => m.ref.name === member));
  const oldClaims = claimsOf(before.ledger.units);
  const runsOf = (m) => [...unitsIn(m.bytes).values()].map((u) => ` ${words(u.text).join(' ')} `);
  const [was, now] = [before, after].map(runsOf);
  const used = new Map(vocabularyOf(old).things.map((x) => [key(x.ref, old.namespace).toLowerCase(), x.ref]));
  const out = new Map();
  for (const x of next.statements) {
    if (x.member !== member || oldClaims.has(x.claim)) continue;
    for (const t of [x.subject, x.object]) {
      const k = t?.name && key(t, old.namespace).toLowerCase();
      if (!k || !used.has(k) || out.has(k)) continue;
      const lost = labelsOf(t).find((label) => {
        const run = ` ${words(label).join(' ')} `;
        return run.trim() && was.some((r) => r.includes(run)) && !now.some((r) => r.includes(run));
      });
      if (lost !== undefined) out.set(k, { thing: used.get(k), label: lost });
    }
  }
  return [...out.values()];
}
