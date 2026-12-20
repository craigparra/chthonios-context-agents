import fs from 'node:fs';
import { parseArgs } from 'node:util';
import YAML from 'yaml';

// Decides whether a web query may leave a guarded corpus. It finds copied words and listed names, not a paraphrase.

export const QUERY_USAGE = 'usage: chth-ctx query-check --source FILE... --entities FILE... [--allow NAME]... --log FILE QUERY\n';
const RUN = 4; // this many consecutive words of a source are a quotation
// Scripts written without spaces are compared by character.
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}\p{M}])+/gu;
const FILLER = new Set(['the', 'a', 'an', 'he', 'him', 'his', 'she', 'her', 'hers', 'they', 'them', 'their', 'it', 'its', 'we', 'us', 'our', 'i', 'you', 'who', 'this', 'that', 'these', 'those']);
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'professor', 'sir', 'dame', 'lord', 'lady', 'jr', 'sr']);
const UNIT = 'k|m|bn|million|billion|thousand|percent|dollars?|pounds?|euros?|usd|gbp|eur|aud|nzd|cad|chf|jpy|inr|cny|sgd|hkd|zar';
const AMOUNT = new RegExp(`[\\p{Sc}]\\s*\\d|\\d\\s*(?:[\\p{Sc}%]|(?:${UNIT})(?![\\p{L}\\p{N}]))|(?<![\\p{L}\\p{N}])(?:usd|gbp|eur|aud|nzd|cad|chf|jpy|inr|cny|sgd|hkd|zar)\\s*\\d|\\d{1,3}(?:,\\d{3})+`, 'iu');
const EMAIL = /[^\s@]+@[^\s@]+/u;
const PHONE = /\+?\d(?:[\s().-]*\d){7,}/u;

const words = (s) => String(s).normalize('NFKC').toLowerCase().match(WORD) ?? [];
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function at(needle, hay) {
  const found = [];
  for (let i = 0; needle.length && i + needle.length <= hay.length; i++) if (needle.every((w, n) => w === hay[i + n])) found.push(i);
  return found;
}

const isPerson = (e) => [e.kind?.kind, ...list(e.candidateTypes).map((t) => t?.name ?? t)]
  .some((t) => typeof t === 'string' && /(^|:)(Person|Individual)$/.test(t));

/** The reasons a query may not be sent. None means that it may. */
export function refusals(query, { sources, entities, allow = [] }) {
  const text = String(query).normalize('NFKC');
  const asked = words(text);
  const cleared = new Set();
  for (const name of allow) {
    const n = words(name);
    for (const i of at(n, asked)) n.forEach((_, k) => cleared.add(i + k));
  }
  const reasons = new Set();
  if (!asked.length) reasons.add('it has no words');
  if (EMAIL.test(text)) reasons.add('it holds an email address');
  if (AMOUNT.test(text)) reasons.add('it holds an amount');
  if (PHONE.test(text)) reasons.add('it holds a long number, such as a telephone or account number');
  const open = asked.map((w, i) => (cleared.has(i) ? null : w)); // a cleared name matches nothing
  for (const source of sources) {
    const runs = new Set();
    const s = words(source);
    for (let i = 0; i + RUN <= s.length; i++) runs.add(s.slice(i, i + RUN).join(' '));
    for (let i = 0; i + RUN <= open.length; i++) {
      const run = open.slice(i, i + RUN);
      if (!run.includes(null) && runs.has(run.join(' '))) reasons.add(`it copies the source: "${run.join(' ')}"`);
    }
  }
  for (const e of entities) {
    for (const name of [e.name, e.label?.value ?? e.label, ...list(e.mentions).map((m) => m?.text ?? m)]) {
      if (typeof name !== 'string') continue;
      let n = words(name);
      while (n.length && FILLER.has(n[0])) n = n.slice(1);
      const parts = isPerson(e) ? n.filter((w) => !TITLES.has(w) && !FILLER.has(w) && w.length > 1).map((w) => [w]) : [];
      for (const p of [n, ...parts]) if (at(p, open).length) reasons.add(`it names ${e.name ?? name}: "${p.join(' ')}"`);
    }
  }
  return [...reasons];
}

function readEntities(file) {
  const found = [];
  for (const d of YAML.parseAllDocuments(fs.readFileSync(file, 'utf8'))) {
    if (d.errors.length) throw new Error(`${file}: ${d.errors[0].message}`);
    const v = d.toJS();
    if (v === null) continue;
    const entries = Array.isArray(v) ? v : v.entities;
    if (!Array.isArray(entries) || entries.some((e) => typeof e?.name !== 'string')) throw new Error(`${file}: not a list of entities with names`);
    found.push(...entries);
  }
  if (!found.length) throw new Error(`${file}: no entities, so private names can't be checked`);
  return found;
}

/** 0 when the query may be sent, 1 when it may not, 2 when it couldn't be checked or logged. */
export async function runQueryCheck(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      source: { type: 'string', multiple: true }, entities: { type: 'string', multiple: true }, allow: { type: 'string', multiple: true, default: [] },
      log: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } }));
  } catch (e) {
    io.err(`query-check: ${e.message}\n${QUERY_USAGE}`);
    return 2;
  }
  if (values.help) { io.out(QUERY_USAGE); return 0; }
  if (!values.source || !values.entities || !values.log || positionals.length !== 1) { io.err(QUERY_USAGE); return 2; }
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    const sources = values.source.map((f) => utf8.decode(fs.readFileSync(f)));
    const reasons = refusals(positionals[0], { sources, entities: values.entities.flatMap(readEntities), allow: values.allow });
    const entry = { time: new Date().toISOString(), query: positionals[0], send: !reasons.length, reasons, allow: values.allow };
    fs.appendFileSync(values.log, `${JSON.stringify(entry)}\n`);
    if (!reasons.length) { io.out('ok to send\n'); return 0; }
    io.err(`don't send: ${reasons.join('; ')}\n`);
    return 1;
  } catch (e) {
    io.err(`query-check: ${e.message}. Don't send the query\n`);
    return 2;
  }
}
