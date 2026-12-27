import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { corpusWorkspace, readStored } from '../../src/checks/workspace.js';
import { account } from '../../src/ledger/ledger.js';
import { readYamlDocs } from '../../src/tools/yaml.js';
import { handbookReader, load, member, ns } from './handbook.js';

const CLAIM = 'context.chthonios.org/claim';
const EVIDENCE = 'context.chthonios.org/evidence';
const LEDGER = 'handbook.md.3218befe.ledger.json';
const SOURCE = 'context.chthonios.org/source';

const snapshot = (change) => readSnapshot(handbookReader(change), ns);
function held() {
  const lists = load('lists.json');
  return {
    statements: lists[`context.chthonios.org/v1/${ns}/Statement`],
    resources: [...lists[`eval.chthonios.org/v1/${ns}/Corpus`], ...Object.values(load('records.json')).filter((r) => r?.metadata?.namespace === ns)],
  };
}
const segments = (files) => Object.entries(files).filter(([name]) => name.startsWith('claims/')).map(([name, text]) => [name, YAML.parse(text)]);
// Every segment's claims, skipped and gaps together.
const claimsIn = (files) => Object.fromEntries(['claims', 'skipped', 'gaps'].map((k) => [k, segments(files).flatMap(([, doc]) => doc[k])]));
const partKey = (part) => `bibo.chthonios.org/v1/${ns}/DocumentPart/${part}`;
const place = (stored, claim, source) => {
  for (const x of stored.statements) if (x.metadata.annotations[CLAIM] === claim) x.metadata.annotations[SOURCE] = source;
};
const states = (units) => units.map((u) => [u.id, u.state, u.reason]);

// Writes the files to a temporary folder and accounts for them as `check --ledger --complete` does.
function accounted(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
  }
  const claimFiles = fs.readdirSync(path.join(dir, 'claims')).map((file) => ({ file, doc: readYamlDocs(path.join(dir, 'claims', file))[0] }));
  return account({ sources: [{ name: 'handbook.md', bytes: fs.readFileSync(path.join(dir, 'source/handbook.md')) }], claimFiles, complete: true });
}

// The handbook with its ledger's units changed.
const withLedger = (change) => snapshot((files) => {
  const ledger = JSON.parse(files[LEDGER].toString('utf8'));
  change((prefix) => ledger.units.find((u) => u.id.startsWith(prefix + '-')));
  files[LEDGER] = Buffer.from(JSON.stringify(ledger));
});
const without = (stored, s, ...ids) => {
  s.statements = s.statements.filter((x) => !ids.includes(x.claim));
  return { ...stored, statements: stored.statements.filter((x) => !ids.includes(x.metadata.annotations[CLAIM])) };
};

test('the rebuilt handbook gives its ledger back', async (t) => {
  const s = await snapshot();
  const r = accounted(t, corpusWorkspace(s, held()).files);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(states(r.ledgers[0].units), states(s.members[0].ledger.units));
});

test('each document part is one segment, and together they cover the source', async () => {
  const { files } = corpusWorkspace(await snapshot(), held());
  assert.deepEqual(segments(files).map(([name, doc]) => [name, doc.source, ...doc.units]), [
    [`claims/${member}.s01.yaml`, 'handbook.md', 'u1-2b95', 'u5-fe1a'],
    [`claims/${member}.s02.yaml`, 'handbook.md', 'u6-de25', 'u16-7db2'],
    [`claims/${member}.s03.yaml`, 'handbook.md', 'u17-9311', 'u22-c7e7'],
    [`claims/${member}.s04.yaml`, 'handbook.md', 'u23-6ad6', 'u26-bbd4'],
    [`claims/${member}.s05.yaml`, 'handbook.md', 'u27-b74b', 'u29-e08f'],
  ]);
  const holding = (id) => segments(files).filter(([, doc]) => doc.claims.some((c) => c.id === id)).map(([name]) => name);
  assert.deepEqual(holding('s01-c02'), [`claims/${member}.s01.yaml`]); // it has no Statements
  assert.deepEqual(segments(files)[3][1].gaps.map((g) => g.units), [['u25-55e0']]);
});

test('Statements whose source is the member form a segment of their own', async (t) => {
  const stored = held();
  for (const id of ['s05-c01', 's05-c02', 's05-c03']) place(stored, id, `bibo.chthonios.org/v1/${ns}/Manual/${member}`);
  const { files } = corpusWorkspace(await snapshot(), stored);
  assert.deepEqual(segments(files).at(-1)[1].claims.map((c) => c.id), ['s05-c01', 's05-c02', 's05-c03']);
  assert.equal(segments(files).at(-1)[0], `claims/${member}.yaml`);
  assert.deepEqual(accounted(t, files).errors, []);
});

test('parts that interleave are refused by name', async () => {
  const s = await snapshot();
  const apart = held();
  place(apart, 's02-c01', partKey('s03')); // u6, before the rest of s02
  assert.throws(() => corpusWorkspace(s, apart), /supplier-handbook.*s02.*s03|supplier-handbook.*s03.*s02/);
  const split = held();
  split.statements.find((x) => x.metadata.annotations[CLAIM] === 's02-c01').metadata.annotations[SOURCE] = partKey('s01');
  assert.throws(() => corpusWorkspace(s, split), /s01.*s02|s02.*s01/); // one claim in two parts
});

test('a claim is rebuilt from its unit and its Statements', async () => {
  const s = await snapshot();
  const { claims, gaps } = claimsIn(corpusWorkspace(s, held()).files);
  const c = claims.find((x) => x.id === 's02-c04');
  assert.equal(c.unit, 'u10-afc2');
  assert.deepEqual(c.context, ['u9-33de', 'u15-4783']);
  assert.equal(c.status, 'accepted');
  assert.equal(c.note, 'rebuilt from the Chthonios server');
  assert.deepEqual(c.statements, s.statements.filter((x) => x.claim === 's02-c04').map((x) => x.name));
  const text = load('written.json');
  assert.ok(JSON.stringify(text).includes(JSON.stringify(c.text.split('; ').join('\n')).slice(1, -1)), c.text);
  assert.deepEqual(gaps.map((g) => g.units), [['u20-998e'], ['u25-55e0']]);
});

test('deferred, rejected and skipped claims give their units back', async (t) => {
  const s = await withLedger((unit) => {
    Object.assign(unit('u6'), { state: 'gap', reason: 'unclear; claim s02-c01 is deferred' });
    Object.assign(unit('u7'), { state: 'gap', reason: 'rejected: s02-c02' });
    Object.assign(unit('u5'), { citedBy: ['s02-c01', 's02-c03'] }); // a rejected claim cites nothing
    Object.assign(unit('u24'), { state: 'skipped', reason: 'an example' });
    Object.assign(unit('u11'), { state: 'skipped', reason: 'out of scope' }); // two claims
  });
  const stored = without(held(), s, 's02-c01', 's02-c02', 's04-c02', 's02-c05', 's02-c06');
  const { files } = corpusWorkspace(s, stored);
  const doc = claimsIn(files);
  const status = Object.fromEntries(doc.claims.map((c) => [c.id, c.status]));
  assert.deepEqual(['s02-c01', 's02-c02', 's04-c02', 's02-c05'].map((id) => status[id]), ['deferred', 'rejected', 'skipped', 'skipped']);
  assert.equal(doc.claims.find((c) => c.id === 's04-c02').note, 'an example');
  const r = accounted(t, files);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(states(r.ledgers[0].units), states(s.members[0].ledger.units));
});

test('the source and the ledger are the stored bytes', async () => {
  const { files } = corpusWorkspace(await snapshot(), held());
  const stored = load('files.json');
  assert.equal(Buffer.from(files['source/handbook.md']).toString('base64'), stored['handbook.md']);
  assert.equal(Buffer.from(files[`ledger/${LEDGER}`]).toString('base64'), stored[LEDGER]);
});

test('no verdict is written', async () => {
  const stored = held();
  for (const kind of ['Verdict', 'CorpusAssessment', 'CorpusGap']) {
    stored.resources.push({ apiVersion: 'eval.chthonios.org/v1', kind, metadata: { namespace: ns, name: 'a' }, spec: {} });
  }
  const { files } = corpusWorkspace(await snapshot(), stored);
  for (const [name, data] of Object.entries(files)) assert.doesNotMatch(Buffer.from(data).toString('utf8'), /kind: (Verdict|CorpusAssessment|CorpusGap)\b/, name);
  assert.match(files['resources.yaml'], /kind: Corpus\b/);
});

test('what the server adds is left out', async () => {
  const { files } = corpusWorkspace(await snapshot(), held());
  assert.match(files['statements.yaml'], /context\.chthonios\.org\/claim/);
  assert.match(files['statements.yaml'], /context\.chthonios\.org\/evidence/);
  assert.doesNotMatch(files['statements.yaml'], /iac\.chthonios\.org\//);
  assert.doesNotMatch(files['resources.yaml'], /iac\.chthonios\.org\//);
});

test("evidence that isn't in the claim's unit gives way to one that is", async (t) => {
  const s = await snapshot();
  const stored = held();
  const first = s.statements.find((x) => x.claim === 's02-c04').name;
  stored.statements.find((x) => x.metadata.name === first).metadata.annotations[EVIDENCE] = 'It replaces the 2023 edition.';
  const { files } = corpusWorkspace(s, stored);
  assert.notEqual(claimsIn(files).claims.find((c) => c.id === 's02-c04').evidence, 'It replaces the 2023 edition.');
  assert.deepEqual(accounted(t, files).errors, []);
});

test('the same snapshot gives the same files', async () => {
  const s = await snapshot();
  const stored = held();
  const turned = { statements: [...stored.statements].reverse(), resources: [...stored.resources].reverse() };
  assert.deepEqual(corpusWorkspace(s, stored), corpusWorkspace(s, turned));
});

test("a unit's whole text, given as evidence, leaves out a comment in the source", async (t) => {
  const { files: before } = corpusWorkspace(await snapshot(), held());
  const s = await snapshot((files) => {
    const text = files['handbook.md'].toString('utf8');
    const bytes = Buffer.from(text.replace('notify the Trust', 'notify <!-- who? --> the Trust'));
    assert.notEqual(bytes.toString('utf8'), text);
    const { ledgers: [ledger] } = account({ sources: [{ name: 'handbook.md', bytes }], claimFiles: segments(before).map(([file, doc]) => ({ file, doc })) });
    files['handbook.md'] = bytes;
    files[`handbook.md.${ledger.source.sha256.slice(0, 8)}.ledger.json`] = Buffer.from(JSON.stringify(ledger));
  });
  const { files } = corpusWorkspace(s, without(held(), s, 's02-c01'));
  assert.equal(claimsIn(files).claims.find((c) => c.id === 's02-c01').evidence, 'notify the Trust within 2 days');
  assert.deepEqual(accounted(t, files).errors, []);
});

test("what is read holds each resource a Statement or another resource names, so that check can resolve it offline", async () => {
  const reader = handbookReader();
  const scheme = { apiVersion: 'skos.chthonios.org/v1', kind: 'ConceptScheme', metadata: { namespace: ns, name: 'handbook-concepts' }, spec: {} };
  const asked = [];
  const stored = await readStored({
    ...reader,
    read(api, at, kind, name) {
      asked.push([api, at, kind, name].join('/').toLowerCase());
      return kind === 'ConceptScheme' ? scheme : reader.read(api, at, kind, name);
    },
  }, await snapshot());
  const names = stored.resources.map((r) => `${r.kind}/${r.metadata.name}`);
  // the member, a subject, a source, a predicate and a Concept's scheme
  for (const n of ['Manual/supplier-handbook', 'Thing/amara-osei', 'DocumentPart/s03', 'ObjectProperty/currency', 'ConceptScheme/handbook-concepts']) assert.ok(names.includes(n), n);
  assert.ok(asked.includes(`prov.chthonios.org/v1/${ns}/entity/g-supplier-handbook`)); // the graph, which the fixture lacks
  assert.ok(asked.includes(`eval.chthonios.org/v1/${ns}/corpus/corpus-supplier-handbook`));
  assert.equal(new Set(asked).size, asked.length);
  assert.ok(asked.every((k) => k.split('/')[2] === ns));
});

test("an earlier corpus's Statements are left out, and a current one's status is kept", async () => {
  const reader = handbookReader();
  const context = 'context.chthonios.org/v1';
  const statement = (name, annotations, spec = {}) => ({ apiVersion: context, kind: 'Statement', metadata: { namespace: ns, name, annotations }, spec });
  const status = (name) => statement(`${name}-status`, {}, {
    subject: { apiVersion: context, namespace: ns, kind: 'Statement', name },
    predicate: { apiVersion: 'owl.chthonios.org/v1', namespace: 'context', kind: 'ObjectProperty', name: 'status' },
  });
  const current = held().statements[0].metadata.name;
  const old = { apiVersion: 'bibo.chthonios.org/v1', kind: 'DocumentPart', metadata: { namespace: ns, name: 'old-s01' },
    spec: { dcterms: { isPartOf: { apiVersion: 'bibo.chthonios.org/v1', namespace: ns, kind: 'Manual', name: 'supplier-handbook-2023' } } } };
  const added = [statement('old-fact', { [CLAIM]: 'old-c01', [EVIDENCE]: 'old', [SOURCE]: partKey('old-s01') }), status('old-fact'), status(current), statement('unclaimed', {})];
  const both = {
    ...reader,
    async list(api, at, kind) { return [...await reader.list(api, at, kind), ...(kind === 'Statement' ? added : [])]; },
    async read(api, at, kind, name) { return name === 'old-s01' ? old : reader.read(api, at, kind, name); },
  };
  const s = await readSnapshot(both, ns);
  const { files } = corpusWorkspace(s, await readStored(both, s));
  const names = YAML.parseAllDocuments(files['statements.yaml']).map((d) => d.toJS().metadata.name);
  assert.deepEqual(names.sort(), [...s.statements.map((x) => x.name), `${current}-status`].sort());
});
