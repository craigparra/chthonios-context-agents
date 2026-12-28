import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { key, refs, strings } from './snapshot.js';
import { confirmedMisses } from './sample.js';
import { clean } from './workspace.js';
import { casePassages } from './write.js';

// A miss is a SpotCheck by which a person says that something is missing from a passage. This names its cause, and turns
// misses into test cases: files that a judge or an ingest is measured on. A case comes from the SpotCheck alone, so it
// outlives its unit and its source. The same stored records always give the same files.

// In the order they are tried: the first that fits is the cause. eval/index.md in chthonios-context gives their meanings.
export const CAUSES = ['not-loaded', 'not-split', 'lost-in-extraction', 'lost-context', 'lost-in-modelling', 'missed-by-checker'];

const REVISION = 'iac.chthonios.org/revision';
const TEMPORARY = /^\.corpus-cases-[0-9a-f]{16}\.tmp$/;
const DAMAGE_CAUGHT = 0.9; // the pass mark of the judge's other case files

const lc = (x) => String(x ?? '').toLowerCase();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const json = (value) => JSON.stringify(value, null, 1) + '\n';
// The Chthonios server checks a SpotCheck only when it is first stored, so a stored cause can be any word.
const causeNamed = (check) => (CAUSES.includes(check.spec.eval.cause) ? check.spec.eval.cause : undefined);

// The SpotCheck to store, with its cause and everything else as it was read. It keeps the revision it was read with, so
// that the server refuses it when something has changed it since. The reason isn't stored. spotChecks are the stored
// ones: without them, a miss that a later answer replaced can't be refused.
export function causeOf(spotCheck, cause, reason, spotChecks = []) {
  const { name, annotations } = spotCheck.metadata;
  const e = spotCheck.spec.eval;
  if (!CAUSES.includes(cause)) throw new Error(`${JSON.stringify(cause) ?? 'Nothing'} isn't a cause. Give the first of these that fits: ${CAUSES.join(', ')}`);
  if (e.answer !== 'missing') throw new Error(`${name} says that nothing is missing, so it has no cause`);
  if (!refs(e.inSource).length) throw new Error(`${name} can't be read: it has no inSource that names its document`);
  if (!confirmedMisses([spotCheck, ...spotChecks]).includes(spotCheck)) throw new Error(`A later answer on the same passage replaced ${name}, so it has no cause`);
  if (cause === 'missed-by-checker' && e.unitState === 'skipped') throw new Error(`The passage of ${name} was skipped, so no check read it and missed-by-checker can't be its cause`);
  if (!reason?.trim()) throw new Error('The reason is blank. Say why this is the cause');
  const kept = clean(spotCheck);
  const revision = annotations?.[REVISION];
  return {
    ...kept,
    metadata: { ...kept.metadata, ...(revision !== undefined && { annotations: { ...kept.metadata.annotations, [REVISION]: revision } }) },
    spec: { ...spotCheck.spec, eval: { ...e, cause } },
  };
}

// The answers stored for one corpus namespace.
export const spotChecksIn = (spotChecks, namespace) => spotChecks.filter((c) => lc(c.metadata?.namespace) === lc(namespace));

// How many misses of a namespace have each cause, and how many have none.
export function missCounts(spotChecks, namespace) {
  const named = confirmedMisses(spotChecksIn(spotChecks, namespace)).map(causeNamed);
  return {
    total: named.length,
    causes: Object.fromEntries(CAUSES.map((cause) => [cause, named.filter((c) => c === cause).length])),
    unnamed: named.filter((c) => c === undefined).length,
  };
}

// What a case needs of its SpotCheck, or in unusable why it can't be a case. One written by other means may lack some of
// it. The text may not let one tell its passages from its claims: half a passage would make a false case, and a claim
// would give the answer away.
function partsOf(check) {
  const { namespace, name } = check.metadata;
  const { unit, inSource, sourceDigest, judgedText, revisions } = check.spec.eval;
  const at = refs(inSource)[0] ?? {};
  const source = { apiVersion: at.apiVersion, kind: at.kind, namespace: at.namespace ?? namespace, name: at.name };
  const lacks = !unit ? 'unit' : !Object.values(source).every((v) => typeof v === 'string' && v) ? 'full inSource'
    : !/^[0-9a-f]{64}$/.test(sourceDigest ?? '') ? 'sourceDigest' : typeof judgedText !== 'string' || !judgedText.trim() ? 'judgedText' : undefined;
  const unusable = (why) => ({ unusable: `The SpotCheck ${name} in ${namespace} can't be a case: ${why}` });
  if (lacks) return unusable(`it has no ${lacks} that can be used`);
  let judged;
  try { judged = JSON.parse(revisions); } catch { /* the next line says so */ }
  if (!Array.isArray(judged)) return unusable('it has no revisions that can be used');
  const input = casePassages(judgedText, judged.length);
  if (!input?.trim()) return unusable("its text doesn't let one tell the passages from the claims");
  return { unit, source, sourceDigest, judgedText, input };
}

// Each miss with its case, in the order of the SpotChecks' names, and why each of the others has none. The ID is a digest, so no stored value is in a file's
// name, where it could lead out of the folder or tell a measured agent something.
function casesWith(spotChecks, developing) {
  const fixed = new Set(developing.map(lc));
  const idOf = ({ metadata: m }) => `case-${sha256(JSON.stringify([lc(m.namespace), lc(m.name)])).slice(0, 16)}`;
  const orderOf = ({ metadata: m }) => `${lc(m.namespace)}\0${lc(m.name)}`;
  const all = confirmedMisses(spotChecks).sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1)).map((check) => ({ check, parts: partsOf(check) }));
  const left = all.flatMap(({ parts }) => parts.unusable ?? []);
  const cases = all.filter(({ parts }) => !parts.unusable).map(({ check, parts }) => {
    const e = check.spec.eval;
    return { parts, made: {
      id: idOf(check),
      family: lc(key(parts.source)),
      partition: fixed.has(lc(parts.source.name)) ? 'development' : 'held-out',
      // A captured passage is drawn only when a check passed it, or when the ledger says it is captured.
      judge: e.unitState === 'captured',
      input: parts.input,
      expected: {
        spotCheck: { namespace: check.metadata.namespace, name: check.metadata.name },
        unit: parts.unit,
        missing: strings(check.spec.rdfs?.comment)[0] ?? null,
        cause: causeNamed(check) ?? null,
        genre: e.documentGenre,
        process: e.process,
      },
    } };
  });
  return { cases, left };
}

// The cases of these SpotChecks. developing names the documents that a fix is written from: the others are held out. It
// throws when a miss can't be a case. caseFiles leaves that one out and says so.
export function missCases(spotChecks, { developing = [] } = {}) {
  const { cases, left } = casesWith(spotChecks, developing);
  if (left.length) throw new Error(left.join('\n'));
  return cases.map(({ made }) => made);
}

// The files of an export, by name, and a note for each miss that can't be a case and for each case that
// benchmark-cases.json leaves out. There are no files when there is no case. A benchmark refuses
// the same bytes in two documents, so only the first has the passage, a development one before a held-out one.
export function caseFiles(spotChecks, { developing = [] } = {}) {
  const { cases, left } = casesWith(spotChecks, developing);
  if (!cases.length) return { files: {}, notes: left };
  const documents = [...new Set(cases.map(({ parts }) => parts.source.name))].sort();
  const unknown = developing.find((name) => !documents.some((d) => lc(d) === lc(name)));
  if (unknown !== undefined) throw new Error(`No case is on a document named ${unknown}. The documents are ${documents.join(', ')}${left.map((note) => `. ${note}`).join('')}`);

  const files = {};
  const heldBy = new Map();
  for (const { made } of [...cases].sort((a, b) => (a.made.partition === 'held-out') - (b.made.partition === 'held-out'))) {
    if (!heldBy.has(made.input)) heldBy.set(made.input, made);
  }
  const notes = [...left];
  const benchmark = cases.flatMap(({ made: { id, family, partition, input } }) => {
    const first = heldBy.get(input);
    if (first.family !== family) {
      notes.push(`benchmark-cases.json leaves out ${id}, of ${family}: ${first.id}, of ${first.family}, has the same passage`);
      return [];
    }
    return [{ id, family, partition, inputs: [{ ref: { source: id }, path: `${id}.md`, sha256: sha256(input), scope: 'case' }] }];
  });
  for (const { made } of cases) {
    files[`inputs/${made.id}.md`] = made.input;
    files[`expected/${made.id}.json`] = json(made.expected);
  }
  files['judge-cases.json'] = json({
    passMarks: { damageCaughtPerKind: DAMAGE_CAUGHT },
    cases: cases.filter(({ made }) => made.judge).map(({ made, parts: { unit, source, sourceDigest, judgedText } }) => ({
      kind: 'missed', about: `${made.id}, unit ${unit} of ${source.name} in ${source.namespace}`, unit, text: judgedText, source, sourceDigest,
    })),
  });
  files['benchmark-cases.json'] = json({ cases: benchmark });
  return { files, notes };
}

// Writes an export into a folder that is new, empty, or holds only files of this same export. Anything else in it is
// refused before the first write, a link too, so nothing is written over and nothing is written outside it. Each file is
// written under a temporary name and linked to its own, which fails if that is taken. So a run that is stopped leaves
// whole files and at most one temporary one, which the next run removes.
export function writeCases(folder, files) {
  const wanted = new Map(Object.entries(files).map(([name, text]) => [name, Buffer.from(text, 'utf8')]));
  const folders = new Set([...wanted.keys()].filter((n) => n.includes('/')).map((n) => path.dirname(n)));
  const there = new Set();
  const old = [];
  const look = (at) => {
    for (const e of fs.readdirSync(path.join(folder, at), { withFileTypes: true })) {
      const name = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory() && folders.has(name)) look(name);
      else if (e.isFile() && wanted.get(name)?.equals(fs.readFileSync(path.join(folder, name)))) there.add(name);
      else if (e.isFile() && TEMPORARY.test(name)) old.push(name);
      else throw new Error(`${folder} holds ${name}, which isn't a file of this export: give a new or empty folder`);
    }
  };
  if (fs.existsSync(folder)) look('');
  for (const name of old) fs.rmSync(path.join(folder, name));
  for (const [name, bytes] of wanted) {
    if (there.has(name)) continue;
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = path.join(folder, `.corpus-cases-${randomBytes(8).toString('hex')}.tmp`);
    fs.writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
    fs.linkSync(temporary, file);
    fs.rmSync(temporary);
  }
}
