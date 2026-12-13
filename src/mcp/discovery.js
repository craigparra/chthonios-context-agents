import YAML from 'yaml';
import { VERSION } from '../version.js';

// The two documents that make corpora discoverable: <ns>/index.md and context/DISCOVER.md. Pure text in and
// out. Only the marked blocks and the front matter are written; everything else in a document is someone's own.

const open = (id) => `<!-- chth-ctx:${id} -->`;
const close = (id) => `<!-- /chth-ctx:${id} -->`;

function blockRange(text, id) {
  const a = text.indexOf(open(id));
  const b = a < 0 ? -1 : text.indexOf(close(id), a);
  return b < 0 ? null : [a + open(id).length, b];
}

export function getBlock(text, id) {
  const r = blockRange(text, id);
  return r ? text.slice(...r).trim() : null;
}

export function setBlock(text, id, heading, body) {
  const r = blockRange(text, id);
  if (r) return `${text.slice(0, r[0])}\n${body}\n${text.slice(r[1])}`;
  const head = heading ? `# ${heading}\n\n` : '';
  return `${text.replace(/\n*$/, '\n\n')}${head}${open(id)}\n${body}\n${close(id)}\n`;
}

const FRONT = /^---\n([\s\S]*?)\n---\n/;

export function setFrontMatter(text, values, at) {
  const m = FRONT.exec(text);
  const doc = m ? YAML.parseDocument(m[1]) : new YAML.Document({
    okf_version: '0.3', type: 'Index', title: '', description: '', tags: [], status: 'draft',
    generated: { by: `chthonios-context-agents/${VERSION}` },
  });
  for (const [k, v] of Object.entries(values)) if (v !== undefined) doc.set(k, v);
  doc.setIn(['generated', 'at'], at);
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${m ? text.slice(m[0].length) : `\n${text}`}`;
}

export function frontMatter(text) {
  const m = FRONT.exec(text);
  return (m && YAML.parse(m[1])) ?? {};
}

const cell = (v) => String(v ?? '').replace(/\s*\n\s*/g, ' ').replace(/[\\|]/g, '\\$&').trim();
const uncell = (v) => v.trim().replace(/\\([\\|])/g, '$1');
const lc = (s) => String(s ?? '').toLowerCase();

const TABLE_HEAD = ['| Namespace | Title | Covers | Parent |', '|---|---|---|---|'];
const ROW = /^\|\s*\[`([^`]+)`\]\([^)]*\)\s*\|((?:\\.|[^|\\])*)\|((?:\\.|[^|\\])*)\|((?:\\.|[^|\\])*)\|\s*$/;

const rowText = (r) => `| [\`${r.namespace}\`](../${r.namespace}/index.md) | ${cell(r.title)} | ${cell(r.covers)} | ${r.parent ? `\`${r.parent}\`` : ''} |`;

function parseRow(line) {
  const m = ROW.exec(line);
  if (!m) return null;
  const parent = uncell(m[4]).replace(/`/g, '');
  return { namespace: m[1], title: uncell(m[2]), covers: uncell(m[3]), ...(parent ? { parent } : {}) };
}

export function parseRows(text) {
  return (getBlock(text ?? '', 'corpora') ?? '').split('\n').map(parseRow).filter(Boolean);
}

const DISCOVER = `# Vocabularies

The vocabularies loaded on this server, and how to model knowledge with them, are described in [the context reference](index.md).
`;

// Adds or replaces one corpus's row. Rows are sorted by name, so a subtopic follows its topic. Lines in the
// block that aren't rows are kept, after the table.
export function upsertRow(text, row, at) {
  const base = text ?? setFrontMatter(DISCOVER, {
    title: 'What this server knows',
    description: 'Where to start on this chthonios server: the loaded vocabularies, and every ingested corpus with what it covers and where it sits.',
    tags: ['chthonios', 'context', 'discovery', 'corpus', 'index'],
  }, at);
  const lines = (getBlock(base, 'corpora') ?? '').split('\n').filter((l) => l.trim() && !TABLE_HEAD.includes(l));
  const rows = lines.map((line) => ({ line, key: lc(parseRow(line)?.namespace) }));
  const kept = rows.filter((r) => r.key && r.key !== lc(row.namespace));
  kept.push({ line: rowText(row), key: lc(row.namespace) });
  kept.sort((a, b) => (a.key < b.key ? -1 : 1));
  const notes = rows.filter((r) => !r.key).map((r) => r.line);
  const body = [...TABLE_HEAD, ...kept.map((r) => r.line), ...(notes.length ? ['', ...notes] : [])].join('\n');
  return setFrontMatter(setBlock(base, 'corpora', 'Corpora', body), {}, at);
}

const list = (items) => (items.length ? items.join('\n') : 'None.');

function graphsTable(ns, graphs) {
  if (!graphs.length) return 'None.';
  const api = '../../namespaces';
  return ['| Graph | Title | Source | Statements |', '|---|---|---|---|', ...graphs.map((g) => {
    const w = encodeURIComponent(`context = prov.chthonios.org/v1/${ns}/Entity/${g.name}`);
    return `| [\`${g.name}\`](${api}/${ns}/Entity/${encodeURIComponent(g.name)}?apiVersion=prov.chthonios.org/v1) | ${cell(g.title)} | ${cell(g.sources.join('; '))} `
      + `| [${g.statements.toLocaleString('en-US')}](${api}/${ns}/Statement?apiVersion=context.chthonios.org/v1&w=${w}&offset=0&limit=25) |`;
  })].join('\n');
}

export const childList = (children) => list(children.map((c) => `- [${c.title || c.namespace}](../${c.namespace}/index.md)`));

// facts: {namespace, place, graphs: [{name, title, sources, statements}], documents: [name],
//   children: [{namespace, title}], sources: [{id, resource, title}]}
export function renderIndex({ existing, prose, facts, at }) {
  const { title, covers, summary, questions, tags } = prose;
  let text = existing ?? `${open('place')}\n${close('place')}\n`;
  if (blockRange(text, 'place')) text = setBlock(text, 'place', null, facts.place);
  if (summary !== undefined) text = setBlock(text, 'summary', existing ? 'Summary' : null, summary.trim());
  if (questions !== undefined) text = setBlock(text, 'questions', 'What it can answer', list(questions.map((q) => `- ${q}`)));
  text = setBlock(text, 'graphs', 'Graphs', graphsTable(facts.namespace, facts.graphs));
  text = setBlock(text, 'documents', 'Documents', list(facts.documents.map((d) => `- [${d}](${encodeURIComponent(d)})`)));
  text = setBlock(text, 'sub-namespaces', 'Sub-namespaces', childList(facts.children));
  return setFrontMatter(text, {
    title, description: covers, tags, ...(facts.sources.length ? { sources: facts.sources } : {}),
  }, at);
}
