import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CTX, EVAL, isStatus, key, refs, strings, words } from '../checks/snapshot.js';
import { ACCEPT } from '../checks/verdict.js';
import { UNANSWERED } from '../checks/summary.js';
import { currentVerdicts, verdictName } from '../checks/work.js';
import { writeUnit } from '../checks/write.js';
import { STRUCTURE } from '../ledger/ledger.js';
import { SPLITTER } from '../ledger/units.js';
import { readAnswer } from './answer.js';
import { heldOnly, oneLine, unitsIn, vocabularyOf, wordsLine } from './brief.js';
import { carryVerdicts, insertedBetween } from './carry.js';
import { earlierIn, holderAccepted, staying } from './stays.js';
import { follow, linksIn, moved, passedOn, stillLeftOut, stoodBefore, waitingIn } from './waits.js';

// Builds the whole of a new version from the plan of an update and the answers on its passages: the things, the
// Statements, their evidence and the ledger. It reads and writes nothing, and the same input always gives the same
// output, because every name comes from content.

const CLAIM = 'context.chthonios.org/claim';
const SOURCE = 'context.chthonios.org/source';
const EVIDENCE = 'context.chthonios.org/evidence';
const MADE = /^c-[0-9a-f]{12}$/; // the claim IDs that this module gives
const LONGEST = 500; // characters of a reason that a model gave
const NAME = 63;
const PROV = 'prov.chthonios.org/v1';
const CREATOR = { namespace: 'dcterms', apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', name: 'creator' };
const STRENGTH = { ...CREATOR, name: 'type' };
const MARK = 'For a person: ';

const digest = (value, n) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, n);
const concept = (ns, name) => ({ namespace: ns, apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', name });
const property = (ns, name) => ({ namespace: ns, apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name });
const claimsOf = (units) => new Set(units.flatMap((u) => u.claims ?? []));

export const madeHere = (claim) => MADE.test(claim);
export const ledgerName = (file, sha256) => `${file}.${sha256.slice(0, 8)}.ledger.json`;
// The fields of each unit are in the order in which account in ledger.js gives them, so that a rebuilt ledger is the same text.
const FIELDS = ['id', 'kind', 'range', 'lines', 'parent', 'state', 'claims', 'citedBy', 'reason', 'waits', 'leftOut', 'links', 'stays'];
const inOrder = (u) => ({ ...Object.fromEntries(FIELDS.filter((f) => Object.hasOwn(u, f)).map((f) => [f, u[f]])), ...u });
export const ledgerText = (ledger) => `${JSON.stringify({ ...ledger, units: ledger.units.map(inOrder) }, null, 1)}\n`;

export { heldOnly };

export function shortReason(text) {
  const all = [...text];
  return all.length <= LONGEST ? text : `${all.slice(0, LONGEST).join('')}... (cut here: it had ${all.length} characters)`;
}

// Reads each segment's answer. parts: for each segment, { answer } or { failure }. Returns one result for each segment,
// as readAnswer gives it. A passage that failed is a gap with the reason, and its first words say that it can be asked again.
// earlier: earlierIn's. renames: for each segment, renamesIn's.
export function readParts({ old, plan, bytes, parts, terms, accepted, earlier = new Map(), renames = [] }) {
  return plan.segments.map((segment, i) => {
    const { answer, failure } = parts[i];
    if (failure === undefined) {
      const { unreadable, ...got } = readAnswer(answer, { snapshot: old, source: bytes, ...segment, terms, accepted: accepted ?? holderAccepted(earlier, old.namespace), renames: renames[i] });
      // A reply that can't be read at all is no answer either.
      if (unreadable) return { ...got, unanswered: true, gaps: got.gaps.map((g) => ({ ...g, reason: UNANSWERED + g.reason })) };
      // A model's words can't pass for that.
      return { ...got, gaps: got.gaps.map((g) => (g.reason.startsWith(UNANSWERED) ? { ...g, reason: `the answer says: ${g.reason}` } : g)) };
    }
    const reason = `${UNANSWERED}${failure}`;
    return { unanswered: true, claims: [], skipped: [], gaps: segment.units.map((unit) => ({ unit, reason })), things: [], problems: segment.units.map((unit) => ({ unit, reason })) };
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
    const text = language ? { value: label, language } : { value: label };
    // A brief and a judge read rdfs:label, so it is always there.
    const spec = { rdfs: { label: text } };
    spec[ns] = { ...spec[ns], [field]: text };
    if (scheme) spec.skos = { ...spec.skos, inScheme: scheme };
    const named = (n) => ({ apiVersion, kind, metadata: { name: n, namespace }, spec });
    const tail = `-${digest([apiVersion, kind, name, label], 8)}`;
    const apart = named(name.slice(0, NAME - tail.length).replace(/-+$/, '') + tail);
    // One of the corpus's with a new label: nothing may change under the name that it has.
    return [name, own.has(key({ apiVersion, namespace, kind, name }).toLowerCase()) ? [apart] : [named(name), apart]];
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
// is made a gap, because a gap holds its claims back. One that is a gap already can say more.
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
    if (own && (bare(units[at.get(own)]) || units[at.get(own)].state === 'gap')) return units[at.get(own)];
    const before = oldUnits.slice(0, oldUnits.findIndex((u) => u.id === was)).findLast((u) => newOf.has(u.id));
    const here = own ? at.get(own) : before ? at.get(newOf.get(before.id)) : 0;
    return units.slice(0, here + 1).findLast((u) => u.kind === 'heading' && bare(u))
      ?? units.map((u, i) => [Math.abs(i - here), u]).filter(([, u]) => bare(u)).sort((a, b) => a[0] - b[0])[0]?.[1];
  };
  return { standIn, placeOf };
}

// Makes a unit a gap that says something to a person. Saying it again changes nothing.
function tell(unit, text) {
  const note = text.startsWith(MARK) ? text : MARK + text;
  if (notesIn(unit.reason).includes(note)) return;
  unit.state = 'gap';
  unit.reason = [unit.reason, note].filter(Boolean).join('; ');
}

// Each thing that a gap's reason says to a person.
export const notesIn = (reason) => (reason?.includes(MARK) ? reason.slice(reason.indexOf(MARK)).split(new RegExp(`; (?=${MARK})`)) : []);
const SAID = 'a person said of the earlier version: ';
const said = (words) => `${SAID}${words?.trim() || '(they marked it wrong, and gave no reason)'}`;
// The person's own words in one of those, or undefined.
export const wordsIn = (note) => (note.startsWith(MARK + SAID) ? note.slice(MARK.length + SAID.length) : undefined);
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

// The Statement that links a claim's evidence to one of its Statements. A later run makes the same links from what is
// stored. The name says what it links, unless that is longer than a name can be.
export function linksOf(claim, statements) {
  const evidence = `${claim}-ev-1`;
  const nameOf = (x, n) => { const name = `${evidence}-supports-${x.metadata.name}`; return name.length > 128 ? `${evidence}-supports-${n + 1}` : name; };
  return statements.map((x, n) => ({
    apiVersion: CTX, kind: 'Statement', metadata: { name: nameOf(x, n), namespace: x.metadata.namespace },
    spec: {
      subject: { namespace: x.metadata.namespace, apiVersion: EVAL, kind: 'Evidence', name: evidence }, predicate: property('eval', 'supports'),
      object: { namespace: x.metadata.namespace, apiVersion: CTX, kind: 'Statement', name: x.metadata.name },
      ...(x.spec.context && { context: x.spec.context }),
    },
  }));
}

const isEntity = (g) => g?.kind === 'Entity' && g.apiVersion === PROV;
const commonest = (values) => {
  const tally = new Map();
  for (const v of values) { const k = JSON.stringify(v); tally.set(k, [(tally.get(k)?.[0] ?? 0) + 1, v]); }
  return [...tally.values()].sort((a, b) => b[0] - a[0])[0]?.[1];
};

const sameRef = (a, b, ns) => !!a?.name && !!b?.name && key(a, ns).toLowerCase() === key(b, ns).toLowerCase();

// The graphs of a corpus: whose views each holds, and which one is the corpus's own. A graph is somebody's when its
// resource or a Statement attributes it. heldNow: the claims that the new version keeps.
function graphsOf({ namespace, contexts, raw, entities, heldNow }) {
  const docs = new Map(entities.map((r) => [thingKey(r), r]));
  const names = (p) => ['creator', 'wasAttributedTo'].includes(p?.name) && ['dcterms', 'prov'].includes(p.namespace);
  const said = raw.filter((x) => names(x.spec?.predicate) && x.spec.subject?.name);
  const holdersIn = (g, statements) => {
    const spec = docs.get(key(g, namespace).toLowerCase())?.spec;
    return [...refs(spec?.prov?.wasAttributedTo), ...refs(spec?.dcterms?.creator), ...statements.filter((x) => sameRef(x.spec.subject, g, namespace)).flatMap((x) => refs(x.spec.object))];
  };
  const isSomeones = (g) => holdersIn(g, said).length > 0;
  const own = commonest(contexts.filter((g) => !isSomeones(g)))
    ?? contexts.flatMap((g) => refs(docs.get(key(g, namespace).toLowerCase())?.spec?.dcterms?.isPartOf))[0];
  const lasting = said.filter((x) => { const c = x.metadata.annotations?.[CLAIM]; return c === undefined || heldNow.has(c); });
  return {
    own, isSomeones, docs,
    // Somebody can be the creator of a document or a view's node too. A graph is a prov Entity that a Statement is in, or
    // that is part of the corpus's own graph. Of several, it is the one with the most Statements, and then the first by name.
    heldBy: (holder) => {
      const graphs = new Map();
      // In one form, because a claim's ID comes from it.
      const count = (g, n) => {
        if (!isEntity(g) || !holdersIn(g, said).some((h) => sameRef(h, holder, namespace))) return;
        const k = key(g, namespace).toLowerCase();
        graphs.set(k, { graph: { namespace: g.namespace ?? namespace, apiVersion: g.apiVersion, kind: g.kind, name: g.name }, n: (graphs.get(k)?.n ?? 0) + n });
      };
      for (const r of entities) if (own && refs(r.spec?.dcterms?.isPartOf).some((g) => sameRef(g, own, namespace))) count({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }, 0);
      for (const x of raw) count(x.spec?.context, 1);
      const [[, { graph } = {}] = []] = [...graphs].sort(([a, x], [b, y]) => y.n - x.n || (a < b ? -1 : 1));
      return graph && { graph, attributed: holdersIn(graph, lasting).length > 0 };
    },
  };
}

// old: the corpus with the old version, held Statements only. bytes, file, sha256: the new version. read: readParts' result.
// candidates: thingsOf's. stored: the resources under those names. raw: the namespace's Statements as the Chthonios server
// has them, and entities its prov Entities, which graphs are. kept: the Statements with a status that a person set, whose claims go. models: what wrote the answers.
// earlier: earlierIn's, made from the same.
//
// Returns { ledger, things, statements, statuses, evidence, kept, problems, unplaced, citationsAdded }. unplaced has what a person
// said that no gap could hold.
export function assemble({ old, member, bytes, file, sha256, plan, read: answers, candidates, stored, raw, entities = [], verdicts, kept, models, earlier = earlierIn({ old, member, plan, bytes, verdicts, raw }) }) {
  const m = old.members.find((x) => x.ref.name === member);
  const { namespace } = old;
  const { stays, read } = staying({ old, member, plan, bytes, earlier, read: answers });
  candidates = candidates.map((byId, i) => new Map([...byId].filter(([id]) => read[i].things.some((t) => t.name === id))));
  const units = structuredClone(plan.units);
  const byId = new Map(units.map((u) => [u.id, u]));
  for (const [id, { claims, reason }] of stays) {
    const u = byId.get(id);
    const back = claims.flatMap((c) => (c.waited ? c.links : []));
    if (claims.length) u.claims = claims.map((c) => c.id);
    if (back.length) u.links = back;
    for (const c of claims) for (const at of c.cites) byId.get(at).citedBy = [...new Set([...(byId.get(at).citedBy ?? []), c.id])];
    if (claims.length) u.stays = { claims: u.claims, passed: claims.filter((c) => c.passed).map((c) => c.id), reason: shortReason(reason) };
  }
  const problems = [];
  const named = nameThings(candidates, stored, problems);

  const rawOf = new Map(raw.map((x) => [x.metadata.name, x]));
  const ownRaw = old.statements.filter((x) => x.member === member).map((x) => ({ claim: x.claim, doc: rawOf.get(x.name) })).filter((x) => x.doc);
  const contexts = ownRaw.map((x) => x.doc.spec.context).filter(Boolean);
  const graphs = graphsOf({ namespace, contexts, raw, entities, heldNow: claimsOf([...units, ...old.members.flatMap((x) => (x === m ? [] : x.ledger.units))]) });
  const graphOf = new Map(ownRaw.map((x) => [x.claim, x.doc.spec.context]));
  // What isn't a view goes with the claim it replaces, or else in the corpus's own graph. Never in somebody's.
  // What stood where each segment is: its claims have the graph and the document part that new ones take.
  const oldTexts = unitsIn(m.bytes);
  const text = unitsIn(bytes);
  const followed = follow(plan, oldTexts, text);
  const between = insertedBetween(m.ledger, plan.alignment.alike, units);
  const stoodIn = new Map(plan.segments.map((g) => [g, stoodBefore(m.ledger, (id) => oldTexts.get(id).text, g, sha256 === m.sha256, text)]));
  const cites = passedOn(plan, plan.segments.map((g) => stoodIn.get(g)), followed, oldTexts, text);
  let citationsAdded = 0;
  const claimsBefore = (segment) => stoodIn.get(segment).flatMap((w) => w.claims ?? []).map((c) => c.id);
  const graphFor = (segment) => claimsBefore(segment).map((c) => graphOf.get(c)).find((g) => g && !graphs.isSomeones(g)) ?? graphs.own;
  const partOf = new Map(ownRaw.map((x) => [x.claim, x.doc.metadata.annotations[SOURCE]]));
  const partIn = (u) => u?.claims?.map((c) => partOf.get(c)).find(Boolean);
  const carried = units.map(partIn);
  const index = new Map(units.map((u, i) => [u.id, i]));
  // The document part of a new claim: that of the passage it replaces, or else of the nearest claim before it, or after.
  const sourceFor = (unit, segment) => {
    const i = index.get(unit);
    return claimsBefore(segment).map((c) => partOf.get(c)).find(Boolean)
      ?? carried.slice(0, i).findLast(Boolean) ?? carried.slice(i).find(Boolean) ?? key(m.ref, namespace);
  };

  const candidate = (of, name, context) => ({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace }, spec: {
    subject: { namespace, apiVersion: CTX, kind: 'Statement', name: of }, predicate: property('context', 'status'), object: concept('context', 'candidate'), ...(context && { context }) } });
  const things = new Map();
  const [statements, statuses, evidence, fresh] = [[], [], [], []];
  const recorded = linksIn(m.ledger.units);
  // What waited lost its statuses. The links come back once the ledger has the claims.
  const hasStatus = new Set(raw.filter((x) => isStatus(x.spec?.predicate)).flatMap((x) => refs(x.spec.subject)).map((t) => t.name));
  const again = new Set([...stays.values()].flatMap((e) => e.claims.filter((c) => c.waited).map((c) => c.id)));
  for (const { claim, doc: { metadata: { name }, spec: { context } } } of ownRaw) if (again.has(claim) && !hasStatus.has(name)) statuses.push(candidate(name, `${name}-status`, context));
  // cited: what the model cites. more: what code cites for it. The claim's ID doesn't come from that.
  const addClaim = ({ unit: at, evidence: quote, own, segment, context }, cited, more = []) => {
    const claim = `c-${digest([m.sha256, sha256, member, at, cited, quote, own], 12)}`;
    const source = sourceFor(at, segment);
    const unit = byId.get(at);
    unit.claims = [...(unit.claims ?? []), claim];
    // One that waited is held again. The ledger has its person's links until settleVersion has stored them.
    if (recorded.has(claim)) unit.links = [...(unit.links ?? []), ...recorded.get(claim)];
    for (const id of [...cited, ...more]) byId.get(id).citedBy = [...(byId.get(id).citedBy ?? []), claim];
    // The strength of a Statement is another one about it, after all of the claim's own.
    const nameOf = (n) => `${claim}-${n + 1}`;
    const strong = own.flatMap(({ strength }, n) => (strength ? [{ subject: { namespace, apiVersion: CTX, kind: 'Statement', name: nameOf(n) }, predicate: STRENGTH, object: strength }] : []));
    [...own.map(({ strength: _s, ...x }) => x), ...strong].forEach((x, n) => {
      const name = nameOf(n);
      fresh.push({ name, claim, member, revision: 'new', ...x });
      statements.push({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace, annotations: { [CLAIM]: claim, [EVIDENCE]: quote, [SOURCE]: source } }, spec: { ...x, ...(context && { context }) } });
      statuses.push(candidate(name, `${name}-status`, context));
    });
    evidence.push({ apiVersion: EVAL, kind: 'Evidence', metadata: { name: `${claim}-ev-1`, namespace }, spec: {
      rdfs: { comment: { value: `The source states it: ${quote}`, language: 'en' } },
      eval: { basedOn: { namespace: 'eval', apiVersion: EVAL, kind: 'Basis', name: 'corpus-verbatim' }, sourceKey: source.split('/').pop(), quote } } });
  };

  // The graph of somebody's views, and the claim that says whose it is when none is left that does. That claim quotes the
  // passage that names them, which their view cites.
  const attributions = new Map();
  const holdersGraph = (holder, c, segment, made) => {
    const known = graphs.heldBy(holder);
    if (known?.attributed) return known.graph;
    const k = key(holder, namespace).toLowerCase();
    if (!attributions.has(k)) {
      const labels = [...(old.resources.get(key(holder, namespace))?.labels ?? []), ...made.filter((t) => t.name === c.holder.name).map((t) => t.label), holder.name.replace(/-/g, ' ')];
      let { graph } = known ?? {};
      if (!graph) {
        const label = { value: `Views of ${labels[0]}`, language: 'en' };
        const spec = { rdfs: { label }, dcterms: { title: label, ...(graphs.own && { isPartOf: graphs.own }) } };
        const forms = [`g-${holder.name}`, `g-${holder.name.slice(0, NAME - 11)}-${digest([k, member], 8)}`]
          .map((name) => ({ apiVersion: PROV, kind: 'Entity', metadata: { name, namespace }, spec }));
        const doc = forms.find((r) => r.metadata.name.length <= NAME && !things.has(thingKey(r)) && (!graphs.docs.has(thingKey(r)) || isDeepStrictEqual(graphs.docs.get(thingKey(r)).spec, spec)));
        if (!doc) throw new Error(`the names for the graph of the views of ${holder.name} are both taken by other things`);
        things.set(thingKey(doc), doc);
        graph = { namespace, apiVersion: PROV, kind: 'Entity', name: doc.metadata.name };
      }
      const names = (id) => { const run = ` ${words(text.get(id).text).join(' ')} `; return labels.some((l) => run.includes(` ${words(l).join(' ')} `)); };
      attributions.set(k, { graph, holder, segment, unit: [c.unit, ...c.context].find(names) ?? c.context[0] ?? c.unit, view: c.unit });
    }
    return attributions.get(k).graph;
  };

  // Where in a segment what stood at an old unit waits: at the unit with its words or nearly, or else at one in its place.
  const targetOf = (segment, was) => {
    const own = followed.like(was);
    if (segment.units.includes(own)) return own;
    const fresh = segment.units.filter((id) => !plan.alignment.alike.has(id));
    const to = fresh.length ? fresh : segment.units;
    return to[Math.floor((segment.replaces.indexOf(was) * to.length) / segment.replaces.length)];
  };

  // Leaves what stood where a segment is to wait for its answer, each with the unit that has its words, or else one in its place.
  const waitFor = (segment) => {
    const [all, more] = [new Map(), new Map()];
    for (const { at, ...w } of stoodIn.get(segment)) {
      const unit = targetOf(segment, at);
      // With what gives them back, if they had passed.
      const stood = [...earlier.values()].find((e) => e.at === at && e.was === w.unit);
      const had = new Map((stood?.claims ?? []).map((c) => [c.id, c]));
      if (stood?.idle) w.idle = true;
      if (had.size) w.claims = w.claims.map((c) => { const { passed, scored = [] } = had.get(c.id); return { ...c, ...(passed && { passed }), ...(scored.length && { scored }) }; });
      if (had.size) for (const { id } of w.claims) for (const x of between.get(at) ?? []) if (x !== unit) more.set(id, [...(more.get(id) ?? []), x]);
      all.set(unit, [...(all.get(unit) ?? []), w]);
    }
    for (const [unit, waits] of all) {
      const u = byId.get(unit);
      const claims = waitingIn([{ waits }]);
      const n = old.statements.filter((x) => x.member === member && claims.has(x.claim)).length;
      if (n) u.reason += `; ${n} earlier ${n === 1 ? 'Statement waits' : 'Statements wait'} for the answer`;
      u.waits = moved(waits, followed.after);
      for (const c of u.waits.flatMap((w) => w.claims ?? [])) c.cites = [...new Set([...c.cites, ...(more.get(c.id) ?? [])])];
    }
  };

  read.forEach((r, i) => {
    problems.push(...r.problems);
    const refs = named[i];
    for (const t of refs.values()) things.set(thingKey(t), t);
    const settle = (t) => {
      const use = t.namespace === namespace && refs.get(t.name);
      return use && use.kind === t.kind && use.apiVersion === t.apiVersion ? { ...t, name: use.metadata.name } : { ...t };
    };
    for (const c of r.claims) {
      const own = c.statements.map((x) => ({ subject: settle(x.subject), predicate: { ...x.predicate }, object: settle(x.object), ...(x.strength && { strength: { ...x.strength } }) }));
      const segment = plan.segments[i];
      const more = [...(cites.get(c.unit) ?? [])].filter((id) => id !== c.unit && !c.context.includes(id));
      citationsAdded += more.length;
      addClaim({ ...c, own, segment, context: c.holder ? holdersGraph(settle(c.holder), c, segment, r.things) : graphFor(segment) }, c.context, more);
    }
    const [skips, gaps] = [r.skipped, r.gaps].map((xs) => new Map(xs.map((x) => [x.unit, shortReason(x.reason)])));
    for (const id of plan.segments[i].units) {
      const u = byId.get(id);
      if (stays.has(id)) {
        u.state = STRUCTURE.has(u.kind) ? 'structure' : 'claimed';
        delete u.waits;
        continue;
      }
      u.state = gaps.has(id) ? 'gap' : skips.has(id) ? 'skipped' : STRUCTURE.has(u.kind) ? 'structure' : 'claimed';
      const reason = gaps.get(id) ?? skips.get(id);
      if (reason !== undefined) u.reason = reason; else delete u.reason;
      delete u.waits; // An answer lets go of them.
    }
    if (r.unanswered) waitFor(plan.segments[i]);
  });

  for (const { graph, holder, segment, unit, view } of attributions.values()) {
    // A gap holds its claims back, so one says nothing here.
    const at = byId.get(unit).state === 'gap' ? view : unit;
    addClaim({ unit: at, evidence: oneLine(text.get(at).text), segment, context: graphs.own, own: [{ subject: graph, predicate: CREATOR, object: holder }] }, []);
    const u = byId.get(at);
    if (u.state === 'skipped' || u.state === 'unexamined') { u.state = 'claimed'; delete u.reason; }
  }

  plan.segments.forEach((g, i) => {
    const first = g.units.map((id) => byId.get(id)).find((u) => u.claims?.length && (!u.stays || u.stays.earlier));
    if (first && read[i].leftOut?.length) first.leftOut = read[i].leftOut;
  });
  const askedOf = new Set(plan.segments.flatMap((g) => g.units));
  for (const x of stillLeftOut(units)) if (askedOf.has(x.unit)) problems.push(x);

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
  const asked = new Set(plan.segments.flatMap((g) => g.words.map((w) => `${w.was}\0${w.words}`)));
  for (const u of m.ledger.units) {
    if (still.has(u.id) || u.state !== 'gap') continue;
    for (const note of notesIn(u.reason)) if (!asked.has(`${u.id}\0${wordsIn(note)}`)) say(u.id, note);
  }

  const held = claimsOf(units);
  // In the source's order, as a rebuilt ledger has them.
  const order = new Map([...held].map((c, i) => [c, i]));
  for (const u of units) if (u.citedBy) u.citedBy.sort((a, b) => order.get(a) - order.get(b));
  const next = { ...old, statements: [...old.statements.filter((x) => x.member !== member || held.has(x.claim)), ...fresh],
    members: old.members.map((x) => (x === m ? { ...m, file, bytes, sha256, source: new TextDecoder('utf-8', { fatal: true }).decode(bytes), ledger: { ...m.ledger, units } } : x)) };
  for (const x of unshown(plan, carryVerdicts(old, next, verdicts, plan.alignment).open)) {
    if (plan.gone.some((g) => g.unit === x.unit && g.words?.includes(x.words))) continue; // said above
    say(x.unit, said(x.words), { verdict: verdictName(x.claim === undefined ? 'complete' : 'faithful', member, x.claim ?? x.unit) });
  }
  // When the source is the same, a new claim can still cite a unit that a person failed. The check then judges it anew, in
  // place of their Verdict.
  if (sha256 === m.sha256) {
    const was = currentVerdicts(old, verdicts);
    for (const { id: unit, claims = [], citedBy = [] } of m.ledger.units) {
      const { claims: now = [], citedBy: cites = [] } = byId.get(unit);
      if (now.length === claims.length && cites.length === citedBy.length) continue;
      const v = was({ question: 'complete', member, unit, written: writeUnit(old, member, unit) });
      if (v?.spec.eval.judgedBy === 'person' && v.spec.eval.answer !== ACCEPT.complete) say(unit, said(strings(v.spec.rdfs?.comment)[0]));
    }
  }
  const claimOf = new Map(ownRaw.map((x) => [x.doc.metadata.name, x.claim]));
  const placed = placeKept(units, kept.filter((k) => !held.has(claimOf.get(k.statement))), place);

  const { madeBy } = m.ledger;
  const makers = [...new Set(models)].filter((x) => !madeBy?.includes(x));
  const ledger = withUnits({
    format: m.ledger.format, splitter: SPLITTER,
    // A process that isn't known stays unknown, so that the sample stays whole.
    ...(madeBy !== undefined && { madeBy: statements.length ? [madeBy, ...makers].join('; ') : madeBy }),
    source: { name: file, sha256 }, counts: undefined,
  }, units);
  return { ledger, things: [...things.values()], statements, statuses, evidence, kept: placed, problems, unplaced, citationsAdded };
}

// Whether the words of a person's failing Verdict are in no gap, and weren't shown to a model that answered. shown: what
// wordsShown gives of the briefs that were answered. ids: the units that the Verdict is about, old and new.
export function wordsAtRisk(verdict, shown, units, ids = []) {
  const e = verdict?.spec?.eval;
  if (e?.judgedBy !== 'person' || e.answer === ACCEPT[e.question]) return false;
  const text = strings(verdict.spec.rdfs?.comment)[0];
  if (units.some((u) => notesIn(u.reason).includes(MARK + said(text)))) return false;
  return !shown.some((x) => x.words === wordsLine(text) && (x.claim === undefined ? ids.includes(x.unit) : x.claim === e.claim));
}

// Puts what a person's Verdict says of an old unit in a gap. false when there is nowhere to put it.
export function placeWords(units, was, verdict, { placeOf }) {
  const unit = was !== undefined && placeOf(was);
  if (unit) tell(unit, said(strings(verdict.spec.rdfs?.comment)[0]));
  return !!unit;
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
