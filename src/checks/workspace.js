import YAML from 'yaml';
import { CTX, EVAL, isStatus, keptFor, key } from './snapshot.js';
import { writeClaimLines } from './write.js';
import { norm } from '../ledger/ledger.js';
import { splitUnits } from '../ledger/units.js';
import { keyToRef } from '../mcp/refs.js';
import { refsIn } from '../tools/check.js';
import { waitingIn } from '../update/waits.js';

// Rebuilds the workspace an ingest had from what the Chthonios server stores, so that a later session can repair the
// corpus. The same snapshot always gives the same files.

const EVIDENCE = 'context.chthonios.org/evidence';
const SOURCE = 'context.chthonios.org/source';
const SERVER = 'iac.chthonios.org/';
const NOTE = 'rebuilt from the Chthonios server';
// An apply of the workspace must not change what a check wrote.
const CHECKS = new Set(['verdict', 'corpusassessment', 'corpusgap']);

const isCheck = (r) => r.apiVersion === EVAL && CHECKS.has(String(r.kind).toLowerCase());
const recordKey = (r) => key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind });
const sorted = (items, by) => [...items].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0));
const yaml = (doc) => YAML.stringify(doc, { lineWidth: 0, aliasDuplicateObjects: false });

// The current corpus's Statements as the server holds them, each with its status Statement, which `check` needs, and every resource of its namespace that they name, or that one of
// those resources names in turn: `check --offline` resolves each reference from the workspace's own files.
export async function readStored(reader, s) {
  const counted = new Set(s.statements.map((x) => x.name.toLowerCase()));
  const statements = (await reader.list(CTX, s.namespace, 'Statement')).filter(({ metadata, spec }) =>
    counted.has((isStatus(spec?.predicate) ? String(spec.subject?.name) : metadata.name).toLowerCase()));
  const resources = new Map();
  const inCorpus = (ref) => (ref.namespace ?? s.namespace).toLowerCase() === s.namespace.toLowerCase();
  const todo = [{ apiVersion: EVAL, kind: 'Corpus', name: s.corpus }, ...s.members.map((m) => m.ref)];
  for (const x of statements) {
    const source = keyToRef(x.metadata?.annotations?.[SOURCE]);
    todo.push(...[...refsIn(x.spec)].map(([, ref]) => ref).filter(inCorpus), ...(source && inCorpus(source) ? [source] : []));
  }
  for (const ref of todo) {
    const at = { ...ref, namespace: ref.namespace ?? s.namespace };
    const k = key(at).toLowerCase();
    if (!at.apiVersion || at.kind.toLowerCase() === 'statement' || isCheck(at) || resources.has(k)) continue;
    const r = await reader.read(at.apiVersion, at.namespace, at.kind, at.name);
    resources.set(k, r);
    todo.push(...[...refsIn(r?.spec)].map(([, x]) => x).filter(inCorpus));
  }
  return { statements, resources: [...resources.values()].filter((r) => !!r) };
}

// A stored resource without the annotations and labels the server adds.
export function clean(r) {
  const metadata = { ...r.metadata };
  for (const field of ['annotations', 'labels']) {
    const kept = Object.entries(metadata[field] ?? {}).filter(([k]) => !k.startsWith(SERVER));
    if (kept.length) metadata[field] = Object.fromEntries(kept);
    else delete metadata[field];
  }
  return { ...r, metadata };
}

function statusOf(u, id, statements) {
  const reason = u.reason ?? '';
  if (statements.length) return 'accepted';
  if (reason.includes(`claim ${id} is deferred`)) return 'deferred';
  if (reason.startsWith('rejected:') && reason.slice('rejected:'.length).split(',').some((x) => x.trim() === id)) return 'rejected';
  return u.state === 'skipped' ? 'skipped' : 'merged';
}

// The part of a unit's reason that the ledger won't work out again from the unit's claims.
function ownReason(u, claims) {
  const ids = (status) => claims.filter((c) => c.status === status).map((c) => c.id);
  if (u.state === 'skipped') return claims.length === 1 && claims[0].status === 'skipped' ? undefined : u.reason;
  const deferred = ids('deferred').map((id) => `claim ${id} is deferred`).join('; ');
  if (deferred) {
    if (u.reason === deferred) return undefined;
    return u.reason.endsWith('; ' + deferred) ? u.reason.slice(0, -deferred.length - 2) : u.reason;
  }
  return ids('rejected').length ? undefined : u.reason;
}

const shortName = (part) => part.split('/').slice(-2).join('/');

// Splits a member's units into one segment for each document part its Statements name, in source order: `check` refuses
// a claim file whose Statements name several. Returns [{ part, from, to }], where from and to are places in the ledger.
function segmentsOf(s, m, annotations) {
  const refuse = (a, b) => {
    throw new Error(`${m.ref.name}: its parts ${shortName(a)} and ${shortName(b)} interleave, so its claims can't be split into one segment for each part`);
  };
  const { units } = m.ledger;
  const placed = [];
  units.forEach((u, at) => {
    for (const id of u.claims ?? []) {
      for (const x of s.statements) if (x.member === m.ref.name && x.claim === id) placed.push({ at, part: annotations.get(x.name)[SOURCE] });
    }
  });
  const segments = []; // in source order, because the units are
  for (const { at, part } of placed) {
    if (segments.some((g) => g.part === part)) continue;
    const last = segments.at(-1);
    if (last?.from === at) refuse(last.part, part);
    segments.push({ part, from: at });
  }
  if (!segments.length) segments.push({ part: key(m.ref, s.namespace) });
  segments[0].from = 0;
  segments.forEach((g, i) => { g.to = (segments[i + 1]?.from ?? units.length) - 1; });
  for (const { at, part } of placed) {
    const holds = segments.find((g) => at >= g.from && at <= g.to);
    if (holds.part !== part) refuse(holds.part, part);
  }
  return segments;
}

// One segment's claim file.
function claimFile(s, m, annotations, { from, to }) {
  const { units } = m.ledger;
  // The text the ledger compares evidence with, which leaves out what a reader doesn't see, such as a comment.
  const texts = new Map(splitUnits(new TextDecoder('utf-8', { ignoreBOM: true }).decode(m.bytes)).map((u) => [u.id, u.text]));
  const byId = new Map(units.map((u) => [u.id, u]));
  const doc = { source: m.file, units: [units[from].id, units[to].id], claims: [], skipped: [], gaps: [] };
  for (const u of units.slice(from, to + 1)) {
    const text = texts.get(u.id) ?? '';
    const claims = (u.claims ?? []).map((id) => {
      const statements = s.statements.filter((x) => x.member === m.ref.name && x.claim === id).map((x) => x.name);
      const status = statusOf(u, id, statements);
      // The ledger wants every claim to cite the lead-ins above it, but doesn't record that a rejected claim did.
      const cited = new Set(units.filter((x) => (x.citedBy ?? []).includes(id)));
      for (let up = byId.get(u.parent); up; up = byId.get(up.parent)) if (up.kind === 'lead-in') cited.add(up);
      return {
        id,
        text: writeClaimLines(s, m, id).join('; '),
        unit: u.id,
        context: units.filter((x) => cited.has(x)).map((x) => x.id),
        evidence: statements.map((n) => annotations.get(n)?.[EVIDENCE]).find((e) => e && norm(text).includes(norm(e))) ?? text,
        status,
        statements,
        note: status === 'skipped' ? u.reason : NOTE,
      };
    });
    doc.claims.push(...claims);
    if (u.state !== 'skipped' && u.state !== 'gap') continue;
    const reason = ownReason(u, claims);
    if (reason) doc[u.state === 'gap' ? 'gaps' : 'skipped'].push({ units: [u.id], reason, ...(u.waits && { waits: u.waits }) });
  }
  // A waiting claim is in no claim file, but its Statements still have its ID.
  const taken = [...waitingIn(units.slice(from, to + 1))];
  if (taken.length) doc.taken = taken;
  const leftOut = units.slice(from, to + 1).filter((u) => u.leftOut).map((u) => ({ unit: u.id, passages: u.leftOut }));
  if (leftOut.length) doc.leftOut = leftOut;
  // What an update recorded of the claims that it left in place or gave back.
  const kept = units.slice(from, to + 1).filter((u) => u.links || u.stays).map((u) => ({ unit: u.id, ...(u.links && { links: u.links }), ...(u.stays && { stays: u.stays }) }));
  if (kept.length) doc.kept = kept;
  return doc;
}

// Returns { files, left }. left has the Statements that are in no file, because no ledger lists their claim, such as one
// that an update kept for a person's status: no claim file could hold it, so a check of the folder would always fail. Of those that
// wait for a passage's answer, it has only the ones that a person decided on, with waits.
export function corpusWorkspace(s, stored) {
  const listed = new Map(s.members.map((m) => [m.ref.name, new Set(m.ledger.units.flatMap((u) => u.claims ?? []))]));
  const statusIn = (x) => s.statuses.get(x.name.toLowerCase());
  const waiting = new Set((s.waiting ?? []).filter((x) => keptFor(statusIn(x))));
  const left = sorted([...s.statements.filter((x) => !listed.get(x.member)?.has(x.claim)), ...waiting], (x) => x.name)
    .map((x) => ({ statement: x.name, member: x.member, claim: x.claim, status: statusIn(x), ...(waiting.has(x) && { waits: true }) }));
  const isLeft = new Set(left.map((x) => x.statement.toLowerCase()));
  const about = ({ metadata, spec }) => (isStatus(spec?.predicate) ? String(spec.subject?.name) : metadata.name).toLowerCase();
  const statements = sorted(stored.statements.filter((x) => !isLeft.has(about(x))), (x) => x.metadata.name);
  const annotations = new Map(statements.map((x) => [x.metadata.name, x.metadata.annotations ?? {}]));
  const files = {};
  const add = (name, data) => {
    if (Object.keys(files).some((f) => f.toLowerCase() === name.toLowerCase())) throw new Error(`two files would be named ${name}`);
    files[name] = data;
  };
  for (const m of s.members) {
    add(`source/${m.file}`, m.bytes);
    add(`ledger/${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, m.ledgerBytes);
    for (const g of segmentsOf(s, m, annotations)) {
      const suffix = g.part === key(m.ref, s.namespace) ? '' : `.${g.part.split('/').pop()}`;
      add(`claims/${m.ref.name}${suffix}.yaml`, yaml(claimFile(s, m, annotations, g)));
    }
  }
  const resources = sorted(stored.resources.filter((r) => !isCheck(r)), recordKey);
  files['resources.yaml'] = resources.map((r) => yaml(clean(r))).join('---\n');
  files['statements.yaml'] = statements.map((r) => yaml(clean(r))).join('---\n');
  return { files, left };
}
