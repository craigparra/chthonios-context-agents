import fs from 'node:fs';
import path from 'node:path';
import jsonc from 'jsonc-parser';
import { parse as parseToml } from 'smol-toml';

const { modify, applyEdits, format, parse, parseTree, findNodeAtLocation, stripComments, createScanner } = jsonc;

function formatting(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const m = text.match(/^([ \t]+)\S/m);
  if (!m) return { insertSpaces: true, tabSize: 2, eol };
  if (m[1][0] === '\t') return { insertSpaces: false, tabSize: 1, eol };
  return { insertSpaces: true, tabSize: m[1].length, eol };
}

// Sets (or, with undefined, removes) one value in a JSON/JSONC file. Only our property's text
// changes: comments, trailing commas and the formatting of every neighbour are kept.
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
  let after = text;
  let [edit] = modify(text, jsonPath, value, {});
  if (edit && value === undefined) edit = keepComments(text, edit, jsonPath);
  if (edit) {
    after = applyEdits(text, [edit]);
    if (value !== undefined) {
      // Format only the inserted text, plus the character on either side for the line breaks.
      const start = Math.max(0, edit.offset - 1);
      const end = Math.min(after.length, edit.offset + edit.content.length + 1);
      after = applyEdits(after, format(after, { offset: start, length: end - start }, formatting(text)));
    }
  }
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

const open = (key) => `# >>> ${key} (managed by @chthonios/context-agents; edits are overwritten)`;
const close = (key) => `# <<< ${key}`;

// Text with our marked block taken out, with the blank line added before it: { text, found, block, unclosed }.
// A block we appended to a file without a final newline has no newline of its own; then the two newlines
// that were added before it go too, so the file is byte-identical to what it was.
// An opening marker without its closing marker is reported as `unclosed`, and nothing is removed.
export function removeTomlBlock(text, key) {
  const start = text.indexOf(open(key));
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

const tomlError = (text) => {
  try {
    parseToml(text);
    return null;
  } catch (err) {
    return err.message.split('\n')[0];
  }
};

// Writes (or, with undefined, removes) our marked block in a TOML file: the markers, then `body`, at the end
// of the file after one blank line. Everything else stays byte for byte. The result must parse as TOML,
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
    if (after === '') after = `${block}${eol}`;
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
