import { isType, key, strings, words } from './snapshot.js';

// Writes one claim or one unit of a corpus out as plain text, for a judge. Code writes it, so a model that wrote the
// claim can't repair or hide a fault in the telling. The same snapshot always gives the same text.
//
// Returns { text, statements: [{ name, revision }], sourceDigest, context }, or { unchecked: reason }. A skipped unit
// also has the reason that the ledger gives. It isn't in the text, so a new reason makes no answer stale.

export const LIMIT = 32 * 1024; // in bytes
export const TOO_LONG = `over ${LIMIT / 1024} KB`; // the reason that no check can judge it

const NO_STATEMENTS = '- (no Statements)';
const BACKGROUND = 'Background, about objects of this claim:';
const isStatement = (line) => /^- [^\n]* \| [^\n]* \| /.test(line);
const isClaimLine = (line) => line === NO_STATEMENTS || isStatement(line);
const isPassage = (line) => /^(Unit|Context) \S+, lines \d+-\d+: /.test(line);
const offsetOf = (lines, n) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0);

// Where the claims that end a text begin, or the text's length when it ends with none. It reads backwards, claim by
// claim, so an ID may be anything: with spaces, line breaks, or empty.
function claimsAtEnd(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let start;
  for (let end = lines.length; ;) {
    let at = end - 1;
    while (at >= 0 && isClaimLine(lines[at])) at--;
    if (at < 0 || at === end - 1 || !lines[at].endsWith(':')) break;
    if (lines[at] !== BACKGROUND) {
      while (at > 0 && !lines[at].startsWith('Claim ') && !isPassage(lines[at]) && !isClaimLine(lines[at])) at--;
      if (!lines[at].startsWith('Claim ')) break;
      start = at;
    }
    end = at;
  }
  return start === undefined ? text.length : offsetOf(lines, start);
}

// The passages a written text shows its judge: the section, the unit and the context lines. They are all that comes
// before the first claim, which finish writes as `Claim <id>:` with its "- " lines under it. An ID with no space in it
// is found first, and then any other claims right before it. A passage's own line can look like a claim and end them
// early, so this is for comparing two texts. casePassages tells when it can't be sure.
export function passagesOf(text) {
  const [head] = text.split(/^Claim \S+:\n- /m);
  return head.slice(0, claimsAtEnd(head));
}

// The whole passages of a written text that has this many Statements, or undefined when the text doesn't let one tell
// where they end. It gives no part of them, and no line of a claim.
export function casePassages(text, statements) {
  const lines = text.split('\n');
  const first = lines.findIndex((line, i) => line.startsWith('Claim ') && line.endsWith(':') && isClaimLine(lines[i + 1] ?? ''));
  const start = Math.min(first < 0 ? text.length : offsetOf(lines, first), claimsAtEnd(text));
  const passages = text.slice(0, start);
  const rest = text.slice(start).split('\n');
  const background = rest.lastIndexOf(BACKGROUND);
  const own = rest.slice(0, background < 0 ? undefined : background).filter(isStatement);
  if (own.length !== statements || rest.some(isPassage)) return undefined;
  return rest.filter(isClaimLine).some((line) => passages.includes(line)) ? undefined : passages;
}

// Gives a function that says whether a label names something in these passages: its words must appear in order, as one
// run, within one of them.
export function labelFinder(passages) {
  const runs = passages.map((p) => ` ${words(p).join(' ')} `);
  return (label) => {
    const w = words(label).join(' ');
    return !!w && runs.some((r) => r.includes(` ${w} `));
  };
}

// What is looked up in a member's source and ledger, worked out once.
function viewOf(m) {
  const points = Array.from(m.source);
  const { units } = m.ledger;
  const view = { m, cut: (u) => points.slice(u.range[0], u.range[1]).join(''), holders: new Map(), citing: new Map(), byId: new Map(), headings: units.filter((u) => u.kind === 'heading') };
  const put = (map, k, u) => (map.has(k) ? map.get(k).push(u) : map.set(k, [u]));
  for (const u of units) {
    view.byId.set(u.id, u);
    for (const c of new Set(u.claims)) put(view.holders, c, u); // the units that hold a claim, and those it cites
    for (const c of new Set(u.citedBy)) put(view.citing, c, u);
  }
  // The words of each unit, to look a label up in.
  let find;
  view.inSource = (label) => (find ??= labelFinder(units.map(view.cut)))(label);
  return view;
}
const placeOf = (u) => `${u.id}, lines ${u.lines[0]}-${u.lines[1]}`;

// The passages as lines. It sorts focus and context by their place in the source.
function passageLines({ headings, cut }, focus, context, place = placeOf) {
  const byStart = (a, b) => a.range[0] - b.range[0];
  focus.sort(byStart);
  context.sort(byStart);
  const heading = headings.findLast((u) => u.range[0] < focus[0].range[0]);
  return [
    'Section: ' + (heading ? cut(heading).replace(/^#+\s*/, '') : '(none)'),
    ...focus.map((u) => `Unit ${place(u)}: ${cut(u)}`),
    ...context.map((u) => `Context ${place(u)}: ${cut(u)}`),
  ];
}

const isEntity = (t) => t.kind === 'Entity' && !!t.apiVersion?.startsWith('prov.');
const isCreator = (p) => p.namespace === 'dcterms' && p.name === 'creator';
const isNode = (t) => (t.namespace === 'rdf' && t.name === 'Statement') || (t.namespace === 'owl' && t.name === 'NegativePropertyAssertion');

// "Rules and views" in skills/ingest/patterns.md stores who holds a view as the dcterms:creator of its node, and of the
// graph that has the holder's views. The word creator doesn't tell a judge that somebody thinks what the passage says, so
// these two are written in plain words. A graph is one of views when all that it holds is on nodes of views, and the creator of
// each node is the graph's own. So the corpus's graph isn't one, and neither is one whose creator isn't who holds its views.
function viewsIn(s) {
  const at = (t) => key(t, s.namespace);
  const of = (x) => x.subject.name && at(x.subject);
  const isNodes = (x) => isType(x.predicate) && isNode(x.object);
  const creatorsOf = (k) => new Set(s.statements.filter((x) => isCreator(x.predicate) && of(x) === k).map((x) => (x.object.name ? at(x.object) : undefined)));
  const isOnly = (set, holder) => set.size === 1 && set.has(holder);
  const known = new Map();
  const isOfViews = (graph) => {
    const own = s.statements.filter((x) => x.context?.name && at(x.context) === graph);
    const nodes = new Set(own.filter(isNodes).map(of));
    const [holder] = creatorsOf(graph);
    return holder !== undefined && nodes.size > 0 && own.every((x) => nodes.has(of(x))) && [graph, ...nodes].every((k) => isOnly(creatorsOf(k), holder));
  };
  return {
    isGraph(t) {
      if (!t.name || !isEntity(t)) return false;
      const k = at(t);
      if (!known.has(k)) known.set(k, isOfViews(k));
      return known.get(k);
    },
    isNode: (t) => !!t.name && s.statements.some((x) => isNodes(x) && of(x) === at(t)),
  };
}

// Each written text numbers unnamed things afresh, so the same input gives the same text.
function writer(s, view) {
  const { inSource } = view;
  const views = viewsIn(s);
  const numbers = new Map();
  const counts = new Map();
  const unnamed = (k, kind) => {
    if (!numbers.has(k)) {
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      numbers.set(k, kind + ' ' + n);
    }
    return numbers.get(k);
  };
  const subject = (t) => {
    if (views.isGraph(t)) return 'Some views in this source';
    const k = key(t, s.namespace);
    const r = s.resources.get(k);
    const label = r?.labels.find(inSource);
    if (!label) return unnamed(k, t.kind ?? 'Thing');
    const alt = r.alt.filter(inSource);
    return label + (alt.length ? ' (also: ' + alt.join(', ') + ')' : '');
  };
  const object = (t, predicate) => {
    if (!t.name) return strings(t)[0] ?? String(t.value ?? '');
    if (isType(predicate)) return t.name;
    const r = s.resources.get(key(t, s.namespace));
    const label = r?.labels[0];
    return (label ?? t.name) + (r?.alt.length ? ' (also: ' + r.alt.join(', ') + ')' : '');
  };
  const predicate = (x) => {
    if (isCreator(x.predicate)) {
      if (views.isGraph(x.subject)) return 'are held by';
      if (views.isNode(x.subject)) return 'is the view of';
    }
    return s.predicates.get(key(x.predicate, s.namespace)) ?? x.predicate.name;
  };
  // A background Statement's subject is an object of the claim, so it is named as the claim names it.
  const line = (x, background = false) =>
    '- ' + (background ? object(x.subject, {}) : subject(x.subject)) + ' | ' +
    predicate(x) + ' | ' + object(x.object, x.predicate);
  return { view, line, numbers };
}

// The lines of one claim's Statements.
const claimLines = (w, own) => (own.length ? own.map((x) => w.line(x)) : [NO_STATEMENTS]);

function finish(s, w, focus, claims, judged) {
  const { m, cut } = w.view;
  const context = contextOf(w.view, focus, claims);
  const lines = passageLines(w.view, focus, context);
  const objects = new Set();
  for (const c of claims) {
    const own = judged.filter((x) => x.claim === c);
    lines.push('Claim ' + c + ':', ...claimLines(w, own));
    for (const x of own) if (x.object.name && !isType(x.predicate)) objects.add(key(x.object, s.namespace));
  }
  const background = s.statements.filter(
    (x) => x.member === m.ref.name && !claims.includes(x.claim) && objects.has(key(x.subject, s.namespace))
  );
  if (background.length) lines.push(BACKGROUND, ...background.map((x) => w.line(x, true)));
  const text = lines.join('\n') + '\n';
  if (Buffer.byteLength(text) > LIMIT) return { unchecked: TOO_LONG };
  return {
    text,
    statements: judged.map((x) => ({ name: x.name, revision: x.revision })),
    sourceDigest: m.sha256,
    source: m.ref,
    context: [...focus, ...context].map(cut).join('\n'),
  };
}

const memberNamed = (s, name) => s.members.find((m) => m.ref.name === name);
// The lead-ins or table headers of the units judged, and what the claims cite.
function contextOf({ byId, citing }, focus, claims) {
  const units = [...focus.map((u) => byId.get(u.parent)), ...claims.flatMap((c) => citing.get(c) ?? [])];
  return [...new Set(units)].filter((u) => u && !focus.includes(u));
}

const claimsOn = (unit) => [...new Set([...(unit.claims ?? []), ...(unit.citedBy ?? [])])].sort();

// Gives a function that writes the passages of one claim or unit exactly, as eval works them out. passagesOf reads them
// back from a written text, and stops early at a source line that looks like a claim. place says how a unit is named.
// It gives undefined when no unit is judged. The source and the ledger are read once, so don't change them in between.
export function passagesIn(s, member) {
  const m = memberNamed(s, member);
  const view = m && viewOf(m);
  return ({ claim, unit }, place) => {
    const focus = [...(claim !== undefined ? view?.holders.get(claim) ?? [] : [view?.byId.get(unit)].filter(Boolean))];
    if (!focus.length) return undefined;
    const claims = claim !== undefined ? [claim] : claimsOn(focus[0]);
    return passageLines(view, focus, contextOf(view, focus, claims), place).join('\n') + '\n';
  };
}

// Gives a function that writes the lines under `Claim <id>:` alone, whatever the claim's size or Statements. The source
// and the ledger are read once, so don't change them in between.
export function claimLineWriter(s, m) {
  const view = viewOf(m);
  return (id) => claimLines(writer(s, view), s.statements.filter((x) => x.member === m.ref.name && x.claim === id));
}

export const writeClaimLines = (s, m, id) => claimLineWriter(s, m)(id);

// What each number in a written text stands for, such as "Concept 1": Map<number, thing's name>. A judge has only the number.
export function numbered(s, member, { claim, unit }) {
  const m = memberNamed(s, member);
  const w = writer(s, viewOf(m));
  const claims = claim !== undefined ? [claim] : claimsOn(m.ledger.units.find((u) => u.id === unit) ?? {});
  for (const c of claims) claimLines(w, s.statements.filter((x) => x.member === member && x.claim === c));
  return new Map([...w.numbers].map(([k, n]) => [n, k.split('/').pop()]));
}

export function writeClaim(s, member, id) {
  const m = memberNamed(s, member);
  if (!m) return { unchecked: 'unknown claim' };
  const focus = m.ledger.units.filter((u) => (u.claims ?? []).includes(id));
  const judged = s.statements.filter((x) => x.member === member && x.claim === id);
  if (!focus.length && !judged.length) return { unchecked: 'unknown claim' };
  if (!judged.length) return { unchecked: 'no statements' };
  if (judged.every((x) => isType(x.predicate))) return { unchecked: 'types only' };
  if (!focus.length) return { unchecked: 'unknown claim' };
  return finish(s, writer(s, viewOf(m)), focus, [id], judged);
}

// Gives a function that writes one unit of a member out. The source and the ledger are read once, so don't change them
// in between.
export function unitWriter(s, member) {
  const m = memberNamed(s, member);
  const view = m && viewOf(m);
  return (id) => {
    const unit = view?.byId.get(id);
    if (!unit) return { unchecked: 'unknown unit' };
    const claims = claimsOn(unit);
    const judged = s.statements.filter((x) => x.member === member && claims.includes(x.claim));
    const written = finish(s, writer(s, view), [unit], claims, judged);
    return unit.state === 'skipped' && !written.unchecked && unit.reason ? { ...written, reason: unit.reason } : written;
  };
}

export const writeUnit = (s, member, id) => unitWriter(s, member)(id);
