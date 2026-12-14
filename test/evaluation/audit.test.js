import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { define, openAudit, prepare } from '../../src/evaluation/audit.js';
import { sha256 } from '../../src/kit/version.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson, seal } from '../../src/trial/storage.js';
import { scenario } from './fixtures.js';

function work(dir) {
  const files = new Map();
  for (const name of fs.readdirSync(dir + '/work', { recursive: true })) {
    const path = dir + '/work/' + name;
    if (fs.statSync(path).isFile()) files.set(name, fs.readFileSync(path));
  }
  return files;
}

test('a relocated audit can reproduce packets without the source directories', async t => {
  const { paths, file, study, design, index, snapshot } = await scenario(t);
  // A run can carry more accepted history than its own verified execution.
  const source = file(index.runs[0]);
  fs.writeFileSync(source + '/review.jsonl', snapshot.bytes);
  fs.symlinkSync('unrelated', source + '/outputs/unlisted');
  const original = await define(paths);
  assert.deepEqual(original.cards, [study.card.digest, ...design.alternativeDigests]);
  assert.equal(original.assignments.length, 9);
  assert.deepEqual(original.prefix, snapshot.prefix);
  assert.deepEqual(readJson(file('audit/evaluation.json')), original);
  assert.deepEqual(readJson(file('audit/study/benchmark.json')), study);
  assert.equal(fs.lstatSync(file('audit/runs/1/outputs/unlisted'), { throwIfNoEntry: false }), undefined);
  const run = readJson(file('audit/runs/1/execution.json'));
  assert.equal(fs.readFileSync(file('audit/runs/1/review.jsonl')).length, run.prefix.length);
  for (const { path, sha256: hash } of original.bindings) assert.equal(sha256(fs.readFileSync(file('audit/' + path))), hash);

  const args = { review: file('audit/review.jsonl'), audit: paths.out, number: 1, out: file('first') };
  const receipt = await prepare(args);
  const { id, aliases, responses, manifest, digest } = original.assignments[0];
  assert.deepEqual(receipt, { number: 1, id, aliases, responses, manifest, digest });
  assert.deepEqual(readJson(file('first/receipt.json')), receipt);
  const files = work(args.out);
  assert.deepEqual([...files.keys()].sort(), manifest.map(([name]) => name));
  for (const [name, hash] of manifest) assert.equal(sha256(files.get(name)), hash);
  const successor = fs.readFileSync(args.review);

  fs.renameSync(file(index.runs[0]), file('moved-run'));
  index.runs[0] = 'moved-run';
  index.runs.reverse();
  index.cards.reverse();
  fs.writeFileSync(paths.materials, jsonBytes(index));
  assert.deepEqual(await define({ ...paths, out: file('again') }), original);
  for (const name of [...index.runs, ...index.cards, 'study', 'again']) fs.rmSync(file(name), { recursive: true });
  for (const name of [paths.review, paths.materials, paths.design]) fs.unlinkSync(name);
  const audit = file('relocated');
  fs.renameSync(paths.out, audit);
  const reopened = await openAudit(await historyOf(successor), audit);
  assert.equal(reopened.registration.digest, original.digest);
  assert.equal(reopened.finding.method, 'evaluation/1/' + original.digest);
  assert.equal(reopened.finding.target, 'B24');
  assert.equal(reopened.finding.interpretation, design.question);
  assert.ok(reopened.finding.reason.includes(design.beneficiary));
  assert.ok(reopened.finding.uncertainty.includes(design.limitations));
  assert.ok(reopened.finding.uncertainty.includes(design.contraryResult));
  for (const marker of [id, design.sets[0].damaged.reference, design.sets[0].defect]) {
    assert.ok(!JSON.stringify(reopened.finding).includes(marker));
  }
  const replay = { ...args, audit, review: audit + '/review.jsonl', out: file('second') };
  assert.deepEqual(await prepare(replay), receipt);
  assert.deepEqual(work(replay.out), files);
  assert.deepEqual(fs.readFileSync(replay.review), successor);
});

test('the bound review can end at a sparse position on a non-ASCII line without LF', async t => {
  const { paths, file, snapshot, design } = await scenario(t, { historical: true });
  const append = pos => {
    const entry = { ...snapshot.history.entries.at(-1), id: 'more', pos, reason: 'Un relevé vérifié.' };
    const bytes = Buffer.concat([snapshot.bytes, jsonBytes(entry).subarray(0, -1)]);
    fs.writeFileSync(paths.review, bytes);
    return bytes;
  };
  append(Number.MAX_SAFE_INTEGER);
  await assert.rejects(define(paths), /safe review position/);
  const pos = snapshot.prefix.pos + 12;
  const bytes = append(pos);
  const historical = await define(paths);
  assert.equal(historical.assignments.length, 0);
  assert.deepEqual(historical.prefix, { pos, length: bytes.length, sha256: sha256(bytes) });
  const successor = fs.readFileSync(file('audit/review.jsonl'));
  assert.deepEqual(successor.subarray(0, bytes.length + 1), Buffer.concat([bytes, Buffer.from('\n')]));
  const accepted = await historyOf(successor);
  const { finding } = await openAudit(accepted, paths.out);
  assert.equal(finding.pos, pos + 1);
  assert.equal(finding.id, design.id);
  assert.match(finding.proposal, /historical/i);
  const extended = await historyOf(Buffer.concat([successor, jsonBytes({ ...finding, id: 'next', pos: pos + 10 })]));
  assert.deepEqual((await openAudit(extended, paths.out)).registration, historical);
  await assert.rejects(openAudit(await historyOf(bytes), paths.out), /successor/i);
  const changed = Buffer.concat([bytes, Buffer.from('\n '), jsonBytes(finding)]);
  await assert.rejects(openAudit(await historyOf(changed), paths.out), /successor/i);
  fs.writeFileSync(file('audit/review.jsonl'), changed);
  await assert.rejects(openAudit(accepted, paths.out), /successor/i);
});

test('replay rejects changed private bytes, missing records, substitution and a resealed manifest', async t => {
  const { paths, file } = await scenario(t);
  const { digest, ...body } = await define(paths);
  const bytes = fs.readFileSync(file('audit/review.jsonl'));
  const snapshot = await historyOf(bytes);
  await assert.rejects(openAudit(await historyOf(Buffer.concat([Buffer.from(' '), bytes])), paths.out), /prefix/i);
  for (const [path, change] of [
    ['runs/1/outputs/answer.json', name => fs.appendFileSync(name, ' ')],
    ['runs/2/inputs/graph.json', name => fs.unlinkSync(name)],
    ['cards/1/card.json', name => fs.copyFileSync(file('audit/cards/2/card.json'), name)],
    ['cards/2/card.json', name => fs.appendFileSync(name, ' ')],
    ['runs/3/execution.json', name => fs.appendFileSync(name, ' ')],
    ['runs/2/review.jsonl', name => fs.writeFileSync(name, bytes)],
    ['study/review.jsonl', name => fs.writeFileSync(name, bytes)],
    ['study/benchmark.json', name => fs.unlinkSync(name)],
  ]) {
    const name = file('audit/' + path);
    const before = fs.readFileSync(name);
    change(name);
    await assert.rejects(openAudit(snapshot, paths.out), path);
    fs.writeFileSync(name, before);
  }
  body.assignments[0].manifest[0][1] = 'a'.repeat(64);
  const forged = seal(body);
  fs.writeFileSync(file('audit/evaluation.json'), jsonBytes(forged));
  const modified = Buffer.from(bytes.toString().replace('evaluation/1/' + digest, 'evaluation/1/' + forged.digest));
  fs.writeFileSync(file('audit/review.jsonl'), modified);
  await assert.rejects(openAudit(await historyOf(modified), paths.out), /reconstruction/i);
});

test('a later audit needs only the sealed prior declaration and its accepted finding', async t => {
  const { paths, file, design, index } = await scenario(t);
  const first = await define(paths);
  fs.mkdirSync(file('prior'));
  fs.copyFileSync(file('audit/evaluation.json'), file('prior/evaluation.json'));
  const next = { ...paths, review: file('audit/review.jsonl'), out: file('later') };
  fs.writeFileSync(paths.design, jsonBytes({ ...design, id: 'E26' }));
  fs.writeFileSync(paths.materials, jsonBytes({ ...index, priors: ['prior'] }));
  const second = await define(next);
  assert.deepEqual(second.priors, [first.digest]);
  assert.deepEqual(fs.readdirSync(file('later/priors/1')), ['evaluation.json']);
  fs.rmSync(file('prior'), { recursive: true });
  fs.rmSync(paths.out, { recursive: true });
  const accepted = await historyOf(fs.readFileSync(file('later/review.jsonl')));
  const reopened = await openAudit(accepted, next.out);
  assert.deepEqual(reopened.materials.priors, [first]);
  fs.appendFileSync(file('later/priors/1/evaluation.json'), ' ');
  await assert.rejects(openAudit(accepted, next.out), /digest/i);
});

test('only fresh disjoint destinations and safe assignment numbers may be published', async t => {
  const { paths, file, index } = await scenario(t);
  for (const dir of [paths.study, file(index.cards[0]), file(index.runs[0])]) {
    await assert.rejects(define({ ...paths, out: dir + '/nested' }), /overlap/);
  }
  const registration = await define(paths);
  const args = { review: file('audit/review.jsonl'), audit: paths.out, out: file('packet'), number: 1 };
  for (const number of [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1, registration.assignments.length + 1]) {
    await assert.rejects(prepare({ ...args, number }), /assignment/i);
  }
  fs.symlinkSync(paths.out, file('link'));
  for (const out of [file('audit/nested'), paths.study, file('link/nested')]) await assert.rejects(prepare({ ...args, out }));
  await assert.rejects(prepare({ ...args, audit: file('link') }), /symbolic link/i);
  for (const marker of ['evaluation.json', 'evaluation-result.json']) {
    const dir = file('containing-' + marker);
    fs.mkdirSync(dir);
    fs.writeFileSync(dir + '/' + marker, '{}');
    fs.copyFileSync(args.review, dir + '/review.jsonl');
    await assert.rejects(prepare({ ...args, review: dir + '/review.jsonl', out: dir + '/nested' }), /overlap/);
  }
  assert.equal(fs.existsSync(args.out), false);
});
