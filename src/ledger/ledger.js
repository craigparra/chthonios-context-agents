import { createHash } from 'node:crypto';
import path from 'node:path';
import { splitUnits, SPLITTER } from './units.js';

// Accounts for every unit of the sources against the claim files. Code can show that a unit has a claim, never that the
// claim says everything the unit does, so `claimed` is the best state given here.

const FORMAT = 'chthonios-ledger/1';
// Headings and table headers are only context: they need no claim.
export const STRUCTURE = new Set(['heading', 'header']);
const UNQUOTED_WORDS = 3;
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function load({ name, bytes }) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${name}: not UTF-8 text`);
  }
  let units;
  try {
    units = splitUnits(text);
  } catch (e) {
    throw new Error(`${name}: ${e.message}`);
  }
  return {
    name, units, sha256: createHash('sha256').update(bytes).digest('hex'),
    byId: new Map(units.map((u, i) => [u.id, { ...u, i, segment: null, claims: [], cited: [], skipped: [], gaps: [] }])),
  };
}

// The runs of words in a unit that none of its claims quotes.
function unquoted(unit) {
  const text = norm(unit.text);
  const quoted = new Uint8Array(text.length); // by position, because quotes can overlap
  for (const c of unit.claims) {
    const e = norm(c.evidence ?? '');
    for (let at = e ? text.indexOf(e) : -1; at >= 0; at = text.indexOf(e, at + 1)) quoted.fill(1, at, at + e.length);
  }
  let rest = '';
  for (let i = 0; i < text.length; i++) rest += quoted[i] ? '\0' : text[i];
  return rest.split(/[\0|]+/).map((s) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((s) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length >= UNQUOTED_WORDS);
}

// madeBy: what wrote the claims, such as the model and the skill's version. Each ledger stores it when it is given.
export function account({ sources, claimFiles, complete = false, madeBy }) {
  const errors = [];
  const warnings = [];
  const names = new Set();
  const loaded = sources.map((s) => {
    const name = path.basename(s.name);
    if (names.has(name.toLowerCase())) throw new Error(`two sources are named ${name}; rename one, because their units and ledgers would collide`);
    names.add(name.toLowerCase());
    return load({ name, bytes: s.bytes });
  });

  const claimIds = new Map();
  const taken = new Set(claimFiles.flatMap(({ doc }) => list(doc?.taken)));
  for (const { file, doc } of claimFiles) {
    const error = (m) => errors.push(`${file}: ${m}`);
    let source = loaded[0];
    if (doc?.source) {
      source = loaded.find((s) => s.name === path.basename(String(doc.source)));
      if (!source) { error(`its source ${doc.source} isn't one of the given sources`); continue; }
    } else if (loaded.length > 1) {
      error('there are several sources, so it must name its source');
      continue;
    }
    const find = (id, what) => {
      const u = source.byId.get(id);
      if (!u) error(`${what}: no unit ${id} in ${source.name}; list them again with \`units\`, because the source may have changed`);
      return u;
    };

    const range = list(doc?.units);
    if (!range.length) error('no units: give the first and last unit of the segment');
    const [first, last] = range.length ? [find(range[0], 'units'), find(range.at(-1), 'units')] : [];
    if (first && last) {
      if (first.i > last.i) error(`units ${first.id} and ${last.id} are out of order`);
      for (const u of source.byId.values()) {
        if (u.i < first.i || u.i > last.i) continue;
        if (u.segment) { error(`unit ${u.id} is already in ${u.segment}`); break; }
        u.segment = file;
      }
    }

    for (const c of list(doc?.claims)) {
      if (claimIds.has(c.id)) error(`claim ${c.id} is also in ${claimIds.get(c.id)}`);
      claimIds.set(c.id, file);
      if (taken.has(c.id)) error(`claim ${c.id} is taken: a Statement that waits for a passage's answer has it. Give this claim another ID`);
      if (!c.unit) { error(`claim ${c.id} names no unit`); continue; }
      const unit = find(c.unit, `claim ${c.id}`);
      if (!unit) continue;
      if (first && last && (unit.i < first.i || unit.i > last.i)) error(`claim ${c.id}: unit ${unit.id} is outside the segment`);
      unit.claims.push(c);
      if (c.status === 'skipped') {
        const reason = c.note ?? c.reason;
        if (!reason) error(`claim ${c.id} is skipped with no note saying why`);
        continue;
      }
      if (!c.evidence) error(`claim ${c.id} has no evidence`);
      else if (!norm(unit.text).includes(norm(c.evidence))) error(`claim ${c.id}'s evidence isn't in unit ${unit.id}: "${unit.text.slice(0, 80)}"`);
      const context = list(c.context).map((id) => find(id, `claim ${c.id} context`)).filter(Boolean);
      if (c.status !== 'rejected') for (const u of context) u.cited.push(c);
      for (let up = source.byId.get(unit.parent); up; up = source.byId.get(up.parent)) {
        if (up.kind === 'lead-in' && !context.includes(up)) error(`claim ${c.id} doesn't cite its lead-in ${up.id} in context: "${up.text.slice(0, 80)}"`);
      }
    }
    for (const { unit, passages } of list(doc?.leftOut)) {
      const u = find(unit, 'leftOut');
      if (u && list(passages).length) u.leftOut = passages;
    }
    for (const { unit, links, stays } of list(doc?.kept)) Object.assign(find(unit, 'kept') ?? {}, { links, stays });
    for (const [key, what] of [['skipped', 'skipped'], ['gaps', 'gap']]) {
      for (const entry of list(doc?.[key])) {
        const ids = list(entry.units);
        if (!ids.length) error(`a ${what} entry names no units`);
        if (!entry.reason) error(`${what} ${ids.join(', ')} has no reason`);
        for (const id of ids) {
          const u = find(id, what);
          u?.[key].push(entry.reason ?? '');
          // What an update left to wait for the passage, in a workspace that was rebuilt.
          if (u && key === 'gaps' && list(entry.waits).length) u.waits = entry.waits;
        }
      }
    }
  }

  const ledgers = [];
  const summary = [];
  for (const s of loaded) {
    const counts = { structure: 0, claimed: 0, skipped: 0, gap: 0, unexamined: 0 };
    const outside = [];
    if (!s.units.length) errors.push(`${s.name}: no text`);
    const units = [...s.byId.values()].map((u) => {
      const live = u.claims.filter((c) => !['skipped', 'rejected', 'deferred'].includes(c.status));
      const held = u.claims.filter((c) => c.status === 'deferred');
      const passed = u.claims.filter((c) => c.status === 'skipped');
      const users = [...live, ...u.cited];
      const at = `${s.name} ${u.id}`;
      let state = 'unexamined';
      let reason;
      if (u.gaps.length || held.length) {
        state = 'gap';
        reason = [...u.gaps, ...held.map((c) => `claim ${c.id} is deferred`)].join('; ');
      } else if (u.skipped.length) {
        state = 'skipped';
        reason = u.skipped.join('; ');
        if (live.length) errors.push(`${at}: it is skipped, but claim ${live[0].id} quotes it`);
      } else if (STRUCTURE.has(u.kind)) {
        state = 'structure';
      } else if (u.kind === 'unreadable') {
        if (u.segment) errors.push(`${at}: unreadable content (${u.text.slice(0, 60)}) needs a gap or a skip reason`);
      } else if (!live.length && u.cited.length && u.kind !== 'lead-in') {
        // A claim elsewhere depends on it, which says nothing about the facts it states itself.
        errors.push(`${at}: it is only cited as context: "${u.text.slice(0, 80)}". Add a claim for what it states, or a skip reason if it states nothing more`);
      } else if (users.length) {
        const open = live.filter((c) => c.status !== 'merged' && !list(c.statements).length);
        if (open.length) (complete ? errors : warnings).push(`${at}: it has a claim but no Statement: ${open.map((c) => c.id).join(', ')}`);
        else state = 'claimed';
        for (const words of live.length ? unquoted({ text: u.text, claims: u.claims }) : []) {
          if (u.kind !== 'lead-in') warnings.push(`${at}: no claim quotes "${words.slice(0, 120)}"`);
        }
      } else if (passed.length) {
        state = 'skipped';
        reason = passed.map((c) => c.note ?? c.reason ?? '').join('; ');
      } else if (u.claims.length) {
        state = 'gap';
        reason = `rejected: ${u.claims.map((c) => c.id).join(', ')}`;
      } else if (u.segment) {
        errors.push(`${at}: it has no claim, citation, gap or skip reason: "${u.text.slice(0, 80)}"`);
      }
      if (!u.segment && state !== 'structure') outside.push(u.id);
      counts[state]++;
      return {
        id: u.id, kind: u.kind, range: u.range, lines: u.lines, parent: u.parent, state,
        ...(u.claims.length ? { claims: u.claims.map((c) => c.id) } : {}),
        ...(u.cited.length ? { citedBy: u.cited.map((c) => c.id) } : {}),
        ...(reason ? { reason } : {}),
        ...(state === 'gap' && u.waits ? { waits: u.waits } : {}),
        ...(u.leftOut ? { leftOut: u.leftOut } : {}),
        ...(state !== 'gap' && u.links ? { links: u.links } : {}),
        // It is said of all of these claims. A repair that takes one away ends it.
        ...(state !== 'gap' && u.stays?.claims?.every((c) => live.some((x) => x.id === c)) ? { stays: u.stays } : {}),
      };
    });
    if (outside.length) {
      (complete ? errors : warnings).push(`${s.name}: ${outside.length} ${outside.length === 1 ? 'unit is' : 'units are'} in no segment${complete ? '' : ' yet'}: ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ', ...' : ''}`);
    }
    ledgers.push({ format: FORMAT, splitter: SPLITTER, ...(madeBy !== undefined && { madeBy }), source: { name: s.name, sha256: s.sha256 }, counts, units });
    summary.push(`ledger ${s.name}: ${units.length - counts.structure} units: ${counts.claimed} claimed, ${counts.skipped} skipped, ${counts.gap} gap, ${counts.unexamined} unexamined`);
  }
  return { ledgers, errors, warnings, summary };
}

// One file for each version of a source.
export const ledgerFile = (l) => `${l.source.name}.${l.source.sha256.slice(0, 8)}.ledger.json`;
