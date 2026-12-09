import { DOMParser } from '@xmldom/xmldom';

const W = 'http://schemas.xmlsoap.org/wsdl/';
const X = 'http://www.w3.org/2001/XMLSchema';
const S11 = W + 'soap/';
const S12 = W + 'soap12/';
const kids = (n) => Array.from(n.childNodes).filter((e) => e.nodeType === 1);
const elements = (n, ns, name) => kids(n).filter((e) => e.namespaceURI === ns && e.localName === name);
const soap = (n, name) => kids(n).filter((e) => [S11, S12].includes(e.namespaceURI) && e.localName === name);
const a = (n, k) => (n.hasAttribute(k) ? n.getAttribute(k) : undefined);
const expanded = (ns, name) => '{' + ns + '}' + name;

export function wsdl(ws, entry) {
  const files = new Map(),
    sources = new WeakMap(),
    visited = new Set();
  const annotations = [];
  const schemas = [],
    messages = [],
    interfaces = [],
    bindings = [],
    endpoints = [],
    imports = [];
  const declarations = new Map(),
    links = [];
  function document(file) {
    if (!files.has(file)) {
      const xml = ws.read(file);
      const root = new DOMParser({
        onError(level, message) {
          throw new Error(file + ': ' + message);
        },
      }).parseFromString(xml, 'application/xml').documentElement;
      sources.set(root.ownerDocument, file);
      for (const n of Array.from(root.ownerDocument.getElementsByTagName('*'))) {
        for (const kind of ['modelReference', 'liftingSchemaMapping', 'loweringSchemaMapping']) {
          const value = n.getAttributeNS('http://www.w3.org/ns/sawsdl', kind);
          if (value) annotations.push({ location: loc(n), kind, values: value.trim().split(/\s+/) });
        }
      }
      files.set(file, root);
    }
    return files.get(file);
  }
  // Positional paths disambiguate multiple declarations on the same source line.
  function loc(n) {
    const steps = [];
    for (let e = n; e.nodeType === 1; e = e.parentNode) {
      steps.unshift(
        e.tagName + '[' + (elements(e.parentNode, e.namespaceURI, e.localName).indexOf(e) + 1) + ']',
      );
    }
    return sources.get(n.ownerDocument) + '#/' + steps.join('/');
  }
  function qname(n, key, fallback) {
    const raw = a(n, key);
    if (!raw) return undefined;
    const parts = raw.split(':');
    const prefix = parts.length === 2 ? parts[0] : '';
    const ns = n.lookupNamespaceURI(prefix);
    if (prefix && !ns) ws.warn(loc(n), 'unbound prefix in ' + raw);
    return expanded(ns || fallback || '', parts.at(-1));
  }
  function declare(category, name, n) {
    const key = category + ' ' + name;
    if (declarations.has(key) && declarations.get(key) !== loc(n)) ws.warn(loc(n), 'duplicate ' + key);
    declarations.set(key, loc(n));
  }
  function link(record, field, category, name) {
    if (name) {
      record[field] = name;
      links.push({ record, field, category, name });
    }
  }
  function dependency(n, attr, load) {
    const reference = a(n, attr);
    const record = { location: loc(n), kind: n.localName, namespace: a(n, 'namespace'), reference };
    imports.push(record);
    if (!reference) {
      ws.warn(loc(n), 'no local import location');
      return;
    }
    try {
      const { file, fragment } = ws.resolve(sources.get(n.ownerDocument), reference);
      if (fragment) throw new Error('unsupported import fragment');
      record.file = file;
      load(document(file));
    } catch (e) {
      ws.warn(loc(n), e.message);
    }
  }
  function loadSchema(n, inherited = '') {
    if (n.namespaceURI !== X || n.localName !== 'schema') throw new Error('expected XML Schema at ' + loc(n));
    const declared = a(n, 'targetNamespace');
    const ns = declared ?? inherited;
    const key = loc(n) + ' ' + ns;
    if (visited.has(key)) return;
    visited.add(key);
    function walk(parent, owner) {
      for (const e of kids(parent).filter((e) => e.namespaceURI === X)) {
        if (['include', 'import', 'redefine'].includes(e.localName)) {
          dependency(e, 'schemaLocation', (r) => {
            const expected = e.localName === 'import' ? (a(e, 'namespace') ?? '') : ns;
            const actual = a(r, 'targetNamespace');
            if ((actual ?? (e.localName === 'import' ? '' : ns)) !== expected)
              throw new Error('schema target namespace mismatch');
            loadSchema(r, expected);
          });
          if (e.localName === 'redefine') ws.warn(loc(e), 'review redefined components');
          continue;
        }
        const name = a(e, 'name');
        const global = parent === n;
        const component = [
          'element',
          'attribute',
          'complexType',
          'simpleType',
          'group',
          'attributeGroup',
        ].includes(e.localName);
        let next = owner;
        if (component) {
          const rec = {
            location: loc(e),
            namespace: ns,
            kind: e.localName,
            name,
            owner: owner?.location,
            global,
          };
          if (global && name)
            declare(
              ['complexType', 'simpleType'].includes(e.localName) ? 'type' : e.localName,
              expanded(ns, name),
              e,
            );
          for (const attr of ['minOccurs', 'maxOccurs', 'nillable', 'use', 'form'])
            if (e.hasAttribute(attr)) rec[attr] = a(e, attr);
          const fallback = declared ? '' : inherited;
          link(rec, 'type', 'type', qname(e, 'type', fallback));
          link(rec, 'ref', e.localName, qname(e, 'ref', fallback));
          schemas.push(rec);
          next = rec;
        }
        if (owner && ['restriction', 'extension'].includes(e.localName)) {
          owner.derivation = e.localName;
          link(owner, 'baseType', 'type', qname(e, 'base', declared ? '' : inherited));
        }
        if (owner && parent.localName === 'restriction' && e.hasAttribute('value')) {
          (owner.facets ??= []).push({ kind: e.localName, value: a(e, 'value'), location: loc(e) });
        }
        walk(e, next);
      }
    }
    walk(n, undefined);
  }
  function definitions(root) {
    if (root.namespaceURI !== W || root.localName !== 'definitions')
      throw new Error('expected WSDL 1.1 definitions');
    const file = sources.get(root.ownerDocument);
    if (visited.has(file)) return;
    visited.add(file);
    const ns = a(root, 'targetNamespace') ?? '';
    for (const e of elements(root, W, 'import'))
      dependency(e, 'location', (r) => {
        if (a(r, 'targetNamespace') !== a(e, 'namespace')) throw new Error('WSDL import namespace mismatch');
        definitions(r);
      });
    for (const types of elements(root, W, 'types'))
      for (const x of elements(types, X, 'schema')) loadSchema(x);
    for (const m of elements(root, W, 'message')) {
      const name = expanded(ns, a(m, 'name'));
      declare('message', name, m);
      const parts = elements(m, W, 'part').map((p) => {
        const part = { name: a(p, 'name'), location: loc(p) };
        for (const kind of ['type', 'element']) link(part, kind, kind, qname(p, kind));
        return part;
      });
      messages.push({ name, location: loc(m), parts });
    }
    for (const p of elements(root, W, 'portType')) {
      const name = expanded(ns, a(p, 'name'));
      declare('portType', name, p);
      const operations = elements(p, W, 'operation').map((o) => ({
        name: a(o, 'name'),
        location: loc(o),
        messages: kids(o)
          .filter((c) => c.namespaceURI === W && ['input', 'output', 'fault'].includes(c.localName))
          .map((c) => {
            const use = { role: c.localName, name: a(c, 'name'), location: loc(c) };
            link(use, 'message', 'message', qname(c, 'message'));
            return use;
          }),
      }));
      interfaces.push({ name, location: loc(p), operations });
    }
    for (const b of elements(root, W, 'binding')) {
      const name = expanded(ns, a(b, 'name'));
      declare('binding', name, b);
      const ext = soap(b, 'binding')[0];
      const binding = { name, location: loc(b), operations: [] };
      link(binding, 'portType', 'portType', qname(b, 'type'));
      if (ext)
        Object.assign(binding, {
          soapVersion: ext.namespaceURI === S11 ? '1.1' : '1.2',
          style: a(ext, 'style') ?? 'document',
          transport: a(ext, 'transport'),
        });
      for (const o of elements(b, W, 'operation')) {
        const op = soap(o, 'operation')[0];
        const uses = [];
        for (const c of kids(o).filter(
          (c) => c.namespaceURI === W && ['input', 'output', 'fault'].includes(c.localName),
        )) {
          for (const e of kids(c).filter((e) => [S11, S12].includes(e.namespaceURI))) {
            const use = { role: c.localName, name: a(c, 'name'), placement: e.localName, location: loc(e) };
            for (const attr of ['part', 'parts', 'use', 'encodingStyle', 'namespace'])
              if (e.hasAttribute(attr)) use[attr] = a(e, attr);
            link(use, 'message', 'message', qname(e, 'message'));
            uses.push(use);
          }
        }
        binding.operations.push({
          name: a(o, 'name'),
          location: loc(o),
          style: (op && a(op, 'style')) || binding.style,
          action: op && a(op, 'soapAction'),
          uses,
        });
      }
      bindings.push(binding);
    }
    for (const s of elements(root, W, 'service'))
      for (const p of elements(s, W, 'port')) {
        const address = soap(p, 'address')[0];
        const port = {
          service: expanded(ns, a(s, 'name')),
          name: a(p, 'name'),
          location: loc(p),
          address: address && a(address, 'location'),
        };
        link(port, 'binding', 'binding', qname(p, 'binding'));
        endpoints.push(port);
      }
  }
  definitions(document(entry));
  for (const { record, field, category, name } of links) {
    if (category === 'type' && name.startsWith('{' + X + '}')) continue;
    const location = declarations.get(category + ' ' + name);
    if (location) record[field + 'Location'] = location;
    else ws.warn(record.location, 'unresolved ' + category + ' ' + name);
  }
  // Resolve the concrete selection after all imports and abstract messages are known.
  const portTypes = new Map(interfaces.map((p) => [p.name, p]));
  const abstractMessages = new Map(messages.map((m) => [m.name, m]));
  for (const binding of bindings) {
    const iface = portTypes.get(binding.portType);
    if (!iface) continue;
    for (const operation of binding.operations) {
      const matches = iface.operations.filter(
        (candidate) =>
          candidate.name === operation.name &&
          operation.uses.every(
            (u) => !u.name || candidate.messages.some((m) => m.role === u.role && m.name === u.name),
          ),
      );
      if (matches.length !== 1) {
        ws.warn(operation.location, 'cannot uniquely resolve abstract operation ' + operation.name);
        continue;
      }
      const abstract = matches[0];
      operation.operationLocation = abstract.location;
      for (const use of operation.uses) {
        const messageUse = abstract.messages.find(
          (m) => m.role === use.role && (!use.name || m.name === use.name),
        );
        const message = abstractMessages.get(use.message ?? messageUse?.message);
        if (!message) {
          ws.warn(use.location, 'unresolved bound message');
          continue;
        }
        use.messageLocation = message.location;
        const selected = use.part ?? use.parts;
        const names =
          selected === undefined
            ? message.parts.map((p) => p.name)
            : selected.trim().split(/\s+/).filter(Boolean);
        use.partLocations = [];
        for (const name of names) {
          const part = message.parts.find((p) => p.name === name);
          if (part) use.partLocations.push(part.location);
          else ws.warn(use.location, 'unknown part ' + name + ' in ' + message.name);
        }
      }
    }
  }
  return {
    format: 'WSDL',
    version: '1.1',
    file: entry,
    annotations,
    imports,
    endpoints,
    bindings,
    interfaces,
    messages,
    schemas,
  };
}
