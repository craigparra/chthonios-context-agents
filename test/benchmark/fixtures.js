import { sha256 } from '../../src/kit/version.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { impactDefinition } from '../scorecard/fixtures.js';

export function fixture() {
  const graphs = new Map([
    ['billing', { Billing: 'reads orderNumber', 'Volume Metrics': 'subscribes without reading orderNumber' }],
    ['indirect', { Distributor: 'copies orderNumber into invoiceKey', Ledger: 'reads invoiceKey' }],
    ['uncertain', { Archive: 'orderNumber mapping unavailable', Search: 'reads orderNumber' }],
  ]);
  const context = Buffer.from('The proposed change affects orderNumber. Cite the supplied mapping.\n');
  const sources = [{ id: 'common-context', revision: '1', description: 'Shared change context.' }];
  const files = new Map();
  const cases = [...graphs].map(([id, graph]) => {
    const graphBytes = jsonBytes(graph);
    const source = id + '-graph';
    sources.push({ id: source, revision: '1', description: 'Synthetic dependency graph for ' + id + '.' });
    files.set(id, new Map([['graph.json', graphBytes], ['context.md', context]]));
    return {
      id, family: id, partition: id === 'billing' ? 'development' : 'held-out',
      reason: 'Represent the ' + id + ' mapping scenario.',
      commission: 'commission-' + id,
      inputs: [
        { ref: { source }, path: 'graph.json', sha256: sha256(graphBytes), scope: 'case' },
        { ref: { source: 'common-context' }, path: 'context.md', sha256: sha256(context), scope: 'shared' },
      ],
    };
  });
  const header = {
    format: 'chthonios-review/1', corpus: 'impact', panel: 'board',
    participants: [
      { id: 'board', type: 'organisation', name: 'Architecture Board', reviewer: 'reviewer' },
      { id: 'reviewer', type: 'person', name: 'Board Reviewer', reviewer: null },
      ...['coordinator', 'analyst', 'assessor', 'checker', 'architect'].map(id => ({
        id, type: 'agent', name: id, reviewer: 'reviewer',
      })),
    ],
    sources,
  };
  const from = '2026-12-15T00:00:00Z';
  const until = '2026-12-16T00:00:00Z';
  const goal = {
    key: 'impact', effect: 'Identify consumers affected by changing orderNumber.',
    beneficiary: 'Architects', scope: 'Synthetic order façade mappings',
    constraints: ['Cite evidence from the supplied mapping.'],
  };
  const records = [
    {
      id: 'D1', kind: 'directive', actor: 'board', reason: 'Set the intended architecture outcome.',
      ...goal, key: 'change-failures', priorities: ['Avoid integration failures.'],
      budget: 'One review window', guidance: 'Distinguish field use from subscription.',
    },
    {
      id: 'G1', kind: 'grant', actor: 'board', reason: 'Delegate commissioning and goal management.',
      goal: 'D1', recipient: 'coordinator', actions: ['manage-goals', 'commission'],
      maxTrials: 12, mayDelegate: false, from, until,
    },
    {
      id: 'I1', kind: 'goal', actor: 'coordinator', reason: 'Set the consumer impact goal.', ...goal,
      parent: 'D1', owner: 'coordinator', grant: 'G1',
      signal: 'An analyst identifies affected and unaffected consumers and explains uncertainty.',
    },
    ...cases.map(item => ({
      id: item.commission, kind: 'commission', actor: 'coordinator', goal: 'I1', grant: 'G1',
      reason: item.reason, recipient: 'analyst', requested: 'answer', maxTrials: 4, until,
      task: 'Identify consumers affected by changing orderNumber.',
      permitted: item.inputs.map(input => input.ref),
    })),
  ];
  const at = '2026-12-15T01:00:00Z';
  const bytes = Buffer.concat([
    jsonBytes(header), ...records.map((record, index) => jsonBytes({ pos: index + 1, at, ...record })),
  ]);
  const design = {
    format: 'chthonios-benchmark-design/1', id: 'B24', corpus: 'impact', goal: 'I1',
    author: 'coordinator', at, hypothesis: 'The revised skill improves consumer impact analysis.',
    beneficiary: 'Architects', circumstances: 'An analyst uses a supplied dependency graph.',
    counterexample: 'The revised skill misses readers the baseline finds.', assessor: 'assessor', cases,
    baseline: {
      id: 'base', instructions: ['Report affected consumers and unresolved dependencies.'],
      settings: {
        agent: 'analyst-harness', agentVersion: '1', provider: 'synthetic', model: 'test-model',
        modelRevision: 'test-model-2026-12-15', reasoningLevel: 'medium', persona: { applicable: false },
        seed: 44, sampling: { temperature: 0 }, kit: ['research-0123456789ab'], tools: [], environment: [],
      },
    },
    candidates: [{ id: 'new', settings: { kit: ['research-abcdef012345'] } }],
    repetitions: 2, scheduleSeed: 'dec-15',
  };
  const definition = impactDefinition({ corpus: 'impact', author: 'assessor', at }, true);
  return { bytes, design, definition, files };
}
