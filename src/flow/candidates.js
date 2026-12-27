// Bodies written by a model, as competing candidates. Three steps, each a tool of its own: what to ask for, what each
// writer is told, and which of the answers is taken. No model is called here, and none has a say in the choice: the
// judge runs the package's own tests, examples and breaks, and the fewest survivors win. It reads nothing of the flow
// language. What it says of the flow is what the package's manifest says.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safePath } from './emit.js';
import { BIND_API, branchOf, candidateBranch, clock, commitPackage, commitTwice, DeliveryError, emitBinding, LIMIT, origin, readBranch,
  recordDelivery, settings } from './deliver.js';
import { judge } from './judge.js';

export const TASK = 'write-body';
const MOST = 5;
const USUAL = 3;
// The whole of the last step, under the hour its route gives it, and the most one candidate may take of it.
const CHOOSING = 3420000;
const JUDGING = 1200000;
// Kept back from the judging, for the commit and the record that deliver the best one.
const DELIVERING = 300000;
// What a writer may be told. The agent server gives a model 256 KB in all, with the skill and the persona.
const TOLD = 160 * 1024;
const CORE = 'iac.chthonios.org/v1';

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// `<node>` or `<flow>/<node>`, then options after a `?`: how many candidates, whether a body that is there may be
// replaced, and in a part of a request, which candidate it is.
export function partOf(part) {
  const [node, options, ...more] = typeof part === 'string' ? part.split('?') : [];
  const how = 'name a node as <node> or <flow>/<node>, and after it, if you like, ?count=1 to 5 or ?replace, or both with an & between';
  if (!node || more.length || !/^[^\s/&=]+(\/[^\s/&=]+)?$/.test(node)) throw new Error(`the link to the binding must say which node, as its part: ${how}`);
  const out = { node, count: USUAL, replace: false };
  for (const option of options === undefined ? [] : options.split('&')) {
    const [, key, value] = /^(count|candidate)=([1-9][0-9]?)$/.exec(option) ?? [];
    if (option === 'replace') out.replace = true;
    else if (key && Number(value) <= MOST) out[key] = Number(value);
    else throw new Error(`${JSON.stringify(option)} is no option: ${how}`);
  }
  return out;
}

// The package's manifest, and the one body the part names.
function bodyOf(files, node) {
  let manifest;
  try {
    manifest = JSON.parse(files.find((f) => f.path === 'flow-manifest.json').content);
  } catch {
    throw new Error('the emitted package has no manifest that can be read');
  }
  const bodies = Array.isArray(manifest.bodies) ? manifest.bodies : [];
  const [flow, name] = node.includes('/') ? node.split('/') : [undefined, node];
  const found = bodies.filter((b) => same(b.node, name) && (flow === undefined || same(b.flow, flow)));
  const all = bodies.map((b) => `${b.flow}/${b.node}`).join(', ');
  if (found.length > 1) throw new Error(`${node} is a node of several flows. Name its flow: ${all}`);
  if (!found.length) throw new Error(all ? `${node} has no body to write. The nodes with one are ${all}` : 'no node of this package has a body to write');
  const [body] = found;
  if (!safePath(body.path) || typeof body.stub !== 'string') throw new Error(`the package doesn't say what ${body.flow}/${body.node} is before it is written`);
  if (!body.brief) throw new Error('the package says nothing for a writer: the flow service is older than this toolkit');
  return { manifest, body, key: `${body.flow}/${body.node}` };
}

// What a map by node holds for one: a node of the bound flow is named alone or after its flow, and case is ignored.
function forNode(map, manifest, body) {
  const at = Object.keys(map ?? {}).find((k) => same(k.includes('/') ? k : `${manifest.flow}/${k}`, `${body.flow}/${body.node}`));
  return at === undefined ? undefined : map[at];
}

const words = (d) => [d].flat().map((v) => (typeof v === 'string' ? v : v?.value)).filter((v) => typeof v === 'string' && v.trim() !== '').join('\n\n');

// What a node's examples say of the body in words, from the stored Examples the binding names.
async function described(client, { namespace, stored, manifest, body, within }) {
  const ref = forNode(stored.spec['flow-bind'].judgedBy, manifest, body);
  if (typeof ref?.name !== 'string') return '';
  const found = await within('emit', client.get(`/namespaces/${encodeURIComponent(ref.namespace ?? namespace)}/Examples/${encodeURIComponent(ref.name)}`, { apiVersion: BIND_API }));
  return words(found?.spec?.dcterms?.description);
}

// The package as it is emitted now, the body asked for, its examples and what they say in words.
async function asked(client, { namespace, binding, part, within }) {
  const wanted = partOf(part);
  const emitted = await emitBinding(client, { namespace, binding, within });
  const { manifest, body, key } = bodyOf(emitted.files, wanted.node);
  const cases = forNode(manifest.bound?.judgedBy, manifest, body)?.cases;
  if (!Array.isArray(cases) || !cases.length) throw new Error(`the binding ${binding} names no examples for ${key}, so nothing could judge a body. Give it an Examples in judgedBy`);
  return { ...wanted, ...emitted, manifest, body, key, cases, about: await described(client, { namespace, stored: emitted.stored, manifest, body, within }) };
}

const written = (text, body) => text !== undefined && text !== body.stub;

// One request for each candidate of a body, for the task that writes one.
export async function bodyRequests(client, { namespace, binding, part, text, env = process.env, tmp = os.tmpdir(), limit = LIMIT }) {
  const branch = branchOf(namespace, binding);
  const set = settings(env);
  const { left, within } = clock(limit);
  if (partOf(part).candidate !== undefined) throw new Error('candidate is for a part of a request, and not for asking');
  const { count, replace, body, key, cases, about } = await asked(client, { namespace, binding, part, within });
  if (cases.every((c) => c.shown === true)) throw new Error(`every example of ${key} is shown, so a body that only repeats them would be accepted. Leave at least one hidden`);
  if (!about && !text?.trim()) throw new Error(`nothing says in words what ${key} must do. Say it in the description of its Examples, or in the request's text`);
  const held = (await readBranch({ ...set, tmp, left, branch, paths: [body.path] }))?.files.get(body.path);
  if (written(held, body) && !replace) throw new Error(`${branch} already holds a body for ${key}. Ask with ?replace to have another written`);
  const requests = Array.from({ length: count }, (_, i) => ({ task: TASK,
    refs: [{ apiVersion: BIND_API, kind: 'Binding', namespace, name: binding, part: `${key}?candidate=${i + 1}` }], ...(text?.trim() && { text }) }));
  return { requests, node: key, count, ...(written(held, body) && { found: sha256(held) }) };
}

const LIMITS = `- It works out its answer from its input, and from nothing else.
- It reads no file, no environment variable, no clock and no random number.
- It opens no connection, starts no process or thread, and never ends the program.
- It prints nothing and logs nothing.
- It never looks for tests, examples or anything else about how it is used.
- It adds nothing that has to be installed, and it changes no other file.
If the body can't be written within these limits, answer with the file as it is.`;

const fenced = (at, content) => {
  const fence = '`'.repeat(Math.max(3, ...[...content.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `### ${at}\n\n${fence}\n${content.trimEnd()}\n${fence}`;
};
const lines = (xs) => xs.map((x) => `- in: ${JSON.stringify(x.in)}\n  out: ${JSON.stringify(x.out)}`).join('\n');

// What the writer of one candidate is told. No hidden example is in it, not even by name.
export async function bodyBrief(client, { namespace, binding, part, text, limit = LIMIT }) {
  const { within } = clock(limit);
  const { body, key, cases, about, files, output } = await asked(client, { namespace, binding, part, within });
  const shown = cases.filter((c) => c.shown === true);
  const { reads = [], ensures, examples = [] } = body.brief;
  const sources = reads.map((at) => {
    const file = files.find((f) => f.path === at);
    if (!file) throw new Error(`the package has no ${at}, which its manifest says to read`);
    return fenced(at, file.content);
  });
  const told = [
    `# Write the body of ${key}`,
    `## What it must do\n\n${[about, text?.trim()].filter(Boolean).join('\n\n')}`,
    `## The file to write\n\nIt is a stub now. Give the whole of it, with the same name and signature. Follow each direction in it.\n\n${fenced(body.path, body.stub)}`,
    `## What a body may not do\n\n${LIMITS}`,
    ...(sources.length ? [`## The types it works with\n\nThese files are generated. Use them as they are.\n\n${sources.join('\n\n')}`] : []),
    ...(ensures ? [`## What must hold of every answer\n\nIn the flow's own language, where \`in\` is the input and \`out\` the output:\n\n    ${ensures}`] : []),
    'The examples below are JSON. A record is an object of its fields, one of several cases is {"tag", "value"}, and null is no answer.',
    ...(shown.length ? [`## What it must give\n\n${lines(shown)}\n\nThese are some of what it is held to, and not all. Write what the words above ask for, and not only these.`] : []),
    ...(examples.length ? [`## Kinds of answer the node may give\n\nThey show the form of an answer. This body need not give these.\n\n${lines(examples)}`] : []),
  ].join('\n\n') + '\n';
  if (Buffer.byteLength(told) > TOLD) throw new Error(`what a writer of ${key} needs is over ${TOLD / 1024} KB, which is more than one request may carry`);
  return { text: told, revision: output, output, node: key, path: body.path };
}

// The file in a model's answer: all of it, without the one fence that may be around it.
export function fileIn(answer) {
  if (typeof answer !== 'string' || answer.trim() === '') return undefined;
  const [, inner] = /^\s*(?:```|~~~)[^\n`]*\n([\s\S]*?)\n?(?:```|~~~)\s*$/.exec(answer) ?? [];
  const text = (inner === undefined || /^(```|~~~)/m.test(inner) ? answer : inner).replace(/\r\n/g, '\n');
  return text.trim() === '' ? undefined : `${text.replace(/^\n+/, '').trimEnd()}\n`;
}

// The answers of a request's parts, in order of candidate, each with the package its writer was told of.
async function answers(client, { request, requests, within }) {
  const event = async (name) => within('emit', client.get(`/namespaces/${encodeURIComponent(requests)}/Event/${encodeURIComponent(name)}`, { apiVersion: CORE }));
  const record = (await event(`result-${request}`))?.spec?.context;
  if (!Array.isArray(record?.items) || !record.items.length) throw new Error(`${request} has no parts, so there is nothing to choose from`);
  const found = [];
  for (const item of record.items) {
    const context = (await event(`result-${item}`))?.spec?.context ?? {};
    const { candidate } = partOf(context.refs?.[0]?.part);
    if (candidate === undefined || found.some((f) => f.n === candidate)) throw new Error(`${item} doesn't say which candidate it is`);
    found.push({ n: candidate, content: context.failure === undefined ? fileIn(context.answer) : undefined,
      failed: context.failure === undefined ? undefined : [context.failure, context.detail].filter((x) => typeof x === 'string').join(', '), output: context.judged?.output });
  }
  return { found: found.sort((a, b) => a.n - b.n), held: record.output?.found };
}

// Why a body wasn't accepted, for a result that anyone may read. What an examples command says in its own words may name
// a hidden example, so it stays out.
function why({ gate, examples, reason }) {
  if (reason?.startsWith('examples: ') && !reason.endsWith('it took too long')) return 'its examples gave no result to judge by. Run flow judge on its branch to see why';
  if (reason) return reason;
  if (gate === 'failed') return 'the generated tests fail';
  if (examples?.failed.length) return `${plural(examples.failed.length, 'example')} failed`;
  return examples?.contract.length ? `it breaks its contract on ${plural(examples.contract.length, 'input')}` : 'too many breaks survive';
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// Commits each candidate on a branch of its own, judges it, and moves the binding's branch to the best that was
// accepted. The same request again ends in the same place, with no second commit.
export async function chooseBody(client, { namespace, binding, part, request, requests, env = process.env, tmp = os.tmpdir(), limit = CHOOSING,
  judging = (folder, options) => judge(folder, { ...options, local: true }) }) {
  const branch = branchOf(namespace, binding);
  const set = settings(env);
  const { left, within } = clock(limit);
  const kept = Math.min(DELIVERING, limit / 5);
  const { flow, graph, output, generator, files, body, key } = await asked(client, { namespace, binding, part, within });
  const { found, held } = await answers(client, { request, requests, within });
  if (found.some((f) => f.output !== undefined && f.output !== output)) throw new Error(`the flow, the binding or its examples changed after the bodies of ${key} were asked for. Ask again`);
  const from = origin({ namespace, graph, output, generator });

  const judged = new Map(); // What was found of each content, so that the same body twice is judged once.
  const candidates = [];
  for (const [i, { n, content, failed }] of found.entries()) {
    // A call that failed says nothing of a body, so it is an error, and not a body refused.
    if (failed !== undefined) {
      candidates.push({ n, verdict: 'error', reason: `its writer failed: ${failed}` });
      continue;
    }
    if (content === undefined) {
      candidates.push({ n, verdict: 'refused', reason: 'its writer gave no file' });
      continue;
    }
    const own = candidateBranch(namespace, binding, body.flow, body.node, n);
    const done = await commitTwice(() => commitPackage({ ...set, tmp, left, branch: own, base: branch, files, bodies: new Map([[body.path, content]]),
      message: [`Candidate ${n} for ${key} of ${binding}`, `request: ${request}\n${from}`] }));
    if (!judged.has(content)) {
      const folder = fs.mkdtempSync(path.join(tmp, 'flow-candidate-'));
      try {
        for (const f of files) {
          fs.mkdirSync(path.dirname(path.join(folder, f.path)), { recursive: true });
          fs.writeFileSync(path.join(folder, f.path), done.bodies.get(f.path) ?? f.content);
        }
        // What is left, but for the delivery's part, is shared among those still to be judged, so that one that hangs leaves
        // the others their time.
        judged.set(content, await judging(folder, { only: key, limit: Math.min(JUDGING, Math.max(1, (left() - kept) / (found.length - i))) }));
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    }
    const { verdict, examples, mutation } = judged.get(content);
    candidates.push({ n, branch: own, commit: done.commit, verdict, ...(examples && { passed: examples.passed, of: examples.of }),
      ...(mutation && { survived: mutation.survived }), ...(verdict !== 'accepted' && { reason: why(judged.get(content)) }) });
  }
  if (candidates.every((c) => c.verdict === 'error')) throw new Error(`no candidate for ${key} could be judged: ${candidates[0].reason}`);

  const [best] = candidates.filter((c) => c.verdict === 'accepted').sort((a, b) => (a.survived ?? Infinity) - (b.survived ?? Infinity) || a.n - b.n);
  if (!best) {
    return { candidates, chosen: null, node: key, text: `No body for ${key} was accepted, so ${branch} is as it was. ${told(candidates)}` };
  }
  const { content } = found.find((f) => f.n === best.n);
  // The branch moves only from what was there when the bodies were asked for. What a person wrote since is theirs.
  const expect = (at) => {
    const now = at(body.path);
    if (written(now, body) && now !== content && sha256(now) !== held) {
      throw new DeliveryError('write', `${branch} holds a body for ${key} that was written after the candidates were asked for, so it stays. Candidate ${best.n} is on ${best.branch}`);
    }
  };
  const done = await commitTwice(() => commitPackage({ ...set, tmp, left, branch, files, bodies: new Map([[body.path, content]]), expect,
    message: [`Write ${key} of ${binding}`, `request: ${request}\ncandidate: ${best.n}\n${from}`] }));
  await recordDelivery(client, { namespace, binding, flow, graph, output, generator, branch, commit: done.commit, within });
  return { candidates, chosen: best.n, node: key, branch, commit: done.commit,
    text: `Candidate ${best.n} for ${key} is on ${branch}, at commit ${done.commit.slice(0, 12)}. ${told(candidates)}` };
}

// Each candidate in a few words a person can read.
function told(candidates) {
  return candidates.map((c) => `Candidate ${c.n}: ${c.verdict === 'error' ? 'could not be judged' : c.verdict}${c.of === undefined ? '' : `, ${c.passed} of ${plural(c.of, 'example')}`}${
    c.survived === undefined ? '' : `, ${plural(c.survived, 'break')} unnoticed`}${c.reason === undefined ? '' : ` (${c.reason})`}.`).join(' ');
}
