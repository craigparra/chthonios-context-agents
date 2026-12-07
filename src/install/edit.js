import fs from 'node:fs';
import path from 'node:path';
import jsonc from 'jsonc-parser';

const { modify, applyEdits, format, parse, parseTree, findNodeAtLocation, stripComments } = jsonc;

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
  const [edit] = modify(text, jsonPath, value, {});
  if (edit) {
    after = applyEdits(text, [edit]);
    if (value !== undefined) {
      // Format only the inserted text, plus the character on either side for the line breaks.
      const start = Math.max(0, edit.offset - 1);
      const end = Math.min(after.length, edit.offset + edit.content.length + 1);
      after = applyEdits(after, format(after, { offset: start, length: end - start }, formatting(text)));
    }
  }
  if (before === null) after += '\n';
  if (after !== before) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, after);
  }
  return { before, after, createdObjects };
}

// Removes the object at jsonPath if it is there and empty. Returns whether it did.
export function removeEmptyObject(file, jsonPath) {
  if (!fs.existsSync(file)) return false;
  const tree = parseTree(fs.readFileSync(file, 'utf8'), [], { allowTrailingComma: true });
  const node = tree && findNodeAtLocation(tree, jsonPath);
  if (!node || node.type !== 'object' || node.children?.length) return false;
  editJsonc(file, jsonPath, undefined);
  return true;
}

// True when the text is an object holding only the given top-level keys, with no comments.
export function onlyKeys(text, keys) {
  const errors = [];
  const value = parse(text, errors, { allowTrailingComma: true });
  if (errors.length || stripComments(text) !== text) return false;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).every((k) => keys.includes(k));
}
