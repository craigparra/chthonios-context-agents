import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { assign } from '../../src/evaluation/assignments.js';
import { resolveSets } from '../../src/evaluation/controls.js';
import { loadMaterials } from '../../src/evaluation/materials.js';
import { packet, packetDigest } from '../../src/evaluation/packet.js';
import { sha256 } from '../../src/kit/version.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { scenario } from './fixtures.js';

async function sample(t) {
  const { snapshot, study, design, paths } = await scenario(t);
  design.rubrics[0].judges[0].persona = 'private-persona-revision';
  const materials = await loadMaterials(snapshot, study, design, paths.materials);
  const sets = resolveSets(snapshot, materials);
  return { snapshot, materials, sets, answer: sets[0].answers[0] };
}

test('a packet commits to exactly the relative work filenames and bytes', () => {
  const files = new Map([['answer', Buffer.from('ok\n')]]);
  assert.equal(packetDigest(files), '8db3bd8e2b507d643f04381dca6df3e0a264a1953b6ee9648f57afceb6e6eab8');
  files.set('inputs/1', Buffer.from([0xff, 0]));
  const digest = packetDigest(files);
  assert.equal(packetDigest(new Map([...files].reverse())), digest);
  files.set('inputs/2', files.get('inputs/1'));
  assert.notEqual(packetDigest(files), digest);
  files.delete('inputs/1');
  assert.notEqual(packetDigest(files), digest);
});

test('each isolated presentation reproduces only the task, ordered inputs, one answer and permitted instructions', async t => {
  const { snapshot, materials, sets, answer } = await sample(t);
  const { design, cards } = materials;
  const { dir, execution } = materials.controls.runs.get(answer.trial);
  const [mapping, submitted] = answer.references.facts;
  mapping.denominator = 2;
  submitted.circumstances = 'private-circumstances';
  submitted.supports = [mapping.id];
  execution.result.outputs.unshift({ name: 'notes', path: 'other-notes.txt' });
  fs.writeFileSync(dir + '/outputs/other-notes.txt', 'private-notes');
  const assignments = assign(snapshot, materials, sets).filter(job => job.trial === answer.trial);
  const [checker, judgeA, judgeB] = assignments.map(job => {
    const first = packet(materials, answer, job);
    const regenerated = packet(materials, answer, JSON.parse(jsonBytes(job)));
    assert.deepEqual(regenerated.manifest, first.manifest);
    assert.deepEqual([...regenerated.files], [...first.files]);
    const { files, manifest, aliases, digest } = first;
    assert.deepEqual({ manifest, aliases, digest }, { manifest: job.manifest, aliases: job.aliases, digest: job.digest });
    const names = ['answer', 'inputs/1', 'inputs/2', 'instructions.json', 'task.json'];
    assert.deepEqual([...files.keys()].sort(), names);
    assert.deepEqual(manifest, names.map(name => [name, sha256(files.get(name))]));
    assert.equal(digest, sha256(jsonBytes(manifest)));
    assert.deepEqual(JSON.parse(files.get('task.json')), {
      task: 'Identify consumers affected by changing orderNumber.', requested: 'answer',
      instructions: ['List the readers identified by the supplied mapping.'],
      constraints: ['Cite evidence from the supplied mapping.'],
    });
    assert.deepEqual(files.get('inputs/1'), fs.readFileSync(dir + '/inputs/graph.json'));
    assert.deepEqual(files.get('inputs/2'), fs.readFileSync(dir + '/inputs/context.md'));
    assert.deepEqual(files.get('answer'), jsonBytes({ readers: ['Broker', 'Archive'] }));
    assert.deepEqual(aliases.sources, {
      'inputs/1': { source: 'renewals-graph' }, 'inputs/2': { source: 'common-context' }, answer: answer.output.ref,
    });
    assert.deepEqual(aliases.citations, job.role === 'judge'
      ? { 'fact-1': mapping.id, 'fact-2': submitted.id } : {});
    const workText = Buffer.concat([...files.values()]).toString();
    const privateMarkers = [
      'graph.json', 'context.md', 'answer.json', 'private-notes', 'private-circumstances', 'renewals-graph',
      'common-context', 'control-', 'performer', 'test-model', 'E25', design.seed, design.question, 'evidence-agent',
      'reference-agent', 'judge-A', 'judge-B', 'private-persona-revision', 'held-out', sets[0].defect,
      answer.references.overall.reason, '["Broker"]', '["Archive","Broker"]', digest, cards[0].digest,
      ...job.responses.map(response => response.id),
    ];
    for (const marker of privateMarkers) assert.equal(workText.includes(marker), false, marker);
    const instructions = JSON.parse(files.get('instructions.json'));
    assert.equal(instructions.id, job.id);
    files.set('answer', Buffer.from('altered'));
    assert.notEqual(packetDigest(files), digest);
    return instructions;
  });
  const { instructions, measurements } = design.checkers[0];
  assert.deepEqual(checker, { id: assignments[0].id, instructions, measurements });
  assert.deepEqual(judgeA, {
    id: assignments[1].id, rubric: 'Did the answer name every reader?',
    facts: [
      { citation: 'fact-1', source: 'inputs/1', measure: 'mapped-readers', value: 'Broker, Archive',
        unit: 'names', denominator: 2, reason: mapping.reason },
      { citation: 'fact-2', source: 'answer', measure: 'submitted-readers', value: 'Broker, Archive',
        unit: 'names', reason: submitted.reason },
    ],
  });
  assert.deepEqual(judgeB, { ...judgeA, id: assignments[2].id });
});

test('regeneration verifies all retained bytes even after the run has been loaded', async t => {
  const { snapshot, materials, sets, answer } = await sample(t);
  const { dir } = materials.controls.runs.get(answer.trial);
  const job = assign(snapshot, materials, sets).find(job => job.trial === answer.trial);
  assert.throws(() => packet(materials, sets[0].answers[1], job), /different answer/);
  for (const name of ['task.json', 'inputs/graph.json', 'inputs/context.md', 'outputs/answer.json']) {
    const path = dir + '/' + name;
    const bytes = fs.readFileSync(path);
    fs.appendFileSync(path, ' ');
    assert.throws(() => packet(materials, answer, job), /SHA-256 digest mismatch/);
    fs.writeFileSync(path, bytes);
  }
});

test('one checker and two judges receive nine presentations and twelve response IDs', async t => {
  const { snapshot, materials, sets } = await sample(t);
  const { design, cards } = materials;
  const assignments = assign(snapshot, materials, sets);
  assert.equal(assignments.length, 9);
  assert.equal(new Set(assignments.flatMap(a => a.responses.map(r => r.id))).size, 12);
  assert.deepEqual(assignments.map(a => a.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(assignments.map(a => [a.actor, a.trial]), [
    ['control-checker', 'control-2'], ['control-checker', 'control-1'], ['control-checker', 'control-3'],
    ['judge-A', 'control-1'], ['judge-A', 'control-3'], ['judge-A', 'control-2'],
    ['judge-B', 'control-3'], ['judge-B', 'control-2'], ['judge-B', 'control-1'],
  ]);
  const [checker, , , judge] = assignments;
  assert.equal(checker.id, '4f761881737a1d9d8144d7728d6d7b7b0684d2a5f46375f6e8c31e5dbc7911f6');
  assert.equal(checker.persona, null);
  assert.equal(judge.id, '284e254e5950c488f8ae5fe83bc2fa811830f86f8f26b659d43ac499afacbdef');
  assert.equal(judge.persona, 'private-persona-revision');
  assert.deepEqual(checker.responses[0], {
    id: '9d29e748de82fe18fd5042303459ce281521e98106ab0f28086ff1c2c1f781a8',
    measure: 'false-positives', unit: 'consumers',
    criteria: cards.slice(0, 2).map(({ digest }) => ({ card: digest, key: 'false-positives' })),
  });
  design.rubrics[0].judges.reverse();
  assert.deepEqual(assign(snapshot, materials, sets), assignments);
  const opposite = structuredClone(cards[2].definition.criteria[0]);
  opposite.test.target = false;
  cards[1].definition.criteria.push(opposite);
  const shared = assign(snapshot, materials, sets);
  assert.equal(shared.length, 9);
  assert.deepEqual(shared[3].responses, [{
    ...judge.responses[0], criteria: cards.slice(1).map(({ digest }) => ({ card: digest, key: 'complete' })),
  }]);
  assert.equal(shared[3].digest, judge.digest);
});

test('a distinct exact rubric gets its own vote while two checkers can measure the same quantity', async t => {
  const { snapshot, materials, sets, answer } = await sample(t);
  const { design, cards } = materials;
  const other = structuredClone(cards[2].definition.criteria[0]);
  other.test.rubric += ' ';
  other.key = 'second-rubric';
  cards[2].definition.criteria.push(other);
  const measure = measureOf(other.test);
  design.rubrics.push({ measure, unit: other.test.unit, judges: [{ actor: 'judge-A' }] });
  design.checkers.push({ ...design.checkers[0], actor: 'checker' });
  const jobs = assign(snapshot, materials, sets).filter(job => job.trial === answer.trial);
  const judges = jobs.filter(job => job.actor === 'judge-A');
  assert.equal(judges.length, 2);
  const second = judges.find(job => job.responses[0].measure === measure);
  const { files } = packet(materials, answer, second);
  assert.equal(JSON.parse(files.get('instructions.json')).rubric, other.test.rubric);
  const [firstChecker, secondChecker] = jobs.filter(job => job.role === 'checker');
  assert.deepEqual(firstChecker.responses[0].criteria, secondChecker.responses[0].criteria);
  assert.notEqual(firstChecker.responses[0].id, secondChecker.responses[0].id);
});

test('diagnostics require coverage and distinct units, while resources use the run', async t => {
  const { snapshot, materials, sets } = await sample(t);
  const { design, cards } = materials;
  const criteria = cards[0].definition.criteria;
  const diagnostic = { measure: 'false-positives', unit: 'subscriptions' };
  criteria.push({ ...criteria[0], key: 'optional', required: false, test: { ...criteria[0].test, ...diagnostic } });
  criteria.push({ ...criteria[0], key: 'time', test: { kind: 'resource', measure: 'duration', unit: 's', op: 'max', target: 2 } });
  assert.throws(() => assign(snapshot, materials, sets), /missing checker/i);
  design.checkers[0].measurements.push(diagnostic);
  const [checker] = assign(snapshot, materials, sets);
  assert.equal(checker.responses.length, 3);
  assert.notEqual(checker.responses[2].id, checker.responses[0].id);
  assert.deepEqual(checker.responses[2].criteria, [{ card: cards[0].digest, key: 'optional' }]);
  design.checkers[0].measurements.push({ measure: 'duration', unit: 's' });
  assert.throws(() => assign(snapshot, materials, sets), /unknown checker measurement/i);
});

test('absent or duplicate participants and preoccupied assignment or response IDs fail registration', async t => {
  const { snapshot, materials, sets } = await sample(t);
  const { design } = materials;
  const [job] = assign(snapshot, materials, sets);
  for (const id of [job.id, job.responses[0].id]) {
    const { header } = snapshot.history;
    for (const change of [
      { header: { ...header, corpus: id } },
      { header: { ...header, participants: [...header.participants, { id }] } },
      { header: { ...header, sources: [...header.sources, { id }] } },
      { byId: new Map([...snapshot.history.byId, [id, {}]]) },
    ]) {
      const occupied = { ...snapshot, history: { ...snapshot.history, ...change } };
      assert.throws(() => assign(occupied, materials, sets), /reserved ID/i);
    }
  }
  const noJudge = { ...materials, design: { ...design, rubrics: [] } };
  assert.throws(() => assign(snapshot, noJudge, sets), /missing judge/i);
  assert.deepEqual(assign(snapshot, noJudge, []), []);
  design.checkers.push(design.checkers[0]);
  assert.throws(() => assign(snapshot, materials, sets), /duplicate checker/i);
  design.checkers.pop();
  design.rubrics[0].judges.push(design.rubrics[0].judges[0]);
  assert.throws(() => assign(snapshot, materials, sets), /duplicate judge/i);
  design.rubrics[0].judges = [];
  assert.throws(() => assign(snapshot, materials, sets), /missing judge/i);
});
