// Random damage to a good answer, the same for the same seed.

export function random(seed) {
  let a = seed;
  return (n) => { // mulberry32: a whole number under n
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

const ODD = [null, true, 0, -1.5, '', ' ', 'x', '__proto__', 'constructor', '\ud800', '\u0000', 'a\nb', [], {}, [[]], [null], { value: 'x' }, { value: 1, datatype: {} },
  { value: 'P1D', datatype: 'xsd:duration' }, { claims: [] }, 'supplier', 'bearer', 'Concept/covers', 'u5-fe1a', 'x'.repeat(3000)];
const BITS = ['{', '}', '[', ']', '"', '\\', ':', ',', '\\u00', '```', '\n', '{"claims":', '"claims":[],', '\ud83d', '[[[[[[[[[[[[[[[['];

// Every place in a value that can be changed, as [holder, key].
function places(v, out = []) {
  if (v && typeof v === 'object') for (const k of Object.keys(v)) { out.push([v, k]); places(v[k], out); }
  return out;
}

export function damaged(answer, next) {
  const value = structuredClone(answer);
  const pick = (xs) => xs[next(xs.length)];
  for (let n = next(3); n > 0; n--) {
    const all = places(value);
    if (!all.length) break;
    const [holder, k] = pick(all);
    const how = next(5);
    if (how === 0) Array.isArray(holder) ? holder.splice(Number(k), 1) : delete holder[k];
    else if (how === 1) holder[k] = structuredClone(pick(ODD));
    else if (how === 2) { const [from, at] = pick(all); holder[k] = structuredClone(from[at]); }
    else if (how === 3) Array.isArray(holder) ? holder.push(structuredClone(holder[k])) : (holder[pick(['note', '__proto__x', 'unit', 'id'])] = structuredClone(pick(ODD)));
    else if (typeof holder[k] === 'string') holder[k] = holder[k].slice(next(holder[k].length + 1));
  }
  let text = JSON.stringify(value);
  for (let n = next(4) ? 0 : 1 + next(3); n > 0; n--) {
    const [at, to] = [next(text.length + 1), next(text.length + 1)];
    const how = next(4);
    if (how === 0) text = text.slice(0, at) + pick(BITS) + text.slice(at);
    else if (how === 1) text = text.slice(0, at) + text.slice(at + 1 + next(5));
    else if (how === 2) text = text.slice(0, at) + text.slice(Math.min(at, to), Math.max(at, to)) + text.slice(at);
    else text = text.slice(0, at);
  }
  return text;
}
