import { readFileSync } from 'node:fs';

export const ns = 'context-bench-supplier-handbook-r4';
export const member = 'supplier-handbook';
export const load = (name) => JSON.parse(readFileSync(new URL('fixtures/handbook/' + name, import.meta.url), 'utf8'));

// A reader over the handbook as the demo stack held it on 21 December 2026.
export function handbookReader(change = () => {}) {
  const records = load('records.json');
  const lists = load('lists.json');
  const files = Object.fromEntries(Object.entries(load('files.json')).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
  change(files);
  return {
    async read(api, at, kind, name) { return records[[api, at, kind, name].join('/')]; },
    async list(api, at, kind) { return lists[[api, at, kind].join('/')] ?? []; },
    async file(at, name) { return at === ns ? files[name] : undefined; },
  };
}

// The handbook as startFake's resources and documents, so the corpus tools can read it over HTTP.
export function handbookServed() {
  const resources = [...Object.values(load('records.json')), ...Object.values(load('lists.json')).flat()].filter((d) => d?.metadata?.name);
  const documents = Object.fromEntries(
    Object.entries(load('files.json')).map(([name, b64]) => [`${ns}/${name}`, Buffer.from(b64, 'base64').toString('utf8')])
  );
  return { resources, documents };
}

const EVAL = 'eval.chthonios.org/v1';
const comment = (value) => (value ? { rdfs: { comment: { value, language: 'en' } } } : {});
const gate = (name) => ({ namespace: 'eval', apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', name });

// The handbook's CorpusAssessment, as eval writes it when every check has passed. figures replaces some, and leaves
// out those that are undefined.
export function corpusAssessment(figures = {}, said) {
  const all = { unitsCaptured: 21, unitsClaimed: 0, unitsSkipped: 0, unitsGap: 2, unitsUnexamined: 0, accountedFor: 0.913043, completeness: 0.913043, skipRate: 0,
    claimsChecked: 24, claimsFaithful: 24, statementsAssessed: 113, statementsAccepted: 90, gatesHeldBack: 0, agentChecks: 'complete', ...figures };
  return { apiVersion: EVAL, kind: 'CorpusAssessment', metadata: { namespace: ns, name: 'corpus-supplier-handbook-assessment' }, spec: {
    eval: { againstCorpus: { namespace: ns, apiVersion: EVAL, kind: 'Corpus', name: 'corpus-supplier-handbook' },
      ...Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) },
    ...comment(said) } };
}

// One Statement's Assessment. With evidenceGate, a check holds it back.
export function assessmentOf(statement, { evidenceGate, gate: name = 'insufficient' } = {}, said) {
  return { apiVersion: EVAL, kind: 'Assessment', metadata: { namespace: ns, name: `${statement}-assessment` }, spec: {
    eval: { assesses: { namespace: ns, apiVersion: 'context.chthonios.org/v1', kind: 'Statement', name: statement }, gate: gate(name),
      ...(evidenceGate && { evidenceGate: gate('auto-accepted') }) },
    ...comment(said) } };
}

// An Assessment for each of the handbook's 113 Statements, 90 of them accepted, as corpusAssessment counts them. Those
// given take the place of ones that aren't accepted.
export function assessmentsWith(given = []) {
  const names = Object.values(load('lists.json')).flat().filter((d) => d.kind === 'Statement').map((d) => d.metadata.name);
  return [...names.slice(0, names.length - given.length).map((n, i) => assessmentOf(n, { gate: i < 90 ? 'auto-accepted' : 'insufficient' })), ...given];
}

// A Statement's status, as eval and a person store it. status is 'eval:escalated', for example.
export function statusOf(statement, status, name = `${statement}-status`) {
  const [namespace, value] = status.split(':');
  return { apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace: ns, name }, spec: {
    subject: { namespace: ns, apiVersion: 'context.chthonios.org/v1', kind: 'Statement', name: statement },
    predicate: { namespace: 'context', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: 'status' },
    object: { namespace, apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', name: value } } };
}
