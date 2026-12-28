import { createHash } from 'node:crypto';
import { waitingIn } from '../update/waits.js';
import { ChthoniosError } from '../mcp/client.js';

// Reads one corpus from a Chthonios server: its current members with their sources and ledgers, the Statements of its
// claims, and the labels of what they name. Ported from chthonios-context-agents-server's src/live/claims.ts, so that
// a local session and the agent server write claims out the same way. The design is "Agent routes" in
// chthonios-session-work.

export const EVAL = 'eval.chthonios.org/v1';
export const CTX = 'context.chthonios.org/v1';
const CLAIM = 'context.chthonios.org/claim';
const SOURCE = 'context.chthonios.org/source';
const REVISION = 'iac.chthonios.org/revision';
const LEDGER = 'chthonios-ledger/1';

export const refs = (value) => [value].flat().filter((v) => !!v && typeof v === 'object' && typeof v.name === 'string');
export const key = (t, ns) => [t.apiVersion, t.namespace ?? ns, t.kind, t.name].join('/');
export const strings = (value) =>
  [value].flat().flatMap((v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' && typeof v.value === 'string' ? [v.value] : []));
export const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export const isType = (p) => p.namespace === 'rdf' && p.name === 'type';
export const isStatus = (p) => p?.namespace === 'context' && p.name === 'status';
// A status or an evidence link is about a Statement, not part of its claim. The server can give it the claim's
// annotations, and it changes without the claim changing. Eval leaves the same ones out.
const isSupport = (p) => isStatus(p) || (p?.namespace === 'eval' && (p.name === 'supports' || p.name === 'refutes'));

const enc = encodeURIComponent;
const missing = (e) => {
  if (e instanceof ChthoniosError && e.status === 404) return true;
  throw e;
};

// A CorpusReader over a Client: read(apiVersion, ns, kind, name), list(apiVersion, ns, kind) and file(ns, name).
// A 404 gives undefined, or [] for a list.
export function clientReader(client) {
  return {
    async read(apiVersion, ns, kind, name) {
      try { return await client.get(`/namespaces/${enc(ns)}/${enc(kind)}/${enc(name)}`, { apiVersion }); } catch (e) { missing(e); return undefined; }
    },
    async list(apiVersion, ns, kind) {
      try { return (await client.listAll(`/namespaces/${enc(ns)}/${enc(kind)}`, { apiVersion })).items; } catch (e) { missing(e); return []; }
    },
    async file(ns, name) {
      try { return await client.getBytes(`/documents/${enc(ns)}/${name.split('/').map(enc).join('/')}`); } catch (e) { missing(e); return undefined; }
    },
  };
}

// Each Statement's current status, such as "eval:escalated", by its name in lower case. Eval reads and writes the one
// named <statement>-status, so that one is used when there are several. One that can't be read is undefined.
function statusesOf(all, namespace) {
  const statuses = new Map();
  const here = (t) => t?.kind === 'Statement' && (t.namespace ?? namespace).toLowerCase() === namespace.toLowerCase();
  const status = all.filter((s) => isStatus(s.spec?.predicate) && here(refs(s.spec.subject)[0]))
    .sort((x, y) => (x.metadata.name < y.metadata.name ? -1 : 1));
  const byEval = (s) => s.metadata.name.toLowerCase() === `${s.spec.subject.name}-status`.toLowerCase();
  for (const s of [...status.filter((x) => !byEval(x)), ...status.filter(byEval)]) {
    const [at] = refs(s.spec.object);
    statuses.set(s.spec.subject.name.toLowerCase(), at ? `${at.namespace ?? namespace}:${at.name}` : strings(s.spec.object)[0] || undefined);
  }
  return statuses;
}

// Reads resources by reference, each once: first(refs) lists each kind of which several are wanted, and one(ref) gives
// one, read by itself when no list had it. Names ignore case, as on the Chthonios server.
export function lookup(reader, namespace) {
  const group = (t) => [t.apiVersion, (t.namespace ?? namespace).toLowerCase(), t.kind].join('\0');
  const idOf = (t) => `${group(t)}\0${t.name.toLowerCase()}`;
  const found = new Map();
  const listed = new Set();
  return {
    async first(wanted) {
      const groups = new Map();
      for (const t of wanted) {
        if (found.has(idOf(t))) continue;
        if (!groups.has(group(t))) groups.set(group(t), new Map());
        groups.get(group(t)).set(idOf(t), t);
      }
      for (const [g, terms] of groups) {
        if (terms.size < 2 || listed.has(g)) continue;
        listed.add(g);
        const [t] = terms.values();
        let listing = [];
        try {
          listing = await reader.list(t.apiVersion, t.namespace ?? namespace, t.kind);
        } catch { /* one() reads each, and reports what fails */ }
        for (const r of listing) {
          const id = r?.metadata?.name && `${g}\0${r.metadata.name.toLowerCase()}`;
          if (terms.has(id)) found.set(id, r);
        }
      }
    },
    async one(t) {
      if (!found.has(idOf(t))) found.set(idOf(t), await reader.read(t.apiVersion, t.namespace ?? namespace, t.kind, t.name));
      return found.get(idOf(t));
    },
  };
}

// The status for which an update keeps a Statement, or undefined. Eval sets its own, and a candidate or a draft waits for a
// person. Any other is a person's, also one that an organisation has made for itself, and what is removed can't be had back.
export function keptFor(status) {
  const lc = (x) => x.toLowerCase();
  return status === undefined || ['context:candidate', 'context:draft'].includes(lc(status)) || lc(status).startsWith('eval:') ? undefined : status;
}

export async function readSnapshot(reader, namespace) {
  const things = lookup(reader, namespace);
  const corpora = await reader.list(EVAL, namespace, 'Corpus');
  const earlier = new Set(
    corpora.flatMap((c) => [...refs(c.spec?.dcterms?.isVersionOf), ...refs(c.spec?.prov?.wasRevisionOf)].map((r) => r.name))
  );
  const current = corpora.filter((c) => !earlier.has(c.metadata?.name ?? ''));
  if (current.length !== 1) throw Error('no corpus');
  const members = [];
  for (const part of refs(current[0].spec?.dcterms?.hasPart)) {
    const ref = { ...part, namespace: part.namespace ?? namespace };
    const record = await things.one(ref);
    const uri = strings(record?.spec?.bibo?.uri)[0] ?? '';
    const file = decodeURIComponent(uri.split('/documents/' + ref.namespace + '/')[1] ?? '');
    const data = file ? await reader.file(ref.namespace, file) : undefined;
    if (!data) throw Error(ref.name + " can't be read");
    const sha256 = createHash('sha256').update(data).digest('hex');
    const raw = await reader.file(ref.namespace, `${file}.${sha256.slice(0, 8)}.ledger.json`);
    if (!raw) throw Error('no ledger for ' + ref.name);
    const ledger = JSON.parse(Buffer.from(raw).toString('utf8'));
    if (ledger.format !== LEDGER || ledger.source?.sha256 !== sha256 || !Array.isArray(ledger.units))
      throw Error(ref.name + " has a ledger that can't be used");
    const genre = refs(record.spec.eval?.genre)[0]?.name ?? 'unknown';
    members.push({ ref, genre, file, source: new TextDecoder('utf8', { fatal: true }).decode(data), sha256, ledger, bytes: data, ledgerBytes: raw });
  }

  // A Statement belongs to a member through its source: the member itself, or a part of it.
  const memberOf = new Map();
  const placeOf = (source) => {
    const [group, version, at, kind, name] = source.split('/');
    return { group, version, at, kind, name, complete: !!(group && version && at && kind && name) };
  };
  const owner = async (source) => {
    if (memberOf.has(source)) return memberOf.get(source);
    const { group, version, at, kind, name, complete } = placeOf(source);
    const hit = members.find((m) => m.ref.kind === kind && m.ref.name === name && m.ref.namespace === at);
    let found = hit?.ref.name;
    if (!found && complete) {
      const part = await things.one({ apiVersion: `${group}/${version}`, namespace: at, kind, name });
      const whole = refs(part?.spec?.dcterms?.isPartOf)[0];
      found = members.find((m) => whole && m.ref.name === whole.name && m.ref.kind === whole.kind)?.ref.name;
    }
    memberOf.set(source, found);
    return found;
  };

  const statements = [];
  const all = await reader.list(CTX, namespace, 'Statement');
  const claimed = (s) => !isSupport(s.spec?.predicate) && typeof s.metadata?.annotations?.[CLAIM] === 'string';
  await things.first(all.filter(claimed).map((s) => s.metadata.annotations[SOURCE]).filter((x) => typeof x === 'string').map(placeOf)
    .filter((p) => p.complete).map((p) => ({ apiVersion: `${p.group}/${p.version}`, namespace: p.at, kind: p.kind, name: p.name })));
  for (const s of all) {
    if (isSupport(s.spec?.predicate)) continue;
    const a = s.metadata?.annotations ?? {};
    const claim = a[CLAIM];
    const member = typeof a[SOURCE] === 'string' ? await owner(a[SOURCE]) : undefined;
    if (typeof claim !== 'string' || !member) continue;
    statements.push({
      name: s.metadata.name, claim, member, revision: String(a[REVISION]),
      subject: s.spec?.subject ?? {}, predicate: s.spec?.predicate ?? {}, object: s.spec?.object ?? {},
      ...(refs(s.spec?.context)[0] && { context: refs(s.spec.context)[0] }),
    });
  }
  statements.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

  const isWhole = (t) => t.name && t.kind && t.apiVersion;
  await things.first(statements.flatMap((s) => [s.subject, s.predicate, s.object]).filter(isWhole));
  const resources = new Map();
  const predicates = new Map();
  for (const s of statements) {
    for (const t of [s.subject, s.object]) {
      if (!isWhole(t) || resources.has(key(t, namespace))) continue;
      const r = await things.one(t);
      resources.set(key(t, namespace), { kind: t.kind, labels: strings(r?.spec?.rdfs?.label), alt: strings(r?.spec?.skos?.altLabel) });
    }
    const p = s.predicate;
    if (isWhole(p) && !predicates.has(key(p, namespace))) {
      const r = await things.one(p);
      predicates.set(key(p, namespace), strings(r?.spec?.rdfs?.label)[0] ?? p.name);
    }
  }
  // A Statement of a passage that waits for an answer is no part of the corpus as it is now. waiting has it, so that the
  // passage can be asked about again.
  const waits = new Map(members.map((m) => {
    const held = new Set(m.ledger.units.flatMap((u) => u.claims ?? []));
    return [m.ref.name, new Set([...waitingIn(m.ledger.units)].filter((c) => !held.has(c)))];
  }));
  const isWaiting = (x) => waits.get(x.member).has(x.claim);
  return { namespace, corpus: current[0].metadata.name, members, statements: statements.filter((x) => !isWaiting(x)), waiting: statements.filter(isWaiting), statuses: statusesOf(all, namespace), resources, predicates,
    // Every Statement of the namespace, in lower case: an Assessment can outlive the Statement it is about.
    stored: new Set(all.map((x) => x.metadata.name.toLowerCase())) };
}
