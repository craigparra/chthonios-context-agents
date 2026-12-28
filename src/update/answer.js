import { isDeepStrictEqual } from 'node:util';
import { literalProblem } from '../tools/check.js';
import { above, literalType, oneLine, typeKey, unitsIn, vocabularyOf } from './brief.js';

// Reads a model's answer to a brief. The answer is data: each ID, quotation, literal and name in it is checked here, and
// what fails is a gap with the reason. Nothing is repaired by guessing, and nothing is dropped without a word.

const NEW_ID = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const START = /\{\s*"(?:claims|things|skipped|gaps)"\s*:/g;
const ZONE = '(?:Z|[+-]\\d{2}:\\d{2})?';
const [MONTH, DAY] = ['(?:0[1-9]|1[0-2])', '(?:0[1-9]|[12]\\d|3[01])'];
const TIME = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?';
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
// How each datatype writes a value. literalProblem also knows the calendar.
const LEXICAL = Object.fromEntries(Object.entries({
  integer: '[+-]?\\d+', int: '[+-]?\\d+', long: '[+-]?\\d+', nonNegativeInteger: '\\+?\\d+', positiveInteger: '\\+?0*[1-9]\\d*',
  decimal: NUMBER, double: `${NUMBER}(?:[eE][+-]?\\d+)?|[+-]?INF|NaN`, float: `${NUMBER}(?:[eE][+-]?\\d+)?|[+-]?INF|NaN`,
  boolean: 'true|false|1|0', anyURI: '\\S+',
  duration: '-?P(?=.)(?:\\d+Y)?(?:\\d+M)?(?:\\d+D)?(?:T(?=.)(?:\\d+H)?(?:\\d+M)?(?:\\d+(?:\\.\\d+)?S)?)?',
  date: `\\d{4}-${MONTH}-${DAY}${ZONE}`, dateTime: `\\d{4}-${MONTH}-${DAY}T${TIME}${ZONE}`, time: `${TIME}${ZONE}`,
  gYear: `-?\\d{4}${ZONE}`, gYearMonth: `\\d{4}-${MONTH}${ZONE}`, gMonth: `--${MONTH}${ZONE}`, gDay: `---${DAY}${ZONE}`, gMonthDay: `--${MONTH}-${DAY}${ZONE}`,
}).map(([k, v]) => [k, new RegExp(`^(?:${v})$`)]));

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isLine = (v) => typeof v === 'string' && v.trim() !== '' && !/[\p{Cc}\u2028\u2029]/u.test(v);
// What the answer says, short enough to name in a reason.
const shown = (v) => {
  const text = oneLine(typeof v === 'string' ? v : JSON.stringify(v) ?? 'nothing');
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

// Where the object that starts at from ends, or -1.
function endOf(text, from) {
  let [depth, quoted] = [0, false];
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

// The one JSON object of an answer, whatever stands around it, such as a fence or a sentence before it.
function objectIn(answer) {
  if (typeof answer !== 'string' || !answer.trim()) fault('there is no answer');
  const found = [];
  let broken = false;
  START.lastIndex = 0;
  for (let at; (at = START.exec(answer));) {
    const end = endOf(answer, at.index);
    if (end < 0) fault('the answer is cut off: its JSON has no end');
    try {
      const value = JSON.parse(answer.slice(at.index, end));
      if (!found.some((x) => isDeepStrictEqual(x, value))) found.push(value);
    } catch {
      broken = true;
    }
    START.lastIndex = end;
  }
  if (found.length > 1) fault('the answer has several JSON objects that differ');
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
  const [, name] = /^(?:xsd:|http:\/\/www\.w3\.org\/2001\/XMLSchema#)(\w+)$/.exec(type.datatype ?? '') ?? [];
  if (name && ((Object.hasOwn(LEXICAL, name) && !LEXICAL[name].test(v.value)) || literalProblem({ value: v.value, datatype: `xsd:${name}` }))) {
    fault(`${shown(v.value)} isn't a value of ${type.datatype}`);
  }
  const { datatype, language } = known;
  return { value: v.value, ...(datatype && { datatype }), ...(language && { language }) };
}

// Whether words are in a text as they stand there, and not as a part of a longer word.
function quotes(text, part) {
  const joins = (a, b) => /[\p{L}\p{N}]/u.test(a ?? '') && /[\p{L}\p{N}]/u.test(b ?? '');
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    if (!joins(text[at - 1], part[0]) && !joins(part.at(-1), text[at + part.length])) return true;
  }
  return false;
}

// snapshot, source, units and context are what the brief was made from. Check its revision before this.
//
// Returns, in the order of the source:
// - claims: [{ unit, context, evidence, statements: [{ subject, predicate, object }] }] with whole references. context has
//   the unit's own lead-ins, which the ledger wants cited, whether or not the answer names them;
// - skipped and gaps: [{ unit, reason }], at most one of each for a unit. Every unit is in claims, skipped or gaps. One in
//   both claims and gaps had another claim refused;
// - things: [{ apiVersion, namespace, kind, name, label }], the new ones that these claims name. Whether the Chthonios
//   server has one by that name already is for the caller to check;
// - problems: [{ unit?, reason }], all that was refused or left out.
export function readAnswer(answer, { snapshot, source, units, context = [] }) {
  const byId = unitsIn(source);
  const missing = [...units, ...context].find((id) => !byId.has(id));
  if (missing) throw new Error(`the source has no unit ${missing}: it may have changed`);
  const asked = new Set(units);
  const shownUnits = new Set([...units, ...context]);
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
    return { claims: [], skipped: [], gaps: inOrder(asked).map((unit) => ({ unit, reason: e.message })), things: [], problems: [{ reason: e.message }] };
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
  const taken = new Set([...vocabulary.predicates, ...vocabulary.classes, ...vocabulary.things]
    .filter((x) => x.ref.namespace.toLowerCase() === snapshot.namespace.toLowerCase()).map((x) => x.ref.name.toLowerCase()));

  // A new thing with a fault is kept with it, so that a claim that names it can say why it was refused.
  const fresh = new Map();
  const newThing = (t) => {
    onlyHas(`the new thing ${shown(t?.id)}`, t, ['id', 'kind', 'label']);
    if (!NEW_ID.test(t.id)) fault(`the ID ${shown(t.id)} of a new thing can't be a name`);
    if (taken.has(t.id)) fault(`the new thing ${shown(t.id)} has the name of one that the corpus has already`);
    if (!vocabulary.kinds.includes(t.kind)) fault(`the new thing ${shown(t.id)} has the kind ${shown(t.kind)}, which the corpus gives none of its things`);
    if (!isLine(t.label)) fault(`the new thing ${shown(t.id)} has no label of one line`);
    const at = t.kind.lastIndexOf('/');
    return { apiVersion: t.kind.slice(0, at), namespace: snapshot.namespace, kind: t.kind.slice(at + 1), name: t.id, label: t.label.trim() };
  };
  for (const t of things) {
    const id = typeof t?.id === 'string' ? t.id.toLowerCase() : undefined;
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

  const kept = [];
  const seen = new Set(); // the new things that some claim names
  const used = new Set(); // and those that a claim that is kept names
  const readClaim = (c) => {
    onlyHas('a claim', c, ['unit', 'context', 'evidence', 'statements']);
    const unit = byId.get(c.unit);
    const evidence = reasonOf(c.evidence);
    if (!/[\p{L}\p{N}]/u.test(evidence) || !quotes(oneLine(unit.text), evidence)) fault('a claim\'s evidence isn\'t in the unit');
    const cited = c.context ?? [];
    if (!Array.isArray(cited)) fault('a claim\'s context isn\'t a list');
    const other = cited.find((id) => !shownUnits.has(id));
    if (other !== undefined) fault(`a claim's context has ${shown(other)}, which isn't a unit it was shown`);
    if (!Array.isArray(c.statements) || !c.statements.length) fault('a claim has no Statements');

    const names = new Set();
    const thing = (id, property) => {
      const k = typeof id === 'string' ? id.toLowerCase() : fault(`${shown(id)} isn't the ID of a thing`);
      // A new thing comes first: if the corpus has one by its name, the claim means something else than that one.
      const entry = fresh.get(k);
      if (!entry) return (known.get(k) ?? (property ? predicates.get(k) : undefined) ?? fault(`the thing ${shown(id)} is neither the corpus's nor a new one`)).ref;
      seen.add(k);
      if (entry.reason) fault(entry.reason);
      names.add(k);
      const { label, ...ref } = entry.thing;
      return ref;
    };
    const statements = [];
    for (const x of c.statements) {
      onlyHas('a Statement', x, ['subject', 'predicate', 'object']);
      if (typeof x.subject !== 'string') fault('the subject of a Statement isn\'t the ID of a thing');
      const p = (typeof x.predicate === 'string' && predicates.get(x.predicate.toLowerCase())) || fault(`the corpus doesn't use the predicate ${shown(x.predicate)}`);
      const subject = thing(x.subject);
      let object;
      if (p.type) object = ((typeof x.object === 'string' && classes.get(x.object.toLowerCase())) || fault(`the corpus doesn't use the class ${shown(x.object)}`)).ref;
      else if (isObject(x.object)) object = literal(x.object, p);
      else if (!p.to.size) fault(`the predicate ${p.id} takes a literal, and not a thing`);
      // A denial names the predicate that it denies.
      else object = thing(x.object, [...p.to].some((k) => k.endsWith('Property')));
      const statement = { subject: { ...subject }, predicate: { ...p.ref }, object: { ...object } };
      if (!statements.some((y) => isDeepStrictEqual(y, statement))) statements.push(statement);
    }
    for (const id of names) used.add(id);
    const leadIns = above(byId, unit).filter((u) => u.kind === 'lead-in').map((u) => u.id);
    return { unit: unit.id, context: inOrder(new Set([...cited, ...leadIns])).filter((id) => id !== unit.id), evidence, statements };
  };
  for (const c of claims) {
    if (!asked.has(c?.unit)) {
      problems.push({ reason: `a claim names the unit ${shown(c?.unit)}, which wasn't asked about` });
      continue;
    }
    try {
      const claim = readClaim(c);
      if (kept.some((x) => x.unit === claim.unit && isDeepStrictEqual(x.statements, claim.statements))) problems.push({ unit: c.unit, reason: 'a claim is given twice, so one is left out' });
      else kept.push(claim);
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      refuse(c.unit, e.message);
    }
  }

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
