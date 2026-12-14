import { sha256 } from '../../src/kit/version.js';
import { lines } from '../review/helpers.js';

export function pairHistory() {
  const records = lines().slice(0, 27);
  const commission = {
    ...JSON.parse(records[10]), pos: 27, at: '2026-12-14T01:00:27Z', id: 'PAIR',
    reason: 'Compare two graphs with the same analyst.', maxTrials: 2,
    permitted: [{ trial: 'TA', output: 'graph' }, { trial: 'TB', output: 'graph' }],
  };
  return Buffer.from([...records, JSON.stringify(commission), ''].join('\n'));
}

export function exampleRequest() {
  return {
    format: 'chthonios-trial-request/1', corpus: 'orders', trial: 'A1', commission: 'PAIR',
    actor: 'analyst-a', at: '2026-12-14T01:00:28Z', reason: 'Assess impact using graph A.', intent: 'initial',
    inputs: [{ ref: { trial: 'TA', output: 'graph' }, path: 'graph.json', sha256: sha256('graph A') }],
    instructions: ['Cite the evidence.'], settings: { model: 'example' },
  };
}

export function exampleResult() {
  const { trial, actor, at, inputs, settings } = exampleRequest();
  return {
    format: 'chthonios-trial-result/1', trial, actor, startedAt: at, startReason: 'Read the graph.',
    finish: 'FA1-run', finishedAt: '2026-12-14T01:00:29Z', finishReason: 'Returned the impact assessment.',
    result: 'success', reporter: 'harness', taskSha256: null, settings,
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), outputs: [{ name: 'answer', path: 'answer.json' }],
  };
}
