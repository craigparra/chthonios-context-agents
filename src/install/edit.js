import fs from 'node:fs';
import path from 'node:path';
import jsonc from 'jsonc-parser';

const { modify, applyEdits, format, parse } = jsonc;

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
export function editJsonc(file, jsonPath, value) {
  let before = null;
  try {
    before = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (before === null && value === undefined) return { before, after: null };
  const text = before ?? '{}';
  const errors = [];
  parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) throw new Error(`${file}: not valid JSON, left unchanged`);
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
  return { before, after };
}
