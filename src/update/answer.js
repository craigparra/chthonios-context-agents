import { isDeepStrictEqual } from 'node:util';
import { literalProblem, Ontology } from '../tools/check.js';
import { above, holdersIn, isProperty, literalType, NEW_ID, oneLine, sectionOf, typeKey, unitsIn, vocabularyOf } from './brief.js';
import { curie, isPlainStrength, isStrength, namer, nodesOf, ownTerms } from './views.js';

// Reads a model's answer to a brief. The answer is data: each ID, quotation, literal and name in it is checked here, and
// what fails is a gap with the reason. Nothing is repaired by guessing, and nothing is dropped without a word.

const LARGEST = 2 ** 20; // characters
const DEEPEST = 12; // the form itself has six levels
const START = /\{\s*"(?:claims|things|skipped|gaps)"\s*:/g;
const ZONE = '(?:Z|[+-]\\d{2}:\\d{2})?';
const [MONTH, DAY] = ['(?:0[1-9]|1[0-2])', '(?:0[1-9]|[12]\\d|3[01])'];
const TIME = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?';
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const WHOLE = '[+-]?\\d+';
const TIMES = 'T(?=.)(?:\\d+H)?(?:\\d+M)?(?:\\d+(?:\\.\\d+)?S)?';
const NC = '[\\p{L}_][\\p{L}\\p{N}\\p{M}_.\\-\u00b7]*';
// How each xsd datatype writes a value. literalProblem also knows the calendar.
const LEXICAL = Object.fromEntries(Object.entries({
  string: '.*', normalizedString: '.*', token: '\\S+(?: \\S+)*', language: '[a-zA-Z]{1,8}(?:-[a-zA-Z0-9]{1,8})*',
  Name: `:?${NC}(?::${NC})*`, NCName: NC, NMTOKEN: '[\\p{L}\\p{N}\\p{M}_.:\\-\u00b7]+', hexBinary: '(?:[0-9a-fA-F]{2})*',
  decimal: NUMBER, double: `${NUMBER}(?:[eE][+-]?\\d+)?|[+-]?INF|NaN`, float: `${NUMBER}(?:[eE][+-]?\\d+)?|[+-]?INF|NaN`,
  boolean: 'true|false|1|0', anyURI: '\\S+',
  duration: `-?P(?=.)(?:\\d+Y)?(?:\\d+M)?(?:\\d+D)?(?:${TIMES})?`, yearMonthDuration: '-?P(?=.)(?:\\d+Y)?(?:\\d+M)?', dayTimeDuration: `-?P(?=.)(?:\\d+D)?(?:${TIMES})?`,
  date: `\\d{4}-${MONTH}-${DAY}${ZONE}`, dateTime: `\\d{4}-${MONTH}-${DAY}T${TIME}${ZONE}`, time: `${TIME}${ZONE}`,
  dateTimeStamp: `\\d{4}-${MONTH}-${DAY}T${TIME}(?:Z|[+-]\\d{2}:\\d{2})`,
  gYear: `-?\\d{4}${ZONE}`, gYearMonth: `\\d{4}-${MONTH}${ZONE}`, gMonth: `--${MONTH}${ZONE}`, gDay: `---${DAY}${ZONE}`, gMonthDay: `--${MONTH}-${DAY}${ZONE}`,
}).map(([k, v]) => [k, new RegExp(`^(?:${v})$`, 'u')]));
// The whole numbers, with the least and the most that each holds.
const RANGES = {
  integer: [], nonNegativeInteger: [0n], positiveInteger: [1n], nonPositiveInteger: [undefined, 0n], negativeInteger: [undefined, -1n],
  ...Object.fromEntries([['byte', 8n], ['short', 16n], ['int', 32n], ['long', 64n]].flatMap(([k, bits]) => [
    [k, [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n]], [`unsigned${k[0].toUpperCase()}${k.slice(1)}`, [0n, 2n ** bits - 1n]]])),
};
const WHOLE_NUMBER = new RegExp(`^${WHOLE}$`);

// Why a value isn't one of its datatype, if this can tell. Only xsd's own datatypes are known.
function badValue(value, datatype) {
  const [, name] = /^(?:xsd:|http:\/\/www\.w3\.org\/2001\/XMLSchema#)(.*)$/.exec(datatype ?? '') ?? [];
  if (name === undefined) return undefined;
  if (Object.hasOwn(RANGES, name)) {
    const [least, most] = RANGES[name];
    // BigInt is slow on a very long number, and only the ranges need it.
    if (WHOLE_NUMBER.test(value) && value.length < 1000) {
      const n = BigInt(value.replace(/^\+/, ''));
      if ((least === undefined || n >= least) && (most === undefined || n <= most)) return undefined;
    }
  } else if (!Object.hasOwn(LEXICAL, name)) return `nothing here can check a value of ${datatype}`;
  else if (LEXICAL[name].test(value)) {
    // A day of a month is one that some year has, so it is checked in a leap year.
    const dated = name === 'gMonthDay' ? { value: `2024-${value.slice(2, 7)}`, datatype: 'xsd:date' } : { value, datatype: `xsd:${name === 'dateTimeStamp' ? 'dateTime' : name}` };
    if (!literalProblem(dated)) return undefined;
  }
  return `${shown(value)} isn't a value of ${datatype}`;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isLine = (v) => typeof v === 'string' && v.trim() !== '' && !/[\p{Cc}\u2028\u2029]/u.test(v);
// What the answer says, short enough to name in a reason.
const shown = (v) => {
  let text;
  try { text = typeof v === 'string' ? v : JSON.stringify(v) ?? 'nothing'; } catch { text = 'something that can\'t be written out'; }
  text = oneLine(text);
  return JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}...` : text);
};
const reasonOf = (v) => (typeof v === 'string' ? oneLine(v) : '');

class Fault extends Error {}
const fault = (reason) => { throw new Fault(reason); };
const onlyHas = (what, v, fields) => {
  if (!isObject(v)) fault(`${what} isn't an object`);
  const other = Object.keys(v).find((k) => !fields.includes(k));
  if (other !== undefined) fault(`${what} has a field ${shown(other)}, which means nothing here`);
};

// Where the object that starts at from ends, or -1, and whether an object in it repeats a key: JSON.parse keeps only the
// last, and what the others said would be lost.
function scan(text, from) {
  const open = []; // the keys so far of each object that is open, and null for a list
  let repeats = false;
  let last; // the string just read
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      last = [start, i + 1];
    } else if (c === ':' && open.at(-1) && last) {
      let name;
      try { name = JSON.parse(text.slice(...last)); } catch { /* the whole can't be read either */ }
      if (open.at(-1).has(name)) repeats = true;
      open.at(-1).add(name);
    } else if (c === '{' || c === '[') {
      if (open.push(c === '{' ? new Set() : null) > DEEPEST) fault('the answer\'s JSON is nested too deep');
    } else if (c === ']') {
      if (open.at(-1) === null) open.pop();
    } else if (c === '}') {
      while (open.pop() === null);
      if (!open.length) return { end: i + 1, repeats };
    }
  }
  return { end: -1, repeats };
}

// The one JSON object of an answer, whatever stands around it, such as a fence or a sentence before it.
function objectIn(answer) {
  if (typeof answer !== 'string' || !answer.trim()) fault('there is no answer');
  if (answer.length > LARGEST) fault(`the answer is too long: over ${LARGEST} characters`);
  const found = [];
  let broken = false;
  START.lastIndex = 0;
  for (let at; (at = START.exec(answer));) {
    const { end, repeats } = scan(answer, at.index);
    if (end < 0) fault('the answer is cut off: its JSON has no end');
    let value;
    try { value = JSON.parse(answer.slice(at.index, end)); } catch { broken = true; }
    if (value && repeats) fault('the answer repeats a key in one JSON object, so a part of it would be lost');
    if (value && !found.some((x) => isDeepStrictEqual(x, value))) found.push(value);
    if (found.length > 1) fault('the answer has several JSON objects that differ');
    START.lastIndex = end;
  }
  if (!found.length) fault(broken ? 'the answer\'s JSON can\'t be read' : 'the answer has no JSON object of the form asked for');
  return found[0];
}

function literal(v, p) {
  onlyHas('a literal', v, ['value', 'datatype', 'language']);
  if (!p.literals.size) fault(`the predicate ${p.id} takes no literal`);
  if (!isLine(v.value)) fault(`the value of a literal for ${p.id} isn't one line of text`);
  if (['datatype', 'language'].some((k) => v[k] !== undefined && !isLine(v[k])) || (v.datatype && v.language)) fault(`the literal for ${p.id} has a type that can't be read`);
  const type = literalType(v);
  const known = p.literals.get(typeKey(type));
  if (!known) fault(`the corpus gives ${p.id} no literal ${v.datatype ? `of the datatype ${shown(v.datatype)}` : v.language ? `in the language ${shown(v.language)}` : 'without a datatype or a language'}`);
  const bad = badValue(v.value, type.datatype);
  if (bad) fault(bad);
  const { datatype, language } = known;
  return { value: datatype ? v.value : v.value.trim(), ...(datatype && { datatype }), ...(language && { language }) };
}

// Whether a text can be cut at a place without cutting a word or a number: "1,000", "3.5", "10:30" and "-3" are each one.
// A hyphen after a letter is no sign: "mid-2024".
const JOINED = [[/[\p{L}\p{N}\p{M}]$/u, /^[\p{L}\p{N}\p{M}]/u], [/\p{Nd}$/u, /^[.,:/\-\u2013\u2212]\p{Nd}/u], [/\p{Nd}[.,:/\-\u2013\u2212]$/u, /^\p{Nd}/u], [/(?<![\p{L}\p{N}\p{M}])[+\-\u2212]$/u, /^\p{Nd}/u]];
function cuts(text, at) {
  const [before, after] = [text.slice(Math.max(0, at - 4), at), text.slice(at, at + 4)];
  return JOINED.some(([a, b]) => a.test(before) && b.test(after));
}

// Whether words are in a text as they stand there, whole.
function quotes(text, part) {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) if (!cuts(text, at) && !cuts(text, at + part.length)) return true;
  return false;
}

// Where a kept claim gives a predicate a subject or an object of a kind that the corpus never gave it, and the predicate's
// own domain or range doesn't allow it either. It is worth a person's look, and no reason to refuse the claim.
function unusual(claims, predicates, { statements, namespace }, terms) {
  const docs = terms.filter((d) => d?.metadata);
  const defined = new Set(docs.map((d) => `${d.apiVersion}/${d.metadata.namespace}/${d.kind}/${d.metadata.name}`.toLowerCase()));
  const at = (t) => (t?.name && !t.namespace ? { ...t, namespace } : t);
  const ontology = new Ontology([], docs, [...statements, ...claims.flatMap((c) => c.statements)].map((x) => ({ spec: { subject: at(x.subject), predicate: at(x.predicate), object: at(x.object) } })));
  const byRef = new Map(predicates.map((p) => [JSON.stringify(p.ref), p]));
  const out = [];
  for (const { unit, statements: own } of claims) {
    for (const x of own) {
      const p = byRef.get(JSON.stringify(x.predicate));
      const { apiVersion, namespace: ns, kind, name } = p.ref;
      if (p.takes) continue; // the pack's own for rules and views, whose use is laid down
      const said = defined.has(`${apiVersion}/${ns}/${kind}/${name}`.toLowerCase()) ? ontology.check(x) : ['domain', 'range'];
      for (const [side, used, t] of [['domain', p.from, x.subject], ['range', p.to, p.type ? {} : x.object]]) {
        if (t.kind && !used.has(t.kind) && said.some((m) => m.startsWith(side))) {
          out.push({ unit, reason: `a claim gives the predicate ${p.id} ${side === 'domain' ? 'a subject' : 'an object'} of the kind ${t.kind}, and the corpus has only given it ${[...used].sort().join(', ')}` });
        }
      }
    }
  }
  return out;
}

// snapshot, source, units, context and terms are what the brief was made from. Check its revision before this. No answer
// makes it throw. accepted(unit, holder) says whether a judge has passed a view of that holder on that passage, as holderAccepted in
// stays.js does. The passage then names them well enough. renames has the things that an answer may give again with another label, as
// renamesIn in brief.js gives them. Each is then a new thing, for the claims of this answer.
//
// Returns, in the order of the source:
// - claims: [{ unit, context, evidence, statements: [{ subject, predicate, object, strength? }], holder? }] with whole references. context has
//   the unit's own lead-ins, which the ledger wants cited, whether or not the answer names them. holder is the reference of the
//   thing whose view the claim is, and only a view has it. It can be one of things. strength is the reference of the
//   bcp14 Keyword MUST, and is to be stored as the dcterms:type of that Statement;
// - skipped and gaps: [{ unit, reason }], at most one of each for a unit. Every unit is in claims, skipped or gaps. One in
//   both claims and gaps had another claim refused;
// - things: [{ apiVersion, namespace, kind, name, label }], the new ones that these claims name. Whether the Chthonios
//   server has one by that name already is for the caller to check;
// - problems: [{ unit?, reason }], all that was refused or left out, and what a kept claim relates that its predicate may
//   not be meant for. terms has the predicates' own definitions, which can allow what the corpus hasn't done yet;
// - unreadable: true, only when nothing of the answer could be read, such as one that is cut off. Every unit is then a gap.
export function readAnswer(answer, { snapshot, source, units, context = [], cited = [], terms = [], accepted = () => false, renames = new Set() }) {
  const byId = unitsIn(source);
  const missing = [...units, ...context].find((id) => !byId.has(id));
  if (missing) throw new Error(`the source has no unit ${missing}: it may have changed`);
  const asked = new Set(units);
  const called = namer(snapshot, terms);
  const viewing = holdersIn(snapshot, byId, called);
  const shownUnits = new Set([...units, ...context, ...cited.flatMap((x) => x.units), ...sectionOf(byId, units), ...viewing.extra]);
  const place = new Map([...byId.keys()].map((id, i) => [id, i]));
  const inOrder = (xs, by = (x) => x) => [...xs].sort((a, b) => place.get(by(a)) - place.get(by(b)));

  const problems = [];
  const [gaps, skips] = [new Map(), new Map()];
  const add = (map, unit, reason) => map.set(unit, [...new Set([...(map.get(unit) ?? []), reason])]);
  // A fault of a unit asked about is its gap.
  const refuse = (unit, reason) => {
    problems.push({ ...(asked.has(unit) && { unit }), reason });
    if (asked.has(unit)) add(gaps, unit, reason);
  };
  const listOf = (map) => inOrder(map.keys()).map((unit) => ({ unit, reason: map.get(unit).join('; ') }));

  let given;
  try {
    given = objectIn(answer);
  } catch (e) {
    if (!(e instanceof Fault)) throw e;
    return { claims: [], skipped: [], gaps: inOrder(asked).map((unit) => ({ unit, reason: e.message })), things: [], problems: [{ reason: e.message }], unreadable: true };
  }
  const PARTS = ['claims', 'things', 'skipped', 'gaps'];
  for (const k of Object.keys(given)) if (!PARTS.includes(k)) problems.push({ reason: `the answer has a field ${shown(k)}, which means nothing here` });
  const [claims, things, skipped, open] = PARTS.map((k) => {
    if (given[k] !== undefined && !Array.isArray(given[k])) problems.push({ reason: `${k} isn't a list` });
    return Array.isArray(given[k]) ? given[k] : [];
  });

  const vocabulary = vocabularyOf(snapshot);
  const lookup = (xs) => new Map(xs.map((x) => [x.id.toLowerCase(), x]));
  const [predicates, classes, known] = [vocabulary.predicates, vocabulary.classes, vocabulary.things].map(lookup);
  const notRequired = ownTerms(vocabulary, snapshot, called).notRequired?.toLowerCase();
  const taken = new Set([...vocabulary.predicates, ...vocabulary.classes, ...vocabulary.things]
    .filter((x) => x.ref.namespace.toLowerCase() === snapshot.namespace.toLowerCase()).map((x) => x.ref.name.toLowerCase()));

  // A new thing with a fault is kept with it, so that a claim that names it can say why it was refused.
  const fresh = new Map();
  const earlier = (t) => { const ref = renames.has(t.id) && known.get(t.id)?.ref; return ref && `${ref.apiVersion}/${ref.kind}` === t.kind ? ref : undefined; };
  const isRenamed = (t) => !!earlier(t);
  const newThing = (t) => {
    onlyHas(`the new thing ${shown(t?.id)}`, t, ['id', 'kind', 'label']);
    if (typeof t.id !== 'string') fault(`the ID ${shown(t.id)} of a new thing isn't text`);
    if (!NEW_ID.test(t.id)) fault(`the ID ${shown(t.id)} of a new thing can't be a name`);
    if (taken.has(t.id) && !isRenamed(t)) fault(`the new thing ${shown(t.id)} has the name of one that the corpus has already`);
    if (!vocabulary.kinds.includes(t.kind)) fault(`the new thing ${shown(t.id)} has the kind ${shown(t.kind)}, which the corpus gives none of its things`);
    if (!isLine(t.label)) fault(`the new thing ${shown(t.id)} has no label of one line`);
    const at = t.kind.lastIndexOf('/');
    return { apiVersion: t.kind.slice(0, at), namespace: snapshot.namespace, kind: t.kind.slice(at + 1), name: t.id, label: t.label.trim() };
  };
  for (const t of things) {
    const id = typeof t?.id === 'string' ? t.id.toLowerCase() : undefined;
    // With the label that it has, it is the corpus's own.
    if (id !== undefined && isRenamed(t) && isLine(t.label) && called(earlier(t)).own.includes(t.label.trim())) continue;
    let entry;
    try {
      entry = { thing: newThing(t) };
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      entry = { reason: e.message };
    }
    const twin = fresh.get(id);
    if (twin && !isDeepStrictEqual(twin, entry)) entry = { reason: `the new thing ${shown(id)} is given twice, and not the same` };
    if (id === undefined) problems.push({ reason: entry.reason });
    else fresh.set(id, entry);
  }

  // Whose view a claim is, if it is one. It refuses what the Statements themselves show to be stored wrongly. What the
  // passage means is for a judge.
  const holderOf = (statements, cited, unit) => {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const nodes = nodesOf(statements, snapshot.namespace);
    for (const x of statements) {
      if (x.subject.kind === 'Statement' && curie(x.predicate) === 'dcterms:type' && isStrength(x.object)) {
        fault(isPlainStrength(x.object) ? `a claim gives an earlier Statement the strength ${x.object.name}: give it in the field "strength" of the claim's own Statement`
          : `a claim gives a plain Statement the strength ${x.object.name}, and only MUST can be there: use a node`);
      }
      if (x.strength && nodes.some((n) => same(n.node, x.subject))) fault('a claim gives a Statement of its node the field "strength": a node has its strength as its dcterms:type');
    }
    for (const n of nodes) {
      if (statements.some((x) => ['subject', 'predicate', 'object'].every((k) => same(x[k], n[k])))) fault('a claim gives in a plain Statement what its node says, and that would read as a fact');
      if (!n.denies && !n.holders.size && !n.strengths.length) fault('a claim\'s node has neither a holder nor a strength, so nothing says whose view or which rule it is');
    }
    const holders = new Map(nodes.flatMap((n) => [...n.holders]));
    if (holders.size > 1) fault('a claim is the view of several holders: give one claim for each');
    const [holder] = holders.values();
    if (!holder) return undefined;
    const label = fresh.get(holder.name.toLowerCase())?.thing?.label;
    if (!accepted(unit, holder) && !cited.some((id) => viewing.names(holder, label === undefined ? undefined : [label], byId.get(id)))) {
      fault(`a claim gives the view of ${shown(holder.name)}, and no passage that it cites names them`);
    }
    return holder;
  };

  const kept = [];
  const once = new Set();
  const seen = new Set(); // the new things that some claim names
  const used = new Set(); // and those that a claim that is kept names
  const readClaim = (c) => {
    onlyHas('a claim', c, ['unit', 'context', 'evidence', 'statements']);
    const unit = byId.get(c.unit);
    const evidence = reasonOf(c.evidence);
    if (!/[\p{L}\p{N}]/u.test(evidence) || !quotes(oneLine(unit.text), evidence)) fault(`a claim's evidence ${shown(c.evidence)} isn't in the unit`);
    const cited = c.context ?? [];
    if (!Array.isArray(cited)) fault('a claim\'s context isn\'t a list');
    const other = cited.find((id) => !shownUnits.has(id));
    if (other !== undefined) fault(`a claim's context has ${shown(other)}, which isn't a unit it was shown`);
    if (!Array.isArray(c.statements) || !c.statements.length) fault('a claim has no Statements');

    const names = new Set();
    const thing = (id) => {
      const k = typeof id === 'string' ? id.toLowerCase() : fault(`${shown(id)} isn't the ID of a thing`);
      // A new thing comes first: if the corpus has one by its name, the claim means something else than that one.
      const entry = fresh.get(k);
      if (!entry) return (known.get(k) ?? fault(`the thing ${shown(id)} is neither the corpus's nor a new one`)).ref;
      seen.add(k);
      if (entry.reason) fault(entry.reason);
      names.add(k);
      const { label, ...ref } = entry.thing;
      return ref;
    };
    // The predicate that the node of a Statement names, if it names one.
    const said = (x, follows) => {
      const y = c.statements.find((z) => isObject(z) && z.subject === x.subject && typeof z.predicate === 'string' && curie(predicates.get(z.predicate.toLowerCase())?.ref) === follows);
      return typeof y?.object === 'string' ? predicates.get(y.object.toLowerCase()) : undefined;
    };
    const objectOf = (x, p) => {
      if (p.type) return ((typeof x.object === 'string' && classes.get(x.object.toLowerCase())) || fault(`the corpus doesn't use the class ${shown(x.object)}`)).ref;
      if (p.takes === 'predicate' || (!p.takes && p.to.size && !p.literals.size && [...p.to].every(isProperty))) {
        const id = typeof x.object === 'string' ? x.object.toLowerCase() : '';
        const found = predicates.get(id) ?? known.get(id);
        if (!found || !isProperty(found.ref.kind)) fault(`the predicate ${p.id} takes a predicate, and ${shown(x.object)} isn't one the corpus uses`);
        return found.ref;
      }
      if (p.only === 'literal' && !isObject(x.object)) fault(`the predicate ${p.id} takes a literal, and not a thing`);
      if (p.only === 'thing' && isObject(x.object)) fault(`the predicate ${p.id} takes no literal`);
      // What a node says must be what its own predicate could say.
      const q = p.follows && said(x, p.follows);
      if (q && !q.follows) return objectOf(x, q);
      if (isObject(x.object)) return literal(x.object, p);
      if (!p.takes && !p.to.size) fault(`the predicate ${p.id} takes a literal, and not a thing`);
      return thing(x.object);
    };
    const strengthOf = (x) => {
      const id = typeof x.strength === 'string' ? x.strength.toLowerCase() : '';
      const ref = known.get(id)?.ref;
      if (!ref || !(id === notRequired || isStrength(ref))) fault(`${shown(x.strength)} isn't a strength that a Statement can have`);
      if (!isPlainStrength(ref)) fault(`a claim gives a plain Statement the strength ${shown(x.strength)}, and only MUST can be there: use a node`);
      return ref;
    };
    const statements = new Map(); // by what each says, so that one given twice is kept once
    for (const x of c.statements) {
      onlyHas('a Statement', x, ['subject', 'predicate', 'object', 'strength']);
      if (typeof x.subject !== 'string') fault('the subject of a Statement isn\'t the ID of a thing');
      const p = (typeof x.predicate === 'string' && predicates.get(x.predicate.toLowerCase())) || fault(`the corpus doesn't use the predicate ${shown(x.predicate)}`);
      const subject = thing(x.subject);
      const object = objectOf(x, p);
      const statement = { subject: { ...subject }, predicate: { ...p.ref }, object: { ...object } };
      const strength = x.strength === undefined ? undefined : strengthOf(x);
      const says = JSON.stringify(statement);
      const twin = statements.get(says);
      if (twin && !isDeepStrictEqual(twin.strength, strength)) fault('a claim gives one Statement twice, and not with the same strength');
      statements.set(says, { ...statement, ...(strength && { strength: { ...strength } }) });
    }
    const leadIns = above(byId, unit).filter((u) => u.kind === 'lead-in').map((u) => u.id);
    const own = inOrder(new Set([...cited, ...leadIns])).filter((id) => id !== unit.id);
    const holder = holderOf([...statements.values()], [unit.id, ...own], unit.id);
    for (const id of names) used.add(id);
    return { unit: unit.id, context: own, evidence, statements: [...statements.values()], ...(holder && { holder: { ...holder } }) };
  };
  for (const c of claims) {
    if (!asked.has(c?.unit)) {
      problems.push({ reason: `a claim names the unit ${shown(c?.unit)}, which wasn't asked about` });
      continue;
    }
    try {
      const claim = readClaim(c);
      const same = JSON.stringify([claim.unit, ...claim.statements.map((x) => JSON.stringify(x)).sort()]);
      if (once.has(same)) problems.push({ unit: c.unit, reason: 'a claim is given twice, so one is left out' });
      else kept.push(claim);
      once.add(same);
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      refuse(c.unit, e.message);
    }
  }

  problems.push(...unusual(kept, vocabulary.predicates, snapshot, terms));

  for (const [list, map, what] of [[skipped, skips, 'skips'], [open, gaps, 'gives a gap for']]) {
    for (const x of list) {
      const reason = reasonOf(x?.reason);
      if (!asked.has(x?.unit)) problems.push({ reason: `the answer ${what} the unit ${shown(x?.unit)}, which wasn't asked about` });
      else if (!reason) refuse(x.unit, `the answer ${what} it and gives no reason`);
      else add(map, x.unit, reason);
    }
  }
  const claimed = new Set(claims.map((c) => c?.unit));
  for (const unit of units) {
    if (skips.has(unit) && claimed.has(unit)) refuse(unit, 'the answer skips it and makes a claim of it');
    else if (!skips.has(unit) && !gaps.has(unit) && !claimed.has(unit)) refuse(unit, 'the answer says nothing of it');
    if (gaps.has(unit)) skips.delete(unit);
  }
  for (const [id, { reason }] of fresh) {
    if (!seen.has(id)) problems.push({ reason: reason ?? `no claim names the new thing ${shown(id)}, so it is left out` });
    else if (!reason && !used.has(id)) problems.push({ reason: `only claims that were refused name the new thing ${shown(id)}, so it is left out` });
  }
  return {
    claims: inOrder(kept, (c) => c.unit), skipped: listOf(skips), gaps: listOf(gaps),
    things: [...used].sort().map((id) => fresh.get(id).thing), problems,
  };
}
