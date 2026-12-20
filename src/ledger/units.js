import { createHash } from 'node:crypto';

// Splits a source into units: the parts an ingest must account for. The same bytes always give the same units, so the
// rules are written out here. Intl.Segmenter isn't used, because its rules change between Node versions.
// When unsure, split: an extra unit costs one check, and a missing one hides a loss.

export const SPLITTER = 'units/1';
const JOINING = /^\s*(?:and|or|and\/or|but|nor|then)\s*[,.:]?\s*$/i;

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const WORDY = /[\p{L}\p{N}]/u;
const MARKER = /^([ \t]*)((?:[-*+]|\d{1,3}[.)]|[a-z][.)]|\([a-z0-9]{1,4}\))[ \t]+)(?=\S)/;
const RULE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const EMBED = /!\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])|<(iframe|object|video|audio|svg|ac:[\w-]+)\b[^>]*>[\s\S]*?<\/\1>|<(?:img|embed|iframe|ac:[\w-]+)\b[^>]*>/gi;

// Abbreviations that never end a sentence, and those that don't before a number.
const NEVER = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'rev', 'hon', 'gen', 'col', 'capt', 'lt', 'sgt', 'vs', 'e.g', 'i.e', 'cf', 'viz', 'incl']);
const BEFORE_NUMBER = new Set(['no', 'nos', 'p', 'pp', 's', 'ss', 'para', 'paras', 'cl', 'sch', 'art', 'sec', 'fig', 'eq', 'vol', 'ch', 'approx', 'ca', 'c', 'ver', 'v']);
const STARTERS = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'these', 'those', 'in', 'on', 'at', 'if', 'all', 'each', 'any', 'no', 'we', 'they', 'he', 'she', 'when', 'where', 'for', 'see']);

// True for each character inside matched brackets, a quotation, inline code or a URL. An unmatched mark protects nothing.
function protect(s) {
  const on = new Uint8Array(s.length);
  const fill = (from, to) => on.fill(1, from, to);
  for (const re of [/`[^`]+`/g, /\bhttps?:\/\/\S*[^\s.,;:!?)\]]/g, /“[^”]*”/g, /(?<![\p{L}\p{N}])‘[^’]*’(?![\p{L}\p{N}])/gu, /(?<![^\s([])"[^"]+"(?=[\s).,;:!?\]]|$)/g]) {
    for (const m of s.matchAll(re)) fill(m.index, m.index + m[0].length);
  }
  const open = [];
  const pair = { ')': '(', ']': '[', '}': '{' };
  for (let i = 0; i < s.length; i++) {
    if ('([{'.includes(s[i])) open.push(i);
    else if (pair[s[i]]) {
      const at = open.findLastIndex((j) => s[j] === pair[s[i]]);
      if (at >= 0) { fill(open[at], i + 1); open.length = at; }
    }
  }
  return on;
}

function endsSentence(before, after) {
  const word = /([\p{L}\p{N}.]+)$/u.exec(before)?.[1] ?? '';
  const next = /^[^\p{L}\p{N}]*([\p{L}\p{N}]+)/u.exec(after)?.[1] ?? '';
  const w = word.toLowerCase().replace(/^\.+/, '');
  if (NEVER.has(w)) return false;
  if (BEFORE_NUMBER.has(w) && /^\p{N}/u.test(next)) return false;
  if (/^\p{Lu}$/u.test(word) && !STARTERS.has(next.toLowerCase())) return false; // an initial
  return true;
}

// [start, end] of each sentence of s.
function sentences(s, on) {
  const cuts = [];
  for (const m of s.matchAll(/([.!?]+)["”’')\]*_]*(\s+)(?=["“‘'([*_`]*[\p{Lu}\p{Lo}\p{N}])|[。！？]+|<[bB][rR]\s*\/?>/gu)) {
    const end = m.index + m[0].length;
    if (m[2] === undefined) { if (!on[m.index]) cuts.push([m.index + (m[0][0] === '<' ? 0 : m[0].length), end]); continue; }
    const space = end - m[2].length;
    if (on[space]) continue;
    if (m[1] === '.' && !endsSentence(s.slice(0, m.index), s.slice(end))) continue;
    cuts.push([space, end]);
  }
  const out = [];
  let from = 0;
  for (const [a, b] of cuts) { out.push([from, a]); from = b; }
  out.push([from, s.length]);
  return out;
}

export function splitUnits(text) {
  const raw = text;
  const hidden = new Uint8Array(raw.length); // markup: never part of a unit's text
  const hide = (from, to) => hidden.fill(1, from, to);
  const visible = (from, to) => { let s = ''; for (let i = from; i < to; i++) s += hidden[i] ? ' ' : raw[i]; return s; };
  if (raw[0] === '\uFEFF') hide(0, 1);

  const lines = [];
  for (let at = 0; at < raw.length;) {
    let end = at;
    while (end < raw.length && raw[end] !== '\n' && raw[end] !== '\r') end++;
    lines.push({ start: at, end });
    at = end + (raw[end] === '\r' && raw[end + 1] === '\n' ? 2 : 1);
  }
  const line = (i) => visible(lines[i].start, lines[i].end);

  // Fenced code with a closing fence, and front matter
  const role = new Array(lines.length).fill(null);
  const codes = [];
  let i = 0;
  if (lines.length && line(0).trim() === '---') {
    let j = 1;
    while (j < lines.length && line(j).trim() && !/^(---|\.\.\.)\s*$/.test(line(j))) j++;
    if (j > 1 && j < lines.length && line(j).trim()) {
      role.fill('meta', 0, j + 1);
      i = j + 1;
    }
  }
  for (; i < lines.length; i++) {
    const f = FENCE.exec(line(i));
    if (!f) continue;
    let j = i + 1;
    while (j < lines.length && !(line(j).trim().startsWith(f[1]) && /^(`+|~+)$/.test(line(j).trim()))) j++;
    if (j === lines.length) { hide(lines[i].start, lines[i].end); continue; }
    role.fill('code', i, j + 1);
    hide(lines[i].start, lines[i].end);
    hide(lines[j].start, lines[j].end);
    if (j > i + 1) codes.push([lines[i + 1].start, lines[j - 1].end]);
    i = j;
  }
  const inCode = (at) => { // by line
    let lo = 0; let hi = lines.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lines[mid].start <= at) lo = mid; else hi = mid - 1; }
    return role[lo] === 'code';
  };
  for (const m of raw.matchAll(/<!--[\s\S]*?-->/g)) if (!inCode(m.index)) hide(m.index, m.index + m[0].length);

  const units = []; // {kind, start, end, parent: unit | null}
  for (const m of raw.matchAll(EMBED)) {
    if (inCode(m.index) || hidden[m.index]) continue;
    units.push({ kind: 'unreadable', start: m.index, end: m.index + m[0].length, parent: null, text: collapse(m[0]) });
    hide(m.index, m.index + m[0].length);
  }

  const add = (kind, start, end, parent = null) => {
    let a = start; let b = end;
    const blank = (k) => hidden[k] || /\s/.test(raw[k]);
    while (a < b && blank(a)) a++;
    while (b > a && blank(b - 1)) b--;
    const t = collapse(visible(a, b));
    if (!WORDY.test(t)) return null;
    const u = { kind, start: a, end: b, parent, text: t };
    units.push(u);
    return u;
  };
  for (const [a, b] of codes) add('code', a, b);

  // A paragraph or list item: its sentences, then their semicolon-separated parts. Returns its last unit.
  const addText = (kind, start, end, parent) => {
    const s = visible(start, end);
    const on = protect(s);
    let last = null;
    for (const [a, b] of sentences(s, on)) {
      const semis = [];
      for (let k = a; k < b; k++) if (s[k] === ';' && !on[k] && !/&#?\w{1,8}$/.test(s.slice(Math.max(a, k - 10), k))) semis.push(k);
      const parts = semis.length ? [a, ...semis.map((k) => k + 1)].map((from, n) => [from, semis[n] ?? b]).filter(([x, y]) => WORDY.test(s.slice(x, y))) : [[a, b]];
      // "keep records; and" is one part. The joining word stays with it, since "or" changes what a list requires.
      for (let n = parts.length - 1; n > 0; n--) {
        if (JOINING.test(s.slice(...parts[n]))) parts[n - 1][1] = parts.splice(n, 1)[0][1];
      }
      if (parts.length < 2) {
        const [x, y] = parts[0] ?? [a, b];
        last = add(kind, start + x, start + y, parent) ?? last;
        continue;
      }
      let [from, to] = parts[0];
      let above = parent;
      let colon = -1;
      for (let k = from; k < to; k++) if (s[k] === ':' && !on[k] && /\s/.test(s[k + 1] ?? '')) colon = k;
      if (colon >= 0) {
        above = add('lead-in', start + from, start + colon + 1, parent) ?? parent;
        from = colon + 1;
      }
      for (const [x, y] of [[from, to], ...parts.slice(1)]) last = add('clause', start + x, start + y, above) ?? last;
    }
    return last;
  };

  // Blocks, line by line
  let block = null; // the open paragraph or item: {kind, from, to (line indexes), start, parent}
  let before = null; // the last unit of the paragraph just above, if only blank lines follow it
  let lists = []; // open lists, outermost first: {indent, lead, last}
  let quote = 0;
  const close = () => {
    if (!block) return;
    const last = addText(block.kind, block.start, lines[block.to].end, block.parent);
    if (block.list) block.list.last = last ?? block.list.last;
    else before = last;
    block = null;
  };
  const width = (s) => [...s].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0);

  for (i = 0; i < lines.length; i++) {
    const { start, end } = lines[i];
    if (role[i]) {
      close(); lists = []; before = null;
      if (role[i] === 'meta') add('row', start, end);
      continue;
    }
    const q = /^(?:\s{0,3}>\s?)+/.exec(line(i))?.[0] ?? '';
    const depth = (q.match(/>/g) ?? []).length;
    hide(start, start + q.length);
    if (depth !== quote && line(i).trim() && (depth > quote || !block)) { close(); lists = []; before = null; }
    quote = depth;
    const s = line(i);
    if (!s.trim()) { close(); continue; }

    const under = /^\s*(=+|-{2,})\s*$/.test(s);
    if (under && block && !block.list && block.from === block.to && !/[.!?:;]\W*$/.test(line(block.from))) {
      add('heading', block.start, lines[block.to].end);
      block = null; before = null;
      continue;
    }
    if (under || RULE.test(s)) { close(); lists = []; before = null; continue; }

    const h = /^\s{0,3}#{1,6}\s+/.exec(s);
    if (h) {
      close(); lists = []; before = null;
      hide(start, start + h[0].length);
      if (/[.!?]["”’')\]*_#\s]*$/.test(s)) addText('sentence', start, end, null);
      else add('heading', start, end);
      continue;
    }

    if (s.includes('|') && i + 1 < lines.length && !role[i + 1]) {
      const nextLine = line(i + 1).replace(/^(?:\s{0,3}>\s?)+/, '');
      if (nextLine.includes('|') && SEPARATOR.test(nextLine)) {
        close(); lists = []; before = null;
        const header = add('header', start, end);
        for (i += 2; i < lines.length && !role[i] && line(i).includes('|'); i++) {
          hide(lines[i].start, lines[i].start + (/^(?:\s{0,3}>\s?)+/.exec(line(i))?.[0].length ?? 0));
          add('row', lines[i].start, lines[i].end, header);
        }
        i--;
        continue;
      }
    }

    const m = MARKER.exec(s);
    if (m) {
      close();
      const indent = width(m[1]);
      while (lists.length && lists.at(-1).indent > indent) lists.pop();
      let list = lists.at(-1);
      if (!list || list.indent < indent) {
        let lead = null;
        if (list) lead = list.last;
        else if (before && !/[.!?]["”’')\]*_]*$/.test(before.text)) lead = before;
        if (lead) lead.kind = 'lead-in';
        list = { indent, lead, last: null };
        lists.push(list);
      }
      before = null;
      hide(start, start + m[0].length);
      block = { kind: 'item', from: i, to: i, start: start + m[0].length, parent: list.lead, list };
    } else if (block) {
      block.to = i;
    } else {
      const indent = width(/^\s*/.exec(s)[0]);
      while (lists.length && lists.at(-1).indent >= indent) lists.pop();
      const list = lists.at(-1);
      before = null;
      block = { kind: list ? 'item' : 'sentence', from: i, to: i, start, parent: list?.lead ?? null, list };
    }
    if (/(?: {2}|\\)$/.test(raw.slice(start, end))) close(); // a hard line break
  }
  close();

  // Nothing may be lost here, or the ledger would hide what it exists to show.
  const seen = new Uint8Array(raw.length);
  for (const u of units) seen.fill(1, u.start, u.end);
  for (let n = 0; n < lines.length; n++) {
    for (let k = lines[n].start; k < lines[n].end; k++) {
      if (!seen[k] && !hidden[k] && WORDY.test(raw[k]) && !/<br\s*\/?>/i.test(raw.slice(Math.max(0, k - 4), k + 6))) {
        throw new Error(`line ${n + 1}: text the splitter doesn't recognise: ${collapse(line(n)).slice(0, 60)}`);
      }
    }
  }

  units.sort((a, b) => a.start - b.start || b.end - a.end);
  const point = new Uint32Array(raw.length + 1); // UTF-16 offset to code points
  for (let k = 0, n = 0; k < raw.length; k++) {
    point[k] = n;
    const c = raw.charCodeAt(k);
    if (!(c >= 0xd800 && c < 0xdc00 && raw.charCodeAt(k + 1) >= 0xdc00 && raw.charCodeAt(k + 1) < 0xe000)) n++;
    point[k + 1] = n;
  }
  let at = 0;
  const lineOf = (k) => { while (at + 1 < lines.length && lines[at + 1].start <= k) at++; while (lines[at].start > k) at--; return at + 1; };
  units.forEach((u, n) => { u.id = `u${n + 1}-${createHash('sha256').update(u.text).digest('hex').slice(0, 4)}`; });
  return units.map((u) => ({
    id: u.id, kind: u.kind, range: [point[u.start], point[u.end]], lines: [lineOf(u.start), lineOf(u.end - 1)], parent: u.parent?.id ?? null, text: u.text,
  }));
}
