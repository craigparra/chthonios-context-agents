// Port of skills/neo4j-export/scripts/mapping.py: Statements to Neo4j rows (graph shape C).
//
// Every referenced resource is a node keyed by uid = apiVersion/namespace/kind/name. Every Statement is a node too
// (the node a reference to it resolves to), linked to its subject, predicate, object and context. A Statement with a
// reference object is also a direct relationship typed by the predicate's curie. A literal object is also a value in
// a list property, named by the predicate's curie, on the subject node. Pure: no I/O, no driver.

export const STATEMENT_GROUP = 'context.chthonios.org/v1';
export const REL_TYPE = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/;
export const LABEL = /^[A-Za-z][A-Za-z0-9_]*$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

// apiVersion/namespace/kind/name. The reference schema requires only kind and name: a missing part is empty.
export function uid(ref) {
  return `${ref.apiVersion ?? ''}/${ref.namespace ?? ''}/${ref.kind}/${ref.name}`;
}

export function curie(ref) {
  return `${ref.namespace ?? ''}:${ref.name}`;
}

export function isRef(x) {
  return isObj(x) && 'kind' in x && 'name' in x;
}

// A Date stands for what a YAML reader makes of an unquoted date or timestamp: midnight UTC is a date, as
// date.isoformat() writes it, anything else a date-time as datetime.isoformat() does (no zone, no zero milliseconds).
// Unlike load.py, integer-valued floats render without ".0" (1.0 gives "1"): JS numbers carry no int/float distinction.
// null renders as "None", as str(None) does.
export function literalText(value) {
  if (value === null || value === undefined) return 'None';
  if (value instanceof Date) {
    const iso = value.toISOString();
    if (iso.endsWith('T00:00:00.000Z')) return iso.slice(0, 10);
    return iso.replace(/Z$/, '').replace(/\.000$/, '');
  }
  return String(value);
}

export function statementRef(st) {
  const md = st.metadata;
  return { namespace: md.namespace, apiVersion: STATEMENT_GROUP, kind: 'Statement', name: md.name };
}

export function dedupe(statements) {
  const seen = new Set();
  const out = [];
  for (const st of statements) {
    const md = st.metadata ?? {};
    const key = JSON.stringify([md.namespace ?? null, md.name ?? null]);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(st);
    }
  }
  return out;
}

// json.dumps(obj, sort_keys=True, separators=(",", ":")): keys sorted, no spaces, non-ASCII as \uXXXX.
// Unlike load.py, integer-valued floats render without ".0" (1.0 gives 1): JS numbers carry no int/float distinction.
function pyJson(v) {
  if (v instanceof Date) return JSON.stringify(literalText(v));
  if (Array.isArray(v)) return `[${v.map(pyJson).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${pyJson(k)}:${pyJson(v[k])}`).join(',')}}`;
  return (JSON.stringify(v) ?? 'null').replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function buildRows(statements, loadedAt) {
  const resources = {};
  const rows = { resources, nodes: resources, statements: [], rels: {}, literals: {}, skipped: [] };
  const resource = (ref) => {
    const key = uid(ref);
    if (!(key in resources)) {
      resources[key] = { uid: key, namespace: ref.namespace ?? '', apiVersion: ref.apiVersion ?? '', kind: ref.kind, name: ref.name, curie: curie(ref) };
    }
    return key;
  };
  const seenLiterals = new Set();
  for (const st of statements) {
    const spec = st.spec ?? {};
    const ns = st.metadata.namespace;
    const stUid = resource(statementRef(st));
    const sUid = resource(spec.subject);
    const pred = spec.predicate;
    let pUid, pCurie;
    if (isRef(pred)) { // the schema also allows free text, such as a CURIE of a vocabulary not loaded here
      pUid = resource(pred);
      pCurie = curie(pred);
    } else {
      pUid = null;
      pCurie = String(pred);
    }
    const obj = spec.object ?? null;
    const ctx = spec.context ?? null;

    const row = {
      uid: stUid, predicate: pCurie, object_kind: null, value: null, datatype: null, language: null, object_json: null,
      context_text: null, loaded_at: loadedAt, subject_uid: sUid, predicate_uid: pUid, object_uid: null, context_uid: null };

    if (isRef(ctx)) row.context_uid = resource(ctx);
    else if (typeof ctx === 'string') row.context_text = ctx;
    const relContext = row.context_uid || row.context_text;

    let literal = null;
    if (isRef(obj)) {
      row.object_kind = 'ref';
      row.object_uid = resource(obj);
    } else if (isObj(obj) && 'value' in obj) {
      row.object_kind = 'literal';
      row.value = literal = literalText(obj.value);
      row.datatype = obj.datatype ?? null;
      row.language = obj.language ?? null;
    } else if (['string', 'number', 'boolean'].includes(typeof obj) || obj instanceof Date) {
      row.object_kind = 'literal';
      row.value = literal = literalText(obj);
    } else {
      row.object_kind = 'blank';
      row.object_json = pyJson(obj);
    }
    rows.statements.push(row);

    if (!REL_TYPE.test(pCurie)) {
      rows.skipped.push([stUid, `predicate ${pyRepr(pCurie)} is not a valid relationship type`]);
      continue;
    }
    if (row.object_uid) {
      (rows.rels[pCurie] ??= []).push({ start: sUid, end: row.object_uid, statement: stUid, namespace: ns, context: relContext });
    } else if (literal !== null && !seenLiterals.has(JSON.stringify([sUid, pCurie, literal]))) {
      seenLiterals.add(JSON.stringify([sUid, pCurie, literal]));
      (rows.literals[pCurie] ??= []).push({ uid: sUid, value: literal });
    }
  }
  return rows;
}

// repr() of a str: single quotes unless the text holds a single quote and no double quote.
function pyRepr(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  const body = s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  return `${q}${q === "'" ? body.replace(/'/g, "\\'") : body}${q}`;
}
