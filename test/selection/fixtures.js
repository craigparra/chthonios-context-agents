import { sha256 } from '../../src/kit/version.js';
import { define } from '../../src/scorecard/card.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { fixture as benchmark } from '../benchmark/fixtures.js';
import { setupScorecard } from '../scorecard/fixtures.js';

export const at = time => '2026-12-15T' + time + ':00Z';

// Also accepts the evaluation fixture, which already declares the control team.
export function fixture(data = benchmark()) {
  const { design, definition, files } = data;
  const [header, ...entries] = data.bytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const actors = [
    'selector', 'card-author', 'judge-A', 'judge-B', 'observer', 'independent-reviewer',
    'control-checker', 'performer', 'curator', 'reference-agent', 'evidence-agent', 'applier',
    'evaluation-coordinator', 'incident-observer', 'downstream-observer',
  ];
  for (const id of actors) {
    if (!header.participants.some(actor => actor.id === id)) {
      header.participants.push({ id, type: 'agent', name: id, reviewer: 'reviewer' });
    }
  }
  for (const id of ['advice-accept', 'advice-investigate', 'pilot-1', 'pilot-2', 'pilot-3', 'pilot-4']) {
    header.sources.push({ id, revision: '1', description: 'Synthetic material for ' + id + '.' });
  }
  entries.find(entry => entry.id === 'G1').maxTrials = 40;
  const second = design.cases.find(item => item.id === 'uncertain');
  const mapping = jsonBytes({ Distributor: 'forwards orderNumber as parcelId', Search: 'reads parcelId' });
  second.inputs[0].sha256 = sha256(mapping);
  second.reason = 'Search relies on a forwarded parcel identifier.';
  entries.find(entry => entry.id === second.commission).reason = second.reason;
  files.get(second.id).set('graph.json', mapping);
  design.id = 'B26';
  design.at = at('02:00');
  definition.author = 'card-author';
  definition.expectation = {
    output: 'answer', goal: 'I1', test: definition.criteria.find(item => item.key === 'missed-readers').test,
  };
  data.bytes = Buffer.concat([header, ...entries].map(jsonBytes));
  return data;
}

export function declarationFor(snapshot, design, card) {
  const { settings, instructions } = design.baseline;
  const inputs = design.cases[0].inputs.filter(input => input.scope === 'shared')
    .map(({ ref, path, sha256 }) => ({ ref, path, sha256 }));
  const from = at('01:00');
  const until = at('20:00');
  return {
    format: 'chthonios-selection-policy/1', id: 'P26', actor: 'board', at: from,
    prefix: snapshot.prefix, previous: null, reason: 'Compare research skills for indirect readers.',
    approval: { directive: 'D1' },
    scope: { corpus: 'impact', goal: 'I1', circumstance: 'indirect', role: 'work' },
    starting: { role: 'work', instructions, settings, inputs, runtimeSeeds: design.runtimeSeeds ?? null },
    rationale: 'The existing research kit is the initial assumption.',
    circumstances: {
      definition: 'A routine order change affects readers of a forwarded field.',
      inclusions: ['Mapped indirect dependencies'], exclusions: ['Critical migrations'],
    },
    beneficiary: 'Architects',
    consumer: { goal: 'I1', task: 'Plan the order change for all affected readers.', requested: 'plan' },
    outcome: card.definition.expectation.test, safeguards: [],
    changes: ['settings.kit'], protected: Object.keys(settings).filter(field => field !== 'kit'),
    cardDigest: card.digest, expectation: card.definition.expectation,
    defects: [{ id: 'Omitted indirect reader', consequence: 'The reader could fail after migration.' }],
    safety: 'Only compare isolated plans on synthetic mappings.',
    stop: 'Stop if a plan omits a confirmed reader.', ceilings: [],
    constraints: [{ id: 'isolation', text: 'Keep each session independent.' }],
    appointments: [{
      actor: 'selector', actions: ['register', 'trial', 'adopt', 'close', 'rollback', 'retire'], from, until,
    }],
    minimum: { families: 2, wins: 1, controls: 1, operationalFamilies: 4, operationalWins: 2 },
    maximum: { comparisons: 2, operationalFamilies: 4, attempts: 40 },
    from, until, reviewAt: at('18:00'),
  };
}

export async function setup(t) {
  const data = fixture();
  const files = setupScorecard(t, data);
  const card = await define(files);
  const snapshot = await historyOf(data.bytes);
  const declaration = declarationFor(snapshot, data.design, card);
  return { ...data, snapshot, card, declaration, file: files.file, root: files.root, review: files.review, cardDir: files.out };
}
