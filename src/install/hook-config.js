import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import jsonc from 'jsonc-parser';
import { EVENTS } from '../kit/version.js';
import { HARNESSES, scopeRoot, toRoot } from './paths.js';

const source = name => fs.readFileSync(new URL('../hooks/' + name, import.meta.url), 'utf8');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const script = 'hooks/chth-ctx.cjs';

function commandFor(harness, scope, file, args) {
  const run = target => `node ${target} ${args.join(' ')} 2>/dev/null || echo '{}'`;
  if (scope === 'global') return run(quote(file));
  // Don't accidentally try /.codex or /.claude without a project root.
  const root = harness === 'claude' ? 'root="$CLAUDE_PROJECT_DIR"' : 'root="$(git rev-parse --show-toplevel 2>/dev/null)"';
  return `${root}; [ -n "$root" ] && ${run('"$root/' + file + '"')}`;
}

// Paths use the same convention as manifest entries. Only global commands may
// contain absolute paths. OpenCode resolves its own sibling from import.meta.url.
export function hookAssets(harness, scope, env, { version, profile }) {
  if (!HARNESSES.includes(harness) || typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)
      || (profile !== undefined && (typeof profile !== 'string' || !/^[a-zA-Z0-9_.][a-zA-Z0-9_.-]*$/.test(profile)))) {
    throw new Error('Invalid hook configuration');
  }
  const root = scopeRoot(scope, env);
  const dir = scope === 'project' || harness === 'claude' ? path.join(root, '.' + harness)
    : harness === 'codex' ? env.codexHome : path.join(env.xdgConfig, 'opencode');
  const file = name => toRoot(root, path.join(dir, name));
  const dispatcher = { file: file(script), content: source('dispatcher.cjs') };
  const args = ['--harness', harness, '--scope', scope, '--version', version];
  if (profile) args.push('--profile', profile);
  if (harness === 'opencode') {
    const id = 'chthonios.context.kit' + (scope === 'global' ? '.global' : '');
    const content = source('opencode.js').replace("'{{ID}}'", JSON.stringify(id)).replace("'{{ARGS}}'", JSON.stringify(args));
    return [dispatcher, { file: file('plugins/chth-ctx.js'), content }];
  }
  const command = commandFor(harness, scope, scope === 'project' ? dispatcher.file : path.join(dir, script), args);
  const groups = Object.fromEntries(EVENTS.map(event => [event, { hooks: [{ type: 'command', command, timeout: 10 }] }]));
  return [dispatcher, { file: file(harness === 'claude' ? 'settings.json' : 'hooks.json'), groups }];
}

const parse = text => {
  const errors = [];
  const root = jsonc.parseTree(text, errors, { allowTrailingComma: true });
  if (errors.length || root?.type !== 'object') throw new Error('Invalid hook settings, expected a JSON object');
  return root;
};

function uniqueKeys(node) {
  if (node.type === 'object') {
    const keys = node.children.map(p => p.children[0].value);
    if (new Set(keys).size !== keys.length) throw new Error('Duplicate key in hook settings');
  }
  node.children?.forEach(uniqueKeys);
}

const end = node => node.offset + node.length;
const commented = text => jsonc.stripComments(text) !== text;
const splice = (text, from, to, replacement = '') => text.slice(0, from) + replacement + text.slice(to);

// Append directly after the last child, before any existing trailing comma
// or comments. Never serialize the neighbouring properties or array members.
function append(text, parent, content) {
  const last = parent.children.at(-1);
  const at = last ? end(last) : parent.offset + 1;
  let prefix = last ? ',' : '';
  if (/[\r\n]/.test(text.slice(parent.offset, end(parent)))) {
    const sample = last || parent;
    const indent = text.slice(text.lastIndexOf('\n', sample.offset) + 1, sample.offset).match(/^[ \t]*/)[0];
    prefix += (text.includes('\r\n') ? '\r\n' : '\n') + indent + (last ? '' : '  ');
  }
  return splice(text, at, at, prefix + content);
}

// Keep comments on either side of the child, even when another plugin has
// since inserted a sibling. Remove only our separator and the child itself.
function remove(text, node) {
  const siblings = node.parent.children;
  const index = siblings.indexOf(node);
  const start = index ? end(siblings[index - 1]) : node.parent.offset + 1;
  const before = text.slice(start, node.offset);
  const after = text.slice(end(node), siblings[index + 1]?.offset ?? end(node.parent) - 1);
  const withoutComma = gap => {
    const comma = jsonc.stripComments(gap, ' ').indexOf(',');
    return comma < 0 ? gap : splice(gap, comma, comma + 1);
  };
  const lead = commented(before) ? withoutComma(before) : '';
  return splice(text, start, end(node) + after.length, lead + (index ? after : withoutComma(after)));
}

function ownedGroup(text, array, previous) {
  if (array.type !== 'array') throw new Error('Expected an array of hook groups');
  let owned;
  for (const node of array.children) {
    const raw = text.slice(node.offset, end(node));
    const group = jsonc.parse(raw, [], { allowTrailingComma: true });
    const ours = isDeepStrictEqual(group, previous);
    if (!ours && !Array.isArray(group?.hooks)) continue;
    if (!ours && !group.hooks.some(h => typeof h?.command === 'string' && h.command.includes(script))) continue;
    if (!ours || owned || commented(raw)) throw new Error('Edited or ambiguous chth-ctx hook group');
    owned = node;
  }
  return owned;
}

// A pure preview for install, update and removal. previous is a manifest entry
// and desired is the shared asset, each nullable. Null output means delete.
export function editHookGroups(text, previous, desired) {
  const groups = desired?.groups ?? {};
  const created = { file: previous?.created?.file ?? false, objects: [...(previous?.created?.objects ?? [])] };
  const owns = keys => created.objects.some(path => isDeepStrictEqual(path, keys));
  const claim = keys => { if (!owns(keys)) created.objects.push(keys); };
  if (text === null) {
    if (!desired) return { text, groups, created };
    const hooks = Object.fromEntries(Object.entries(groups).map(([event, group]) => [event, [group]]));
    created.file = true;
    created.objects = [['hooks'], ...Object.keys(groups).map(event => ['hooks', event])];
    return { text: JSON.stringify({ hooks }, null, 2) + '\n', groups, created };
  }

  uniqueKeys(parse(text));
  const at = keys => jsonc.findNodeAtLocation(parse(text), keys);
  if (!at(['hooks']) && desired) {
    text = append(text, parse(text), '"hooks":{}');
    claim(['hooks']);
  }
  const hooks = at(['hooks']);
  if (hooks && hooks.type !== 'object') throw new Error('Expected hooks to be an object');
  for (const event of EVENTS) {
    const keys = ['hooks', event];
    const array = at(keys);
    const prior = previous?.groups?.[event];
    const next = groups[event];
    const owned = array && ownedGroup(text, array, prior);
    if (next) {
      if (!array) {
        text = append(text, at(['hooks']), JSON.stringify(event) + ':[' + JSON.stringify(next) + ']');
        claim(keys);
      } else if (!owned) {
        text = append(text, array, JSON.stringify(next));
      } else if (!isDeepStrictEqual(prior, next)) {
        text = splice(text, owned.offset, end(owned), JSON.stringify(next));
      }
    } else if (array) {
      if (owned) text = remove(text, owned);
      const empty = at(keys);
      if (owns(keys) && !empty.children.length && !commented(text.slice(empty.offset, end(empty)))) {
        text = remove(text, empty.parent);
      }
    }
  }
  const rest = at(['hooks']);
  if (!desired && owns(['hooks']) && rest && !rest.children.length && !commented(text.slice(rest.offset, end(rest)))) {
    text = remove(text, rest.parent);
  }
  const result = parse(text);
  if (!desired && created.file && !result.children.length && !commented(text)) text = null;
  return { text, groups, created };
}
