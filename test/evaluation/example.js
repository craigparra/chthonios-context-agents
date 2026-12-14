import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compareText, sha256 } from '../../src/kit/version.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson, readUnder } from '../../src/trial/storage.js';
import { downstream } from './consumers.js';
import { scenario } from './fixtures.js';
import { boundary, extend, observations } from './returns.js';

function verifyPacket(dir, assignment, summary) {
  const { number, id, digest, manifest, aliases, responses } = assignment;
  assert.deepEqual(summary, { number, id, digest });
  assert.deepEqual(readJson(dir + '/receipt.json'), { number, id, digest, manifest, aliases, responses });
  const work = dir + '/work';
  const names = fs.readdirSync(work, { recursive: true }).filter(name => !fs.lstatSync(work + '/' + name).isDirectory());
  const actual = names.sort(compareText).map(name => [name, sha256(readUnder(work, name))]);
  assert.deepEqual(actual, manifest);
  assert.equal(sha256(jsonBytes(actual)), digest);
}

export async function evaluationExample(root, invoke) {
  const { file } = await scenario(null, { root, invoke });
  const summary = await invoke(['evaluation', 'define', 'evaluation-review.jsonl', 'study', 'evaluation-design.json',
    'materials.json', '--out', 'audit']);
  const registration = readJson(file('audit/evaluation.json'));
  assert.deepEqual(summary, { id: 'E25', digest: registration.digest, assignments: 9 });
  const registered = 'audit/review.jsonl';
  for (const assignment of registration.assignments) {
    const number = String(assignment.number);
    const dir = 'packet-' + number;
    const prepared = await invoke(['evaluation', 'prepare', registered, 'audit', number, '--out', dir]);
    verifyPacket(file(dir), assignment, prepared);
  }

  async function append(history, name, entries) {
    const snapshot = await historyOf(fs.readFileSync(file(history)));
    fs.writeFileSync(file(name), (await extend(snapshot, entries)).bytes);
  }
  await append(registered, 'checked.jsonl', [...observations(registration), boundary(registration)]);
  const review = (history, ...options) => invoke(['evaluation', 'review', history, 'study', 'audit', 'evidence.json', ...options]);
  const initial = await review('checked.jsonl');
  const finding = {
    format: 'chthonios-evaluation-finding/1', id: 'F25', actor: 'applier', at: '2026-12-15T04:05:00Z',
    subject: { kind: 'handover', id: 'change-plan' }, supports: ['missed-readers-change-plan'], refutes: [],
    interpretation: 'The change plan omitted Ledger after the analyst listed it.',
    reason: 'The plan named only Distributor.', uncertainty: 'One observer checked both answers.',
    proposal: 'Repeat the handover with an explicit check of each reader.',
  };
  fs.writeFileSync(file('finding.json'), jsonBytes(finding));
  const issued = await review('checked.jsonl', '--issue', 'finding.json', '--out', 'result');
  assert.deepEqual(issued, initial);
  await append('result/review.jsonl', 'later.jsonl', [
    downstream('change-plan', 1, { at: '2026-12-15T05:00:00Z' }),
    {
      kind: 'challenge', id: 'challenge-F25', actor: 'judge-B', at: '2026-12-15T05:10:00Z', target: finding.id,
      grounds: 'The plan may have a narrower scope than the analysis.', example: 'Ledger could migrate separately.',
      requested: 'Check the migration scope.', reason: 'The missing name alone cannot explain the omission.',
    },
  ]);
  const later = await review('later.jsonl');
  const comparison = await review('later.jsonl', '--from', 'result');
  return { initial, later, comparison };
}
