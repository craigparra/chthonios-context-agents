import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { bareRemote, git } from './remote.js';
import { deliver } from '../../src/flow/deliver.js';
import { bodyBrief, bodyRequests, chooseBody, fileIn, partOf } from '../../src/flow/candidates.js';

const FLOW_API = 'flow.chthonios.org/v1';
const BIND_API = 'flow-bind.chthonios.org/v1';
const CORE = 'iac.chthonios.org/v1';
const NS = 'flows';
const REQUEST = 'request-1';
const BRANCH = 'flow/flows/check-python';
const BODY = 'src/p/bodies/item/ask.py';
const OTHER = 'src/p/bodies/item/tell.py';
const STUB = 'def ask(input):\n    raise NotImplementedError\n';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

const CASES = [{ name: 'plain', in: { id: 'a-1' }, out: { tag: 'Yes' }, shown: true }, { name: 'secret-case', shown: false }];
function emitted({ cases = CASES, output = 'a', brief = {}, verdict = 'sound', tests } = {}) {
  const files = [
    { path: 'src/p/types.py', content: 'class Yes: ...\n' },
    { path: 'tests/fixtures/examples/item/ask.json', content: '{"in": "hidden-input"}\n' },
    { path: BODY, content: STUB, once: true }, { path: OTHER, content: 'stub tell\n', once: true },
  ];
  const manifest = { flow: 'check', tests: tests ?? { image: 'x', tests: ['true'] },
    bound: { judgedBy: { ...(cases && { 'item/ask': { name: 'ask-examples', cases } }) } },
    bodies: [
      { path: BODY, flow: 'item', node: 'ask', stub: STUB, directions: [], brief: { reads: ['src/p/types.py'], ensures: 'out.n > in.n', examples: [{ in: { id: 'z' }, out: { tag: 'No' } }], ...brief } },
      { path: OTHER, flow: 'item', node: 'tell', stub: 'stub tell\n', directions: [], brief: { reads: [], examples: [] } }],
    files: files.map((f) => ({ path: f.path, sha256: sha256(f.content), ...(f.once && { once: true }) })) };
  return { files: [...files, { path: 'flow-manifest.json', content: JSON.stringify(manifest) }], digest: 'd'.repeat(64), output: output.repeat(64), verdict, generator: '0.4.0' };
}

const event = (name, context, reason = 'TaskCompleted') => ({ apiVersion: CORE, kind: 'Event', metadata: { namespace: 'context-requests', name }, spec: { reason, context } });
const refTo = (part) => ({ apiVersion: BIND_API, kind: 'Binding', namespace: NS, name: 'check-python', part });
// A request whose parts have finished: each answer is text, or an object that is the part's result as it stands.
const finished = (answers, record = {}) => [
  event(`result-${REQUEST}`, { items: answers.map((_, i) => `${REQUEST}-${i}`), output: { node: 'item/ask', ...record } }),
  ...answers.map((a, i) => event(`result-${REQUEST}-${i}`, { refs: [refTo(`item/ask?candidate=${i + 1}`)],
    ...(typeof a === 'string' ? { answer: a, judged: { output: 'a'.repeat(64) } } : a) }))];

async function setup(t, { reply = () => emitted(), about = [{ value: 'Answer yes to an odd number.', language: 'en' }], events = [] } = {}) {
  const { root, remote } = bareRemote(t);
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(tmp);
  const fake = await startFake({ verbs: () => [200, reply()], resources: [
    { apiVersion: BIND_API, kind: 'Binding', metadata: { namespace: NS, name: 'check-python' }, spec: { 'flow-bind': {
      binds: { apiVersion: FLOW_API, kind: 'Flow', name: 'check' }, judgedBy: { 'Item/Ask': { apiVersion: BIND_API, kind: 'Examples', name: 'ask-examples' } } } } },
    { apiVersion: BIND_API, kind: 'Examples', metadata: { namespace: NS, name: 'ask-examples' }, spec: { ...(about && { dcterms: { description: about } }), 'flow-bind': {} } },
    ...events] });
  t.after(() => fake.close());
  const client = new Client({ baseUrl: fake.baseUrl, headers: {} });
  const env = { PATH: process.env.PATH, HOME: root, FLOW_DELIVER_REMOTE: remote };
  const on = { namespace: NS, binding: 'check-python', env, tmp };
  return { root, remote, tmp, fake, client, env,
    ask: (more) => bodyRequests(client, { ...on, part: 'ask', ...more }),
    brief: (more) => bodyBrief(client, { ...on, part: 'item/ask?candidate=1', ...more }),
    choose: (more) => chooseBody(client, { ...on, part: 'ask', request: REQUEST, requests: 'context-requests', ...more }),
    deliver: () => deliver(client, on),
    // A person's commit of one file on the binding's branch.
    write: (file, content) => {
      const dir = fs.mkdtempSync(path.join(root, 'clone-'));
      git(root, 'clone', '-q', '-b', BRANCH, remote, dir);
      fs.writeFileSync(path.join(dir, file), content);
      git(dir, '-c', 'user.name=p', '-c', 'user.email=p@example.org', 'commit', '-qam', 'by hand');
      git(dir, 'push', '-q');
    },
    records: () => [...fake.store.values()].filter((d) => d.kind === 'FlowDelivery'),
    show: (branch, file) => git(remote, 'show', `${branch}:${file}`),
    branches: () => git(remote, 'for-each-ref', '--format=%(refname:short)').split('\n').filter(Boolean),
    count: (branch) => Number(git(remote, 'rev-list', '--count', branch)) };
}
// A judge that looks up its verdict by what the body holds.
function judging(verdicts) {
  const asked = [];
  const run = async (folder, options) => {
    const content = fs.readFileSync(path.join(folder, BODY), 'utf8');
    asked.push({ content, other: fs.readFileSync(path.join(folder, OTHER), 'utf8'), ...options });
    return verdicts[content.trim()];
  };
  return { run, asked };
}
const passed = (survived) => ({ gate: 'passed', examples: { passed: 2, of: 2, failed: [], contract: [] }, mutation: { breaks: 9, survived, survivors: [], within: null }, verdict: 'accepted' });
const failed = { gate: 'passed', examples: { passed: 1, of: 2, failed: ['item/ask/secret-case'], contract: [] }, mutation: null, verdict: 'refused' };
const broken = { gate: 'error', examples: null, mutation: null, verdict: 'error', reason: 'this machine has no tools for x' };

test('a part names a node, and may say how many, replace and which', () => {
  assert.deepEqual(partOf('ask'), { node: 'ask', count: 3, replace: false });
  assert.deepEqual(partOf('item/ask?count=5&replace'), { node: 'item/ask', count: 5, replace: true });
  assert.deepEqual(partOf('item/ask?candidate=2'), { node: 'item/ask', count: 3, replace: false, candidate: 2 });
  for (const bad of [undefined, '', '?count=1', 'a/b/c', 'ask?count=0', 'ask?count=6', 'ask?more', 'ask?count=2?replace', 'ask count=2']) assert.throws(() => partOf(bad), /node|option/);
});

test('one request is made for each candidate, and no two are the same', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.ask({ part: 'ask?count=2', text: 'Mind the zero.' }), { node: 'item/ask', count: 2, requests: [1, 2].map((n) =>
    ({ task: 'write-body', refs: [refTo(`item/ask?candidate=${n}`)], text: 'Mind the zero.' })) });
  const usual = await s.ask();
  assert.equal(usual.requests.length, 3);
  assert.ok(!('text' in usual.requests[0]) && !('found' in usual));
  assert.deepEqual(s.branches(), []);
});

for (const [name, given, more, word] of [
  ['a node the package has no body for', {}, { part: 'no-such' }, /item\/ask, item\/tell/],
  ['a node the binding names no examples for', {}, { part: 'tell' }, /names no examples for item\/tell/],
  ['examples that are all shown', { reply: () => emitted({ cases: [CASES[0]] }) }, {}, /at least one hidden/],
  ['nothing that says what the body must do', { about: null }, {}, /nothing says in words/],
  ['a flow that is not sound', { reply: () => emitted({ verdict: 'open' }) }, {}, /only a sound flow/],
  ['the number of one candidate', {}, { part: 'ask?candidate=1' }, /not for asking/],
  ['no repository', {}, { env: {} }, /FLOW_DELIVER_REMOTE/],
]) {
  test(`${name} is refused before anything is asked of a model`, async (t) => {
    await assert.rejects((await setup(t, given)).ask(more), word);
  });
}

test('the words may come with the request alone', async (t) => {
  const s = await setup(t, { about: null });
  assert.equal((await s.ask({ text: 'Say yes.' })).requests[0].text, 'Say yes.');
  assert.match((await s.brief({ text: 'Say yes.' })).text, /## What it must do\n\nSay yes\./);
});

test('a body that is there is not written again, unless the request says replace', async (t) => {
  const s = await setup(t);
  await s.deliver();
  assert.equal((await s.ask()).requests.length, 3);
  s.write(BODY, 'by hand\n');
  await assert.rejects(s.ask(), /already holds a body for item\/ask/);
  assert.equal((await s.ask({ part: 'ask?replace' })).found, sha256('by hand\n'));
});

test('a writer is told what the body must do, its stub, its types, its limits and the shown examples, and no hidden one', async (t) => {
  const s = await setup(t);
  const { text, ...rest } = await s.brief({ text: 'Mind the zero.' });
  assert.deepEqual(rest, { revision: 'a'.repeat(64), output: 'a'.repeat(64), node: 'item/ask', path: BODY });
  const order = ['Answer yes to an odd number.', 'Mind the zero.', STUB.trim(), 'It prints nothing', 'class Yes: ...', 'out.n > in.n', '{"id":"a-1"}', '{"id":"z"}'].map((w) => text.indexOf(w));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), JSON.stringify(order));
  for (const word of ['secret-case', 'hidden-input', 'fixtures', 'judge', 'flow-manifest']) assert.ok(!text.includes(word), word);
});

test('a file is taken from an answer with one fence around it, and is otherwise left as it is', () => {
  assert.equal(fileIn('```python\ndef a():\n    pass\n```'), 'def a():\n    pass\n');
  assert.equal(fileIn('\n~~~\none\n~~~\n'), 'one\n');
  assert.equal(fileIn('def a():\r\n    pass'), 'def a():\n    pass\n');
  assert.equal(fileIn('    indented\n'), '    indented\n');
  assert.equal(fileIn('Here it is:\n```\none\n```'), 'Here it is:\n```\none\n```\n');
  assert.equal(fileIn('```\none\n```\nand\n```\ntwo\n```'), '```\none\n```\nand\n```\ntwo\n```\n');
  for (const none of [undefined, '', ' \n', '```\n```', 3]) assert.equal(fileIn(none), undefined);
});

test('the accepted candidate with the fewest survivors goes on the binding\'s branch, and every candidate has its own', async (t) => {
  const s = await setup(t, { events: finished(['one', '```\ntwo\n```', 'three', { failure: 'model or citation', detail: 'the reply was cut off' }]) });
  await s.deliver();
  s.write(OTHER, 'told by hand\n');
  const j = judging({ one: failed, two: passed(4), three: passed(1) });
  const done = await s.choose({ judging: j.run });
  assert.equal(done.chosen, 3);
  assert.deepEqual(done.candidates.map(({ n, verdict, passed: p, of, survived, reason }) => [n, verdict, p, of, survived, reason]), [
    [1, 'refused', 1, 2, undefined, '1 example failed'], [2, 'accepted', 2, 2, 4, undefined], [3, 'accepted', 2, 2, 1, undefined],
    [4, 'error', undefined, undefined, undefined, 'its writer failed: model or citation, the reply was cut off']]);
  const own = (n) => `flow-candidates/flows/check-python/item.ask/${n}`;
  assert.deepEqual(s.branches(), [BRANCH, own(1), own(2), own(3)].sort());
  assert.deepEqual([s.show(own(2), BODY), s.show(BRANCH, BODY), s.show(BRANCH, OTHER)], ['two', 'three', 'told by hand']);
  assert.ok(j.asked.every((a) => a.only === 'item/ask' && a.other === 'told by hand\n' && a.limit > 0 && a.limit <= 1200000));
  assert.equal(s.count(BRANCH), 3);
  assert.equal(s.records()[0].spec.flow.commit, done.commit);
  assert.ok(!JSON.stringify(done).includes('secret-case') && !JSON.stringify(done).includes(s.remote));
  assert.deepEqual(fs.readdirSync(s.tmp), []);

  const again = await s.choose({ judging: j.run });
  assert.deepEqual(again, done);
  assert.equal(s.count(BRANCH), 3);
});

test('a tie goes to the first, and the same body twice is judged once', async (t) => {
  const s = await setup(t, { events: finished(['same', 'same', 'other']) });
  const j = judging({ same: passed(2), other: passed(2) });
  assert.equal((await s.choose({ judging: j.run })).chosen, 1);
  assert.deepEqual(j.asked.map((a) => a.content), ['same\n', 'other\n']);
});

test('with no body accepted nothing moves, and the result says why', async (t) => {
  const s = await setup(t, { events: finished(['one', 'two']) });
  const first = await s.deliver();
  const done = await s.choose({ judging: judging({ one: failed, two: broken }).run });
  assert.equal(done.chosen, null);
  assert.match(done.text, /No body for item\/ask was accepted.*Candidate 1: refused, 1 of 2 examples \(1 example failed\)\. Candidate 2: could not be judged/);
  assert.equal(git(s.remote, 'rev-parse', BRANCH), first.commit);
});

test('when none can be judged the request fails with the reason', async (t) => {
  const s = await setup(t, { events: finished(['one', 'two']) });
  await assert.rejects(s.choose({ judging: judging({ one: broken, two: broken }).run }), /no candidate for item\/ask could be judged: this machine has no tools for x/);
  assert.ok(!s.branches().includes(BRANCH));
});

test('a body a person wrote meanwhile stays', async (t) => {
  const s = await setup(t, { events: finished(['one']) });
  await s.deliver();
  s.write(BODY, 'by hand\n');
  await assert.rejects(s.choose({ judging: judging({ one: passed(0) }).run }), /written after the candidates were asked for, so it stays/);
  assert.equal(s.show(BRANCH, BODY), 'by hand');
  assert.equal(s.count(BRANCH), 2);
});

test('a body that was there when the request said replace is replaced, and a later one is not', async (t) => {
  const s = await setup(t, { events: finished(['one'], { found: sha256('by hand\n') }) });
  await s.deliver();
  s.write(BODY, 'by hand\n');
  s.write(BODY, 'by hand, later\n');
  await assert.rejects(s.choose({ part: 'ask?replace', judging: judging({ one: passed(0) }).run }), /so it stays/);
  s.write(BODY, 'by hand\n');
  assert.equal((await s.choose({ part: 'ask?replace', judging: judging({ one: passed(0) }).run })).chosen, 1);
  assert.equal(s.show(BRANCH, BODY), 'one');
});

test('a flow that changed since the bodies were asked for stops the choice', async (t) => {
  const s = await setup(t, { reply: () => emitted({ output: 'b' }), events: finished(['one']) });
  await assert.rejects(s.choose({ judging: judging({}).run }), /changed after the bodies of item\/ask were asked for/);
  assert.deepEqual(s.branches(), []);
});

test('the package\'s own judge decides, on this machine and on the one node', async (t) => {
  const js = (code) => [process.execPath, '-e', code];
  const examples = js(`const right = require('node:fs').readFileSync(${JSON.stringify(BODY)}, 'utf8') === 'right\\n' && process.env.FLOW_JUDGE_ONLY === 'item/ask' && !process.env.FLOW_DELIVER_REMOTE;
    console.log(JSON.stringify({ passed: right ? 2 : 1, of: 2, failed: right ? [] : ['item/ask/plain'], contract: [], notes: [] })); process.exit(right ? 0 : 1)`);
  const s = await setup(t, { reply: () => emitted({ tests: { image: 'x', tests: js(''), examples } }), events: finished(['wrong', 'right']) });
  const done = await s.choose();
  assert.deepEqual([done.chosen, done.candidates.map((c) => c.verdict)], [2, ['refused', 'accepted']]);
  assert.equal(s.show(BRANCH, BODY), 'right');
});

test('when every writer failed the request fails, and says why', async (t) => {
  const s = await setup(t, { events: finished([1, 2].map(() => ({ failure: 'daily limit', detail: '200 calls' }))) });
  await assert.rejects(s.choose({ judging: judging({}).run }), /no candidate for item\/ask could be judged: its writer failed: daily limit, 200 calls/);
});

test('a last candidate that takes all the time it is given leaves enough to deliver an earlier one', async (t) => {
  const s = await setup(t, { events: finished(['good', 'hangs', 'hangs more']) });
  const judge = async (folder, { limit }) => {
    if (fs.readFileSync(path.join(folder, BODY), 'utf8') === 'good\n') return passed(0);
    await new Promise((done) => { setTimeout(done, limit); });
    return { ...broken, reason: 'examples: it took too long' };
  };
  const done = await s.choose({ limit: 12000, judging: judge });
  assert.equal(done.chosen, 1);
  assert.equal(s.show(BRANCH, BODY), 'good');
});

test('what an examples command says of an example stays out of the result', async (t) => {
  const s = await setup(t, { events: finished(['one', 'two']) });
  const says = { ...broken, reason: 'examples: the example secret-case breaks what ask ensures' };
  const done = await s.choose({ judging: judging({ one: says, two: failed }).run });
  assert.equal(done.candidates[0].reason, 'its examples gave no result to judge by. Run flow judge on its branch to see why');
  assert.ok(!JSON.stringify(done).includes('secret-case'));
  await assert.rejects(s.choose({ judging: judging({ one: says, two: says }).run }), (e) => /gave no result/.test(e.message) && !e.message.includes('secret-case'));
});
