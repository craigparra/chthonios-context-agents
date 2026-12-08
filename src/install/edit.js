import fs from 'node:fs';
import path from 'node:path';
import jsonc from 'jsonc-parser';
import { parse as parseToml } from 'smol-toml';

const { modify, applyEdits, parse, parseTree, findNodeAtLocation, stripComments, createScanner } = jsonc;

// How the file is written: its line end, its indent unit, and (for one-line objects) whether it puts
// a space after colons and commas.
function style(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const m = text.match(/^([ \t]+)\S/m);
  const unit = !m ? '  ' : m[1][0] === '\t' ? '\t' : m[1];
  let colon = null;
  let comma = null;
  const scanner = createScanner(text, false);
  for (let t = scanner.scan(); t !== 17 && (colon === null || comma === null); t = scanner.scan()) { // 17: EOF
    const next = text[scanner.getTokenOffset() + 1];
    if (t === 6 && colon === null) colon = next === ' ' ? ': ' : ':'; // 6: colon
    if (t === 5 && comma === null && next !== '\n' && next !== '\r') comma = next === ' ' ? ', ' : ','; // 5: comma, not at a line end
  }
  colon ??= ': ';
  comma ??= colon === ':' ? ',' : ', ';
  return { eol, unit, colon, comma };
}

function compact(v, s) {
  if (Array.isArray(v)) return `[${v.map((x) => compact(x, s)).join(s.comma)}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}${s.colon}${compact(x, s)}`).join(s.comma)}}`;
  return JSON.stringify(v);
}

// JSON.stringify's layout, with the file's indent unit and line end, continuing at `indent`.
const pretty = (v, s, indent) => JSON.stringify(v, null, s.unit).split('\n').join(s.eol + indent);

const lineStart = (text, offset) => Math.max(text.lastIndexOf('\n', offset - 1), text.lastIndexOf('\r', offset - 1)) + 1;

// The whitespace that starts the line `offset` is on.
const lineIndent = (text, offset) => text.slice(lineStart(text, offset)).match(/^[ \t]*/)[0];

const oneLine = (text, node) => !/[\r\n]/.test(text.slice(node.offset, node.offset + node.length));

// The edit that sets jsonPath to value. Only text for our property is written: inserted after the last
// property of the deepest object that exists (or inside it, if empty), compact when that object is on one
// line, else indented like its neighbours; an existing value is replaced in place. Nothing else is touched.
function setEdit(text, jsonPath, value, fresh) {
  const s = style(text);
  const tree = parseTree(text, [], { allowTrailingComma: true });
  if (!tree || tree.type !== 'object') throw new Error('the top level is not an object');
  let obj = tree;
  let depth = 0;
  for (; depth < jsonPath.length; depth++) {
    const node = findNodeAtLocation(tree, jsonPath.slice(0, depth + 1));
    if (!node) break;
    if (depth === jsonPath.length - 1) {
      const parent = node.parent.parent;
      const content = !fresh && oneLine(text, parent) ? compact(value, s) : pretty(value, s, lineIndent(text, node.parent.offset));
      return { offset: node.offset, length: node.length, content };
    }
    if (node.type !== 'object') throw new Error(`${jsonPath.slice(0, depth + 1).join('.')} is not an object`);
    obj = node;
  }
  const [key, ...rest] = jsonPath.slice(depth);
  const val = rest.reduceRight((acc, k) => ({ [k]: acc }), value);
  const children = obj.children ?? [];
  const last = children.at(-1);
  // Compact into an object on one line, unless it is an empty {} in a file of several lines.
  if (!fresh && oneLine(text, obj) && (children.length || !/[\r\n]/.test(text.trim()))) {
    const prop = `${JSON.stringify(key)}${s.colon}${compact(val, s)}`;
    return last ? { offset: last.offset + last.length, length: 0, content: `${s.comma}${prop}` }
      : { offset: obj.offset + 1, length: 0, content: prop };
  }
  if (last) {
    const lead = lineIndent(text, last.offset);
    const indent = text.slice(lineStart(text, last.offset), last.offset).trim() === '' ? lead : lead + s.unit;
    return { offset: last.offset + last.length, length: 0, content: `,${s.eol}${indent}${JSON.stringify(key)}: ${pretty(val, s, indent)}` };
  }
  const outer = lineIndent(text, obj.offset);
  const indent = outer + s.unit;
  const at = obj.offset + 1;
  const close = /[\r\n]/.test(text[at]) ? '' : `${s.eol}${outer}`;
  return { offset: at, length: 0, content: `${s.eol}${indent}${JSON.stringify(key)}: ${pretty(val, s, indent)}${close}` };
}

// The edit that removes jsonPath. Removing the only property of a multi-line object takes the line
// break and indent an insertion into `{}` added, so `{}` comes back as `{}`; otherwise jsonc-parser's
// removal (the property and the comma before it), keeping comments that are not part of the property.
function removeEdit(text, jsonPath) {
  const tree = parseTree(text, [], { allowTrailingComma: true });
  const prop = tree && findNodeAtLocation(tree, jsonPath)?.parent;
  if (!prop) return null;
  const obj = prop.parent;
  if (obj.children.length === 1) {
    const s = style(text);
    const head = text.slice(obj.offset + 1, prop.offset);
    const tail = text.slice(prop.offset + prop.length, obj.offset + obj.length - 1);
    if (/^\r?\n[ \t]*$/.test(head) && tail === s.eol + lineIndent(text, obj.offset)) {
      return { offset: obj.offset + 1, length: obj.length - 2, content: '' };
    }
  }
  let [edit] = modify(text, jsonPath, undefined, {});
  if (edit) edit = keepComments(text, edit, jsonPath);
  return edit ?? null;
}

// Sets (or, with undefined, removes) one value in a JSON/JSONC file. Only our property's text
// changes: comments, trailing commas, line ends and the formatting of every neighbour are kept, and
// removing what an install added gives back the original bytes.
// A missing file starts from {}; removing from a missing file writes nothing ({ before: null, after: null }).
// createdObjects lists the parent objects (JSON paths) that setting the value created.
export function editJsonc(file, jsonPath, value) {
  let before = null;
  try {
    before = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (before === null && value === undefined) return { before, after: null, createdObjects: [] };
  const text = before ?? '{}';
  const errors = [];
  parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) throw new Error(`${file}: not valid JSON, left unchanged`);
  const createdObjects = [];
  if (value !== undefined) {
    const tree = parseTree(text, [], { allowTrailingComma: true });
    for (let i = 1; i < jsonPath.length; i++) {
      const prefix = jsonPath.slice(0, i);
      if (!tree || !findNodeAtLocation(tree, prefix)) createdObjects.push(prefix);
    }
  }
  let edit;
  try {
    edit = value === undefined ? removeEdit(text, jsonPath) : setEdit(text, jsonPath, value, before === null);
  } catch (err) {
    throw new Error(`${file}: ${err.message}, left unchanged`);
  }
  let after = edit ? applyEdits(text, [edit]) : text;
  if (value === undefined && edit) after = dropStrayComma(after);
  const problems = [];
  parse(after, problems, { allowTrailingComma: true, disallowComments: false });
  if (problems.length) throw new Error(`${file}: the edit would make it invalid JSON, left unchanged`);
  if (before === null) after += '\n';
  if (after !== before) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, after);
  }
  return { before, after, createdObjects };
}

// Removing the only property of an object that had a trailing comma leaves `{,}`: drop a comma
// that directly follows an opening brace or bracket (comments and whitespace between are kept).
function dropStrayComma(text) {
  const scanner = createScanner(text, false);
  let prev = null;
  for (let t = scanner.scan(); t !== 17; t = scanner.scan()) { // 17: EOF
    if (t === 5 && (prev === 1 || prev === 3)) { // 5: comma, 1: {, 3: [
      return text.slice(0, scanner.getTokenOffset()) + text.slice(scanner.getTokenOffset() + 1);
    }
    if (t !== 12 && t !== 13 && t !== 14 && t !== 15) prev = t; // skip trivia
  }
  return text;
}

const hasComments = (text) => stripComments(text) !== text;

// jsonc-parser's removal can take a comment next to the removed property with it (e.g. one before
// the only property). Keep any comment outside the property itself, and drop the comma that went with it.
function keepComments(text, edit, jsonPath) {
  const removed = text.slice(edit.offset, edit.offset + edit.length);
  if (!hasComments(removed)) return edit;
  const tree = parseTree(text, [], { allowTrailingComma: true });
  const prop = findNodeAtLocation(tree, jsonPath)?.parent;
  if (!prop) return edit;
  const start = prop.offset - edit.offset;
  const end = prop.offset + prop.length - edit.offset;
  let rest = removed.slice(0, start) + removed.slice(end);
  const scanner = createScanner(rest, false);
  for (let t = scanner.scan(); t !== 17; t = scanner.scan()) { // 17: EOF
    if (t === 5) { // 5: CommaToken
      rest = rest.slice(0, scanner.getTokenOffset()) + rest.slice(scanner.getTokenOffset() + 1);
      break;
    }
  }
  rest = rest.replace(/[ \t]+$/, '');
  if (/^[ \t]*\r?\n/.test(text.slice(edit.offset + edit.length))) rest = rest.replace(/\r?\n$/, '');
  return { ...edit, content: rest };
}

// What a removal may clean up, decided on the text before it: the shallowest created parent object
// (a strict prefix of jsonPath) that holds only our chain and no comments, and whether the file can
// go (we created it, it has no comments, and its top-level keys are only `keys` and that object).
export function jsoncCleanup(text, jsonPath, created = {}) {
  const tree = parseTree(text, [], { allowTrailingComma: true });
  const none = { removeObjects: [], deleteFile: false };
  if (!tree || tree.type !== 'object') return none;
  const isCreated = (o) => (created.objects ?? []).some((c) => c.length === o.length && c.every((k, i) => k === o[i]));
  const removable = (depth) => {
    const o = jsonPath.slice(0, depth);
    const node = findNodeAtLocation(tree, o);
    if (!node || node.type !== 'object' || node.children?.length !== 1) return false;
    if (node.children[0].children[0].value !== jsonPath[depth]) return false;
    if (hasComments(text.slice(node.offset, node.offset + node.length))) return false;
    return depth + 1 === jsonPath.length || (isCreated(jsonPath.slice(0, depth + 1)) && removable(depth + 1));
  };
  let removeAt = 0;
  for (let depth = 1; depth < jsonPath.length; depth++) {
    if (isCreated(jsonPath.slice(0, depth)) && removable(depth)) {
      removeAt = depth;
      break;
    }
  }
  const removeObjects = removeAt ? [jsonPath.slice(0, removeAt)] : [];
  const keys = created.keys ?? [];
  const deleteFile = !!created.file && !hasComments(text)
    && tree.children.every((p) => keys.includes(p.children[0].value) || (removeAt === 1 && p.children[0].value === jsonPath[0]));
  return { removeObjects, deleteFile };
}

const open = (key, owner = '@chthonios/contex-agents') => `# >>> ${key} (managed by ${owner}; edits are overwritten)`;
const close = (key) => `# <<< ${key}`;

// Text with our marked block taken out, with the blank line added before it: { text, found, block, unclosed }.
// A block we appended to a file without a final newline has no newline of its own; then the two newlines
// that were added before it go too, so the file is byte-identical to what it was.
// An opening marker without its closing marker is reported as `unclosed`, and nothing is removed.
export function removeTomlBlock(text, key) {
  let start = text.indexOf(open(key));
  if (start === -1) start = text.indexOf(open(key, '@chthonios/context-agents'));
  if (start === -1 || (start > 0 && text[start - 1] !== '\n')) return { text, found: false };
  const closer = close(key);
  const c = text.indexOf(closer, start);
  if (c === -1) return { text, found: false, unclosed: true };
  let end = c + closer.length;
  const atEof = end === text.length;
  if (text[end] === '\r' && text[end + 1] === '\n') end += 2;
  else if (text[end] === '\n') end += 1;
  let from = start;
  const blank = /(\r?\n)(\r?\n)$/.exec(text.slice(0, start));
  if (blank) from -= atEof ? blank[0].length : blank[2].length;
  return { text: text.slice(0, from) + text.slice(end), found: true, block: text.slice(start, end) };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A hand-written (unmarked) [mcp_servers.<key>] table, with its sub-tables ([mcp_servers.<key>.env] ...),
// replaced by `block`: the block takes the place of the table itself (else the first), the others go. A table runs
// from its header to the next header not its own, less the blank and comment lines just before that header (they
// belong to what follows). Returns null when there is no such table.
function replaceUnmarked(text, key, block) {
  const lines = text.split(/(?<=\n)/);
  const ours = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(${escapeRe(key)}|"${escapeRe(key)}"|'${escapeRe(key)}')\\s*(\\.[^\\]]*)?\\]\\s*(#.*)?\\r?\\n?$`);
  const header = /^\s*\[/;
  const ranges = [];
  for (let i = 0; i < lines.length; i++) {
    if (!ours.test(lines[i])) continue;
    let end = i + 1;
    while (end < lines.length && (!header.test(lines[end]) || ours.test(lines[end]))) end++; // our sub-tables right after belong to it
    if (end < lines.length) while (end > i + 1 && /^\s*(#.*)?\r?\n?$/.test(lines[end - 1])) end--;
    ranges.push([i, end]);
    i = end - 1;
  }
  if (!ranges.length) return null;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const blank = (i) => i >= 0 && i < lines.length && /^\s*\r?\n?$/.test(lines[i]);
  const main = Math.max(0, ranges.findIndex(([from]) => !/\.[^\]]*\.[^\]]*\]/.test(lines[from].replace(/"[^"]*"|'[^']*'/g, 'k'))));
  const out = [];
  let at = 0;
  ranges.forEach(([from, to], n) => {
    if (n !== main) { // a sub-table elsewhere: take a blank line with it, so no double blank is left
      if (blank(to) && (from === 0 || blank(from - 1))) to++;
      else if (to === lines.length && blank(from - 1)) from--;
    }
    out.push(...lines.slice(at, from));
    if (n === main) out.push(to < lines.length || lines[to - 1].endsWith('\n') ? `${block}${eol}` : block);
    at = to;
  });
  out.push(...lines.slice(at));
  return out.join('');
}

const tomlError = (text) => {
  try {
    parseToml(text);
    return null;
  } catch (err) {
    return err.message.split('\n')[0];
  }
};

// Writes (or, with undefined, removes) our marked block in a TOML file: the markers, then `body`, at the end
// of the file after one blank line, or in place of a hand-written [mcp_servers.<key>] table being adopted. Everything else stays byte for byte. The result must parse as TOML,
// else the file is left unchanged and this throws. A removal always takes our block out, even from a file
// that was not valid TOML to begin with; it fails only if the file parsed before and no longer does.
export function editTomlBlock(file, key, body) {
  let before = null;
  try {
    before = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (before === null && body === undefined) return { before, after: null, createdObjects: [] };
  const eol = before?.includes('\r\n') ? '\r\n' : '\n';
  const removed = removeTomlBlock(before ?? '', key);
  if (removed.unclosed) throw new Error(`${file}: has "${open(key)}" without "${close(key)}", left unchanged; fix or remove that line`);
  let after = removed.text;
  if (body !== undefined) {
    const block = `${open(key)}\n${body}\n${close(key)}`.replaceAll('\n', eol);
    const adopted = replaceUnmarked(after, key, block);
    if (adopted !== null) after = adopted;
    else if (after === '') after = `${block}${eol}`;
    else if (after.endsWith('\n')) after += `${eol}${block}${eol}`;
    else after += `${eol}${eol}${block}`;
  }
  const problem = tomlError(after);
  if (problem && (body !== undefined || before === null || tomlError(before) === null)) {
    throw new Error(`${file}: the edit would make it invalid TOML, left unchanged (${problem})`);
  }
  if (after !== before) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, after);
  }
  return { before, after, createdObjects: [] };
}
