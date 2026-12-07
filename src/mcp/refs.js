const CURIE_ANNOTATION = 'rdf.chthonios.org/curie';

export function isRef(x) {
  return !!x && typeof x === 'object' && !Array.isArray(x) &&
    ['namespace', 'apiVersion', 'kind', 'name'].every((k) => typeof x[k] === 'string');
}

export function refToKey(ref) {
  return `${ref.apiVersion}/${ref.namespace}/${ref.kind}/${ref.name}`;
}

export function keyToRef(key) {
  if (typeof key !== 'string') return null;
  const p = key.split('/');
  if (p.length !== 5 || !p[0].includes('.') || p.some((s) => s === '')) return null;
  return { namespace: p[2], apiVersion: `${p[0]}/${p[1]}`, kind: p[3], name: p[4] };
}

export function refCurie(ref, annotations) {
  const c = annotations && annotations[CURIE_ANNOTATION];
  return typeof c === 'string' && c ? c : `${ref.namespace}:${ref.name}`;
}

export function parseCurie(s) {
  if (typeof s !== 'string' || s.includes('/') || /\s/.test(s) || s.startsWith('http')) return null;
  const parts = s.split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { prefix: parts[0], local: parts[1] };
}

export function literalKey(v) {
  const raw = v !== null && typeof v === 'object' && 'value' in v ? v.value : v;
  return String(raw).slice(0, 512);
}

export function indexValue(x) {
  return isRef(x) ? refToKey(x) : literalKey(x);
}

export function compactTerm(x) {
  if (isRef(x)) return refCurie(x);
  if (x !== null && typeof x === 'object' && 'value' in x) {
    if (x.language) return `${JSON.stringify(String(x.value))}@${x.language}`;
    if (x.datatype) return `${JSON.stringify(String(x.value))}^^<${x.datatype}>`;
    return JSON.stringify(String(x.value));
  }
  return JSON.stringify(x);
}
