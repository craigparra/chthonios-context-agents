import { parse } from 'yaml';

const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const esc = (key) => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const child = (node, key) => ({
  file: node.file,
  pointer: node.pointer + '/' + esc(key),
  value: node.value[key],
});
const loc = (n) => n.file + '#' + n.pointer;
const entries = (n) => Object.keys(n.value ?? {}).map((k) => [k, child(n, k)]);

export function openapi(ws, file) {
  const docs = new Map();
  function doc(f) {
    if (!docs.has(f)) docs.set(f, parse(ws.read(f)));
    return { file: f, pointer: '', value: docs.get(f) };
  }
  const root = doc(file);
  const version = root.value?.openapi;
  if (!/^3\.(0|1)\.\d+$/.test(version)) throw new Error('expected OpenAPI 3.0 or 3.1');
  const defaultDialect = version.startsWith('3.0.')
    ? 'OpenAPI 3.0'
    : (root.value.jsonSchemaDialect ?? 'https://spec.openapis.org/oas/3.1/dialect/base');
  const schemas = new Map();
  const references = new Map();
  function target(n) {
    const ref = n.value.$ref;
    try {
      const { file, fragment } = ws.resolve(n.file, ref);
      let t = doc(file);
      if (fragment && !fragment.startsWith('/')) throw new Error('unsupported anchor ' + fragment);
      for (const segment of fragment ? fragment.slice(1).split('/') : []) {
        const key = segment.replaceAll('~1', '/').replaceAll('~0', '~');
        if (!Object.hasOwn(t.value ?? {}, key)) throw new Error('missing reference ' + ref);
        t = child(t, key);
      }
      references.set(loc(n), { location: loc(n), reference: ref, target: loc(t) });
      return t;
    } catch (e) {
      ws.warn(loc(n), e.message);
      return null;
    }
  }
  function deref(n) {
    const visited = new Set();
    while (n?.value?.$ref) {
      if (visited.has(loc(n))) {
        ws.warn(loc(n), 'cyclic reference object');
        return null;
      }
      visited.add(loc(n));
      n = target(n);
    }
    return n;
  }
  function schema(n, inherited = defaultDialect, rebased = false) {
    const location = loc(n);
    if (schemas.has(location)) return location;
    const v = n.value;
    const dialect = v?.$schema ?? inherited;
    const rec = { location, dialect };
    schemas.set(location, rec);
    if (v?.$dynamicRef) ws.warn(location, 'review dynamic reference ' + v.$dynamicRef);
    if (typeof v === 'boolean') {
      rec.booleanSchema = v;
      return location;
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid schema at ' + location);
    for (const k of [
      'type',
      'format',
      'nullable',
      'required',
      'enum',
      'const',
      'pattern',
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'multipleOf',
      'minLength',
      'maxLength',
      'minItems',
      'maxItems',
      'uniqueItems',
      'minProperties',
      'maxProperties',
      'readOnly',
      'writeOnly',
      '$ref',
      '$id',
    ])
      if (Object.hasOwn(v, k)) rec[k] = v[k];
    rebased ||= !!v.$id;
    if (v.$ref) {
      if (rebased) ws.warn(location, 'review reference under schema $id: ' + v.$ref);
      else {
        const t = target(n);
        if (t) rec.target = schema(t, dialect);
      }
    }
    // A 3.0 Reference Object ignores siblings.
    if (v.$ref && version.startsWith('3.0.')) return location;
    for (const k of [
      'properties',
      '$defs',
      'patternProperties',
      'dependentSchemas',
      'oneOf',
      'anyOf',
      'allOf',
      'prefixItems',
    ]) {
      if (v[k])
        rec[k] = Object.fromEntries(
          entries(child(n, k)).map(([key, sub]) => [key, schema(sub, dialect, rebased)]),
        );
    }
    for (const k of ['items', 'additionalProperties', 'contains', 'not', 'if', 'then', 'else']) {
      if (Object.hasOwn(v, k)) rec[k] = schema(child(n, k), dialect, rebased);
    }
    return location;
  }
  function parameters(n) {
    if (!n.value.parameters) return [];
    return entries(child(n, 'parameters'))
      .map(([, p]) => deref(p))
      .filter(Boolean);
  }
  function uses(n, role, details = {}) {
    if (!n) return [];
    const base = { role, location: loc(n), ...details };
    if (n.value.schema !== undefined) return [{ ...base, schema: schema(child(n, 'schema')) }];
    if (!n.value.content) return [base];
    return entries(child(n, 'content')).map(([mediaType, m]) => ({
      ...base,
      mediaType,
      location: loc(m),
      ...(m.value.schema !== undefined && { schema: schema(child(m, 'schema')) }),
    }));
  }
  const operations = [];
  for (const [path, item] of entries(child(root, 'paths'))) {
    const p = deref(item);
    if (!p) continue;
    for (const [method, op] of entries(p).filter(([k]) => methods.has(k))) {
      const params = new Map();
      for (const par of [...parameters(p), ...parameters(op)])
        params.set(JSON.stringify([par.value.in, par.value.name]), par);
      const messages = [...params.values()].flatMap((par) =>
        uses(par, 'parameter', { in: par.value.in, name: par.value.name }),
      );
      if (op.value.requestBody) messages.push(...uses(deref(child(op, 'requestBody')), 'request'));
      for (const [status, res] of entries(child(op, 'responses'))) {
        const response = deref(res);
        messages.push(...uses(response, 'response', { status }));
        if (response?.value.headers)
          for (const [name, header] of entries(child(response, 'headers'))) {
            messages.push(...uses(deref(header), 'response-header', { status, name }));
          }
      }
      operations.push({
        path,
        method: method.toUpperCase(),
        operationId: op.value.operationId,
        location: loc(op),
        messages,
      });
    }
  }
  if (root.value.components?.schemas) {
    for (const [, s] of entries(child(child(root, 'components'), 'schemas'))) schema(s);
  }
  return {
    format: 'OpenAPI',
    version,
    file,
    title: root.value.info?.title,
    contractVersion: root.value.info?.version,
    operations,
    schemas: [...schemas.values()],
    references: [...references.values()],
  };
}
