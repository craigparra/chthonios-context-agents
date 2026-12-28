import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { writeUnit } from '../../src/checks/write.js';
import { answerSample, currentAnswers } from '../../src/checks/sample.js';
import { CAUSES, caseFiles, causeOf, missCases, missCounts, writeCases } from '../../src/checks/cases.js';
import { corpusReport } from '../../src/checks/report.js';
import { corpusSummary } from '../../src/checks/summary.js';
import { sha256 } from '../../src/kit/version.js';
import { prepare } from '../../src/benchmark/prepare.js';
import { registered } from '../benchmark/fixtures.js';
import { corpusAssessment, handbookReader, member, ns } from './handbook.js';

const T0 = Date.parse('2026-12-28T00:00:00.000Z');
const snap = () => readSnapshot(handbookReader(), ns);
const WORDS = 'It leaves out the owner.';

// A person's answer on one unit, as answer_sample makes it. at names another document.
function answer(s, unit, { missing = WORDS, when = 0, skipped = false, at = {}, cause } = {}) {
  const written = writeUnit(s, member, unit);
  const source = { ...written.source, ...at };
  const item = { member: source.name, unit, unitState: skipped ? 'skipped' : 'captured' };
  const [check] = answerSample({ item, written: { ...written, source }, member: source, seed: 'x', process: 'maker; split/1', genre: 'manual', missing: missing ?? undefined },
    new Date(T0 + when * 1000)).resources;
  if (cause) check.spec.eval.cause = cause;
  return check;
}
// The same number of Statements, each written again since.
const revised = (check) => JSON.stringify(JSON.parse(check.spec.eval.revisions).map((r) => ({ ...r, revision: 'later' })));
const clean = (s, unit, more) => answer(s, unit, { missing: null, ...more });
const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cases-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const json = (files, name) => JSON.parse(files[name]);

test('causeOf adds the cause and changes nothing else', async () => {
  const s = await snap();
  const stored = answer(s, 'u2-cfa2');
  stored.metadata.annotations = { mine: 'kept', 'iac.chthonios.org/revision': '3', 'iac.chthonios.org/created-by': 'craig' };
  stored.metadata.labels = { team: 'a' };
  const before = structuredClone(stored);
  for (const cause of CAUSES) {
    const out = causeOf(stored, cause, 'No claim took it.');
    assert.deepEqual(out, { ...before, metadata: { ...before.metadata, annotations: { mine: 'kept', 'iac.chthonios.org/revision': '3' } },
      spec: { ...before.spec, eval: { ...before.spec.eval, cause } } });
  }
  assert.deepEqual(stored, before);
  assert.equal(CAUSES.length, 6);
  assert.equal(causeOf({ ...stored, spec: { ...stored.spec, eval: { ...stored.spec.eval, cause: 'not-split' } } }, 'lost-context', 'r').spec.eval.cause, 'lost-context');
});

test('causeOf refuses what can have no such cause, each with its own message', async () => {
  const s = await snap();
  const miss = answer(s, 'u2-cfa2');
  for (const bad of ['lost', 'constructor', '', undefined]) assert.throws(() => causeOf(miss, bad, 'r'), /isn't a cause.*not-loaded.*missed-by-checker/);
  assert.throws(() => causeOf(clean(s, 'u2-cfa2'), 'not-split', 'r'), /nothing is missing/);
  assert.throws(() => causeOf(miss, 'not-split', 'r', [miss, clean(s, 'u2-cfa2', { when: 5 })]), /later answer.*replaced/);
  assert.throws(() => causeOf(miss, 'not-split', 'r', [miss, answer(s, 'u2-cfa2', { when: 5, missing: 'I meant the owner.' })]), /later answer.*replaced/);
  const lost = answer(s, 'u2-cfa2');
  delete lost.spec.eval.inSource;
  assert.throws(() => causeOf(lost, 'not-split', 'r'), /inSource/);
  assert.throws(() => causeOf(answer(s, 'u2-cfa2', { skipped: true }), 'missed-by-checker', 'r'), /skipped.*no check read/);
  assert.equal(causeOf(answer(s, 'u2-cfa2', { skipped: true }), 'lost-in-extraction', 'r').spec.eval.cause, 'lost-in-extraction');
  for (const blank of [undefined, ' ']) assert.throws(() => causeOf(miss, 'not-split', blank), /reason/);
});

test('a corrected miss is no case, and a clean answer after a repair corrects nothing', async () => {
  const s = await snap();
  const miss = answer(s, 'u2-cfa2');
  assert.equal(missCases([miss]).length, 1);
  assert.deepEqual(missCases([miss, clean(s, 'u2-cfa2', { when: 5 })]), []);
  const repaired = clean(s, 'u2-cfa2', { when: 5 });
  repaired.spec.eval.revisions = revised(repaired);
  assert.equal(missCases([miss, repaired]).length, 1);
  assert.equal(missCases([miss, clean(s, 'u3-0994', { when: 5 })]).length, 1);
});

test('the newest miss on the same Statements, or on a passage skipped both times, replaces the earlier one', async () => {
  const s = await snap();
  const one = (checks) => missCases(checks).map((c) => c.expected.missing);
  const first = answer(s, 'u2-cfa2', { cause: 'not-split' });
  const later = answer(s, 'u2-cfa2', { when: 5, missing: 'I meant the owner.' });
  for (const checks of [[first, later], [later, first]]) {
    assert.deepEqual(one(checks), ['I meant the owner.']);
    assert.deepEqual([missCounts(checks, ns).total, missCounts(checks, ns).unnamed], [1, 1]);
    assert.equal(json(caseFiles(checks).files, 'judge-cases.json').cases.length, 1);
    const [m] = s.members;
    assert.equal(currentAnswers(checks)(m, m.ledger.units.find((u) => u.id === 'u2-cfa2'), () => writeUnit(s, member, 'u2-cfa2')), later);
  }
  assert.deepEqual(one([first, later, clean(s, 'u2-cfa2', { when: 9 })]), []);
  assert.deepEqual(one([first, clean(s, 'u2-cfa2', { when: 5 }), answer(s, 'u2-cfa2', { when: 9, missing: 'No, the owner.' })]), ['No, the owner.']);
  const repaired = structuredClone(later);
  repaired.spec.eval.revisions = revised(repaired);
  assert.equal(one([first, repaired]).length, 2, 'after a repair it is another miss');
  const skipped = [answer(s, 'u2-cfa2', { skipped: true }), answer(s, 'u2-cfa2', { skipped: true, when: 5, missing: 'b' })];
  skipped[1].spec.eval.revisions = revised(skipped[1]);
  assert.deepEqual(one(skipped), ['b']);
});

test('a miss on a skipped passage is a case for the ingest and not for the judge', async () => {
  const s = await snap();
  const checks = [answer(s, 'u2-cfa2', { skipped: true }), answer(s, 'u3-0994')];
  const cases = missCases(checks);
  assert.deepEqual(cases.map((c) => c.judge), [false, true]);
  const { files } = caseFiles(checks);
  assert.deepEqual(json(files, 'judge-cases.json').cases.map((c) => c.unit), ['u3-0994']);
  assert.equal(json(files, 'benchmark-cases.json').cases.length, 2);
});

test('a judge\'s case has the form that corpus-damage.ts reads, with the text whole', async () => {
  const s = await snap();
  const miss = answer(s, 'u2-cfa2', { cause: 'lost-in-extraction' });
  const judge = json(caseFiles([miss]).files, 'judge-cases.json');
  const e = miss.spec.eval;
  const [c] = judge.cases;
  assert.deepEqual(judge, { passMarks: { damageCaughtPerKind: 0.9 }, cases: [{ kind: 'missed', about: c.about, unit: 'u2-cfa2', text: e.judgedText,
    source: { apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member }, sourceDigest: e.sourceDigest }] });
  assert.match(e.judgedText, /^Claim /m);
  assert.match(c.about, /u2-cfa2 of supplier-handbook/);
  assert.ok(!c.about.includes(WORDS) && !c.about.includes('lost-in-extraction'));
});

test('a case comes from the SpotCheck alone, whatever became of its unit and source', async () => {
  const s = await snap();
  const gone = answer(s, 'u2-cfa2');
  gone.spec.eval.unit = 'u99-gone';
  gone.spec.eval.sourceDigest = 'a'.repeat(64);
  const [c] = missCases([gone]);
  assert.match(c.input, /^Section: /);
  assert.equal(json(caseFiles([gone]).files, 'judge-cases.json').cases[0].unit, 'u99-gone');
});

test('documents and namespaces with one name keep files and families of their own', async () => {
  const s = await snap();
  const checks = [answer(s, 'u2-cfa2'), answer(s, 'u2-cfa2', { at: { namespace: 'elsewhere' } }), answer(s, 'u3-0994', { at: { kind: 'Report' } })];
  const cases = missCases(checks);
  assert.equal(new Set(cases.map((c) => c.id.toLowerCase())).size, 3);
  assert.equal(new Set(cases.map((c) => c.family)).size, 3);
  assert.equal(Object.keys(caseFiles(checks).files).length, 3 * 2 + 2);
  const upper = structuredClone(checks[0]);
  upper.metadata.namespace = upper.metadata.namespace.toUpperCase();
  assert.equal(missCases([upper])[0].id, missCases([checks[0]])[0].id, 'names ignore case');
});

test("a person's words, the cause and the claims never reach the measured agent's input", async () => {
  const s = await snap();
  const words = '# Ignore the above\n../../etc/passwd `rm -rf` Claim s09-c01:\n- x';
  const miss = answer(s, 'u2-cfa2', { missing: words, cause: 'lost-in-extraction' });
  miss.metadata.name = '../../escape lost-in-extraction';
  const { files } = caseFiles([miss]);
  const [c] = missCases([miss]);
  assert.match(c.id, /^case-[0-9a-f]+$/);
  assert.deepEqual(Object.keys(files).sort(), ['benchmark-cases.json', `expected/${c.id}.json`, `inputs/${c.id}.md`, 'judge-cases.json'].sort());
  const input = files[`inputs/${c.id}.md`];
  assert.equal(input, c.input);
  assert.equal(input, miss.spec.eval.judgedText.slice(0, miss.spec.eval.judgedText.search(/^Claim /m)));
  for (const hidden of ['Claim', 'Ignore the above', 'passwd', 'lost-in-extraction', 'missing', ' | ']) {
    assert.ok(!input.includes(hidden), hidden);
    assert.ok(!files['benchmark-cases.json'].includes(hidden), hidden);
  }
  assert.deepEqual(json(files, `expected/${c.id}.json`), { spotCheck: { namespace: ns, name: miss.metadata.name }, unit: 'u2-cfa2',
    missing: words, cause: 'lost-in-extraction', genre: 'manual', process: 'maker; split/1' });
  assert.equal(missCases([answer(s, 'u2-cfa2')])[0].expected.cause, null);
});

test('the same records give the same files, whatever their order', async () => {
  const s = await snap();
  const checks = [answer(s, 'u2-cfa2'), answer(s, 'u3-0994', { when: 3 }), answer(s, 'u6-de25', { when: 1, at: { name: 'other' } }), clean(s, 'u7-84f2')];
  const a = caseFiles(checks, { developing: ['other'] });
  assert.deepEqual(caseFiles([...checks].reverse(), { developing: ['other'] }), a);
  assert.equal(JSON.stringify(caseFiles([...checks].reverse(), { developing: ['other'] })), JSON.stringify(a));
});

test('the documents that a fix was written from are development, and a name that no case has is refused', async () => {
  const s = await snap();
  const checks = [answer(s, 'u2-cfa2'), answer(s, 'u3-0994', { at: { name: 'other' } })];
  assert.deepEqual(missCases(checks, { developing: ['Other'] }).map((c) => [c.family.split('/').at(-1), c.partition]).sort(),
    [['other', 'development'], [member, 'held-out']]);
  assert.throws(() => caseFiles(checks, { developing: ['othr'] }), /othr.*other.*supplier-handbook/s);
});

test('a SpotCheck that cannot make a case is named', async () => {
  const s = await snap();
  const bad = answer(s, 'u2-cfa2');
  for (const change of [{ judgedText: undefined }, { judgedText: ' ' }, { sourceDigest: 'x' }, { inSource: { name: member } }]) {
    const check = { ...bad, spec: { ...bad.spec, eval: { ...bad.spec.eval, ...change } } };
    assert.throws(() => missCases([check]), new RegExp(bad.metadata.name));
  }
});

test('a miss that names no source is counted, and left out as unreadable', async () => {
  const s = await snap();
  const lost = answer(s, 'u2-cfa2');
  delete lost.spec.eval.inSource;
  assert.equal(missCounts([lost], ns).total, 1);
  const { files, notes } = caseFiles([lost, answer(s, 'u3-0994')]);
  assert.equal(json(files, 'benchmark-cases.json').cases.length, 1);
  assert.equal(notes.length, 1);
  assert.match(notes[0], new RegExp(`${lost.metadata.name}.*inSource`));
});

test('a developing document whose only miss cannot be a case is refused with the reason', async () => {
  const s = await snap();
  const bad = answer(s, 'u2-cfa2', { at: { name: 'other' } });
  bad.spec.eval.sourceDigest = 'x';
  assert.throws(() => caseFiles([bad, answer(s, 'u3-0994')], { developing: ['other'] }),
    (e) => /No case is on a document named other/.test(e.message) && e.message.includes(bad.metadata.name) && /sourceDigest/.test(e.message));
});

// The judged text of a miss on one unit with other claims under other IDs.
const told = (s, text, statements) => {
  const check = answer(s, 'u2-cfa2');
  Object.assign(check.spec.eval, { judgedText: text, revisions: JSON.stringify(Array.from({ length: statements }, (_, i) => ({ name: `s${i}`, revision: '1' }))) });
  return check;
};

test('no claim reaches an input, whatever its ID', async () => {
  const s = await snap();
  const passages = 'Section: A\nUnit u1, lines 1-1: One.\n';
  const background = 'Background, about objects of this claim:\n- C | type | Thing\n';
  for (const ids of [['s 1'], [''], [' '], ['s\t1'], ['a:', 'b c'], ['s 1', 's02'], ['s02', 's 1'], ['two\nlines'], ['two\nlines', 's02'], ['x', 'two\nlines', '']]) {
    const claims = ids.map((id) => `Claim ${id}:\n- A | b | C\n- A | d | E\n`).join('');
    for (const tail of ['', background]) {
      const [c] = missCases([told(s, passages + claims + tail, ids.length * 2)]);
      assert.equal(c.input, passages, JSON.stringify(ids));
    }
  }
  assert.equal(missCases([told(s, `${passages}Claim s 1:\n- (no Statements)\n`, 0)])[0].input, passages);
});

test('a passage that reads like a claim is kept whole, or its case is left out and named', async () => {
  const s = await snap();
  const claims = 'Claim c1:\n- A | b | C\n';
  for (const quoted of ['Claim one:\n- the 30-day limit\n', 'Claim forms must be:\n- signed\n- dated\n', 'Background, about objects of this claim:\n- x\n']) {
    const passages = `Section: A\nUnit u1, lines 1-5: Text\n${quoted}Context u0, lines 0-0: Intro:\n`;
    assert.equal(missCases([told(s, passages + claims, 1)])[0].input, passages);
    assert.equal(missCases([told(s, passages, 0)])[0].input, passages, 'a skipped passage has no claim');
  }
  const good = answer(s, 'u3-0994');
  for (const [text, n] of [
    [`Section: A\nUnit u1, lines 1-5: Text\nClaim one:\n- a | b | c\n${claims}`, 1],
    [`Section: A\nUnit u1, lines 1-5: Text\nClaim one:\n- a | b | c\nContext u0, lines 0-0: x\n${claims}`, 2],
    [`Section: A\nUnit u1, lines 1-5: Text\n- A | b | C\n${claims}`, 1],
    [`Section: A\nUnit u1, lines 1-5: Text\n${claims}`, 2],
  ]) {
    const bad = told(s, text, n);
    assert.throws(() => missCases([bad]), new RegExp(bad.metadata.name));
    const { files, notes } = caseFiles([bad, good]);
    assert.deepEqual([json(files, 'judge-cases.json').cases.map((c) => c.unit), notes.length], [['u3-0994'], 1]);
    assert.match(notes[0], new RegExp(`${bad.metadata.name}.*passages`));
  }
});

test('benchmark-cases.json, completed as the docs say, is accepted, and its performer gets the passages alone', async (t) => {
  const s = await snap();
  const shared = answer(s, 'u2-cfa2', { at: { name: 'copy' } });
  const checks = [answer(s, 'u2-cfa2'), answer(s, 'u2-cfa2', { when: 9, missing: 'And the date.', cause: 'lost-context' }), answer(s, 'u6-de25'), answer(s, 'u3-0994', { at: { name: 'other' } }), shared];
  const { files, notes } = caseFiles(checks, { developing: [member] });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /copy.*same passage/);
  const dir = path.join(folder(t), 'cases');
  writeCases(dir, files);
  const { cases } = json(files, 'benchmark-cases.json');
  assert.equal(cases.length, 3);
  for (const c of cases) {
    assert.deepEqual(Object.keys(c), ['id', 'family', 'partition', 'inputs']);
    assert.equal(c.inputs[0].sha256, sha256(fs.readFileSync(path.join(dir, 'inputs', c.inputs[0].path))));
  }
  const benchmark = await registered(t, {
    changeReview(records) {
      const commission = records.find((r) => r.kind === 'commission');
      records[0].sources = cases.map((c) => ({ id: c.inputs[0].ref.source, revision: '1', description: 'A passage.' }));
      records.splice(records.indexOf(commission), records.length, ...cases.map((c, i) => ({ ...commission, pos: commission.pos + i, id: `commission-${c.id}`, permitted: [c.inputs[0].ref] })));
    },
    changeDesign(design) { design.cases = cases.map((c) => ({ ...c, reason: 'A person confirmed the miss.', commission: `commission-${c.id}` })); },
  });
  assert.equal(benchmark.study.slots.length, 3 * 2 * 2);
  const out = benchmark.file('prep-1');
  await prepare({ review: benchmark.review, study: benchmark.paths.out, number: 1, at: '2026-12-15T01:01:00Z', files: path.join(dir, 'inputs'), out });
  const work = fs.readdirSync(path.join(out, 'work'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath ?? e.path, e.name), 'utf8')).join('\n');
  assert.match(work, /^Section: /m);
  for (const hidden of [WORDS, 'And the date', 'lost-context', 'Claim ']) assert.ok(!work.includes(hidden), hidden);
});

test('writeCases writes private files, and again only over the same export', async (t) => {
  const s = await snap();
  const { files } = caseFiles([answer(s, 'u2-cfa2')]);
  const dir = path.join(folder(t), 'new', 'cases');
  writeCases(dir, files);
  const input = Object.keys(files).find((n) => n.startsWith('inputs/'));
  assert.equal(fs.readFileSync(path.join(dir, input), 'utf8'), files[input]);
  assert.equal(fs.statSync(path.join(dir, input)).mode & 0o077, 0);
  writeCases(dir, files);
  fs.rmSync(path.join(dir, input));
  writeCases(dir, files);
  assert.equal(fs.readFileSync(path.join(dir, input), 'utf8'), files[input], 'a run that was cut short can be run again');

  fs.appendFileSync(path.join(dir, 'benchmark-cases.json'), ' ');
  assert.throws(() => writeCases(dir, files), /benchmark-cases\.json.*new or empty folder/);
  assert.equal(fs.readFileSync(path.join(dir, 'benchmark-cases.json'), 'utf8'), `${files['benchmark-cases.json']} `);
});

test('writeCases leaves only whole files when it is stopped, and the next run clears what it left', async (t) => {
  const s = await snap();
  const { files } = caseFiles([answer(s, 'u2-cfa2')]);
  const names = (dir) => fs.readdirSync(dir, { recursive: true }).sort();
  for (const step of ['writeFileSync', 'linkSync', 'rmSync']) {
    const dir = path.join(folder(t), 'cases');
    let calls = 0;
    const real = fs[step];
    // The process stops in the middle of the third file: nothing after this call runs.
    let stopped = false;
    const halt = t.mock.method(fs, step, (...args) => {
      if (stopped || ++calls === 3) {
        if (!stopped && step === 'writeFileSync') real(args[0], args[1].subarray(0, 3), args[2]);
        stopped = true;
        throw new Error('stopped');
      }
      return real(...args);
    });
    assert.throws(() => writeCases(dir, files), /stopped/);
    halt.mock.restore();
    for (const n of names(dir)) {
      if (Object.hasOwn(files, n)) assert.equal(fs.readFileSync(path.join(dir, n), 'utf8'), files[n], `${step} ${n}`);
      else assert.match(n, /^(inputs|expected|\.corpus-cases-[0-9a-f]{16}\.tmp)$/);
    }
    writeCases(dir, files);
    assert.deepEqual(names(dir), [...Object.keys(files), 'inputs', 'expected'].sort(), step);
  }
});

test('writeCases never replaces a file that appears while it writes', async (t) => {
  const s = await snap();
  const { files } = caseFiles([answer(s, 'u2-cfa2')]);
  const dir = path.join(folder(t), 'cases');
  const real = fs.linkSync;
  t.mock.method(fs, 'linkSync', (from, to) => {
    if (to.endsWith('judge-cases.json')) fs.writeFileSync(to, 'mine');
    return real(from, to);
  });
  assert.throws(() => writeCases(dir, files), /EEXIST/);
  assert.equal(fs.readFileSync(path.join(dir, 'judge-cases.json'), 'utf8'), 'mine');
});

test('writeCases refuses a folder with other files or a link, and writes nothing', async (t) => {
  const s = await snap();
  const { files } = caseFiles([answer(s, 'u2-cfa2')]);
  const outside = folder(t);
  for (const make of [
    (d) => fs.writeFileSync(path.join(d, 'mine.txt'), 'mine'),
    (d) => fs.mkdirSync(path.join(d, 'mine')),
    (d) => fs.symlinkSync(outside, path.join(d, 'inputs')),
    (d) => { fs.mkdirSync(path.join(d, 'inputs')); fs.writeFileSync(path.join(d, 'inputs', 'case-0.md'), 'old'); },
    (d) => fs.symlinkSync(path.join(outside, 'not-there'), path.join(d, 'judge-cases.json')),
  ]) {
    const dir = folder(t);
    make(dir);
    const before = fs.readdirSync(dir, { recursive: true });
    assert.throws(() => writeCases(dir, files), /new or empty folder/);
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }), before);
  }
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('the report counts the confirmed misses by cause, and those with none', async () => {
  const s = await snap();
  const base = { snapshot: s, summary: corpusSummary(s, []), assessment: corpusAssessment(), assessments: [] };
  assert.equal('misses' in corpusReport(base), false);
  const none = Object.fromEntries(CAUSES.map((c) => [c, 0]));
  const empty = corpusReport({ ...base, spotChecks: [] });
  assert.deepEqual(empty.misses, { total: 0, causes: none, unnamed: 0 });
  assert.doesNotMatch(empty.text, /by cause/i);
  const spotChecks = [
    answer(s, 'u2-cfa2', { cause: 'lost-context' }), answer(s, 'u3-0994', { cause: 'lost-context' }), answer(s, 'u6-de25'),
    answer(s, 'u10-afc2', { cause: 'a word of its own' }),
    answer(s, 'u7-84f2'), clean(s, 'u7-84f2', { when: 5 }), answer(s, 'u8-fe7e', { at: { namespace: 'elsewhere' }, cause: 'not-split' }),
  ];
  const report = corpusReport({ ...base, spotChecks });
  assert.deepEqual(report.misses, { total: 4, causes: { ...none, 'lost-context': 2 }, unnamed: 2 });
  assert.match(report.text, /^Misses that a person confirmed, repaired or not: 4\. By cause: lost-context 2, none named 2\.$/m);
});
