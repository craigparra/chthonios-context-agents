import assert from 'node:assert/strict';
import test from 'node:test';
import { authority } from '../../src/review/authority.js';
import { orders } from './helpers.js';

const at = second => `2026-12-14T01:00:${String(second).padStart(2, '0')}Z`;

async function replay(build, configure = {}) {
  return authority(await orders(undefined, entries => {
    const [directive, root, impact, subscriber, claim, commission] = entries;
    Object.assign(root, { mayDelegate: true }, configure);
    const grant = { ...root, id: 'G2', actor: 'secretariat', recipient: 'checker',
      goal: 'I1', grant: 'G1', mayDelegate: false, actions: ['commission'], maxTrials: 1, from: at(5) };
    const work = { ...commission, actor: 'checker', grant: 'G2' };
    entries.length = 4;
    for (const event of build({ directive, root, impact, subscriber, claim, grant, work })) {
      const pos = entries.length + 1;
      entries.push({ reason: 'Synthetic case', ...event, pos, at: at(pos) });
    }
  }));
}

test('a replacement directive cannot rewrite the past', async () => {
  const a = authority(await orders(28));
  assert.equal(a.decisions.get('CA').atDecision, 'within');
  assert.deepEqual(a.decisions.get('CA').chain, ['G1']);
  assert.equal(a.decisions.get('CB').atCutoff, 'outside');
  assert.equal(a.goals.get('I1').state, 'reconsider');
  assert.equal(authority(await orders(26)).goals.get('I1').state, 'current');
  assert.equal(a.checkCommission('CA', 16).status, 'within');
  assert.equal(a.checkCommission('CA', 17).status, 'outside');
  assert.equal(a.goals.get('S1').state, 'superseded');
});

test('a person and an agent can commission under the same narrower mandate at its start', async () => {
  for (const actor of ['board-reviewer', 'checker']) {
    const a = await replay(({ grant, work }) => [
      { ...grant, recipient: actor, from: at(6) }, { ...work, actor },
      { ...work, id: 'other', actor: 'integration', persona: actor },
    ]);
    assert.deepEqual(a.checkCommission('CA', 6), { status: 'within', chain: ['G1', 'G2'], reasons: [] });
    assert.equal(a.decisions.get('other').atDecision, 'outside');
  }
});

test('withdrawal by the panel or grantor stops dependent work from that position', async () => {
  for (const [actor, target] of [['board', 'G1'], ['board', 'G2'], ['secretariat', 'G2']]) {
    const a = await replay(({ grant, work }) => [grant, work,
      { kind: 'withdraw', actor: 'checker', id: 'bad', target },
      { kind: 'withdraw', actor, id: 'valid', target },
    ]);
    assert.equal(a.decisions.get('bad').atDecision, 'outside');
    assert.equal(a.checkCommission('CA', 7).status, 'within');
    assert.equal(a.decisions.get('CA').atCutoff, 'outside');
    assert.match(a.checkCommission('CA', 8).reasons.join(' '), /withdraw/i);
  }
});

test('an annotation cannot extend an expired grant or commission', async () => {
  const a = await replay(({ grant, work }) => [
    grant, { ...work, until: at(7) },
    { kind: 'correction', actor: 'board', id: 'late', target: 'G1', note: 'Extend by an hour' },
    { ...work, id: 'later' },
  ], { until: at(8) });
  assert.equal(a.checkCommission('CA', 6).status, 'within');
  assert.equal(a.checkCommission('CA', 7).status, 'outside');
  assert.match(a.decisions.get('later').reasons.join(' '), /G1.*expir/i);
});

test('wider powers, unapproved delegation and reliance on ineffective grants fail', async () => {
  for (const [overrides, parent] of [
    [{ actions: ['manage-goals', 'commission'] }, { actions: ['manage-goals'] }],
    [{ maxTrials: 3 }], [{ from: at(1) }, { from: at(2) }],
    [{ until: at(20) }, { until: at(19) }], [{}, { mayDelegate: false }],
    [{ actor: 'checker' }], [{ actions: ['commission', 'delete'] }],
  ]) {
    const a = await replay(({ grant, work }) => [{ ...grant, ...overrides }, work], parent);
    assert.equal(a.decisions.get('G2').atDecision, 'outside');
    assert.equal(a.checkCommission('CA', 6).status, 'outside');
    assert.ok(a.decisions.get('G2').reasons.length);
  }
});

test('all failed commission limits are reported and a later start cannot cure them', async () => {
  const a = await replay(({ grant, work }) => [
    { ...grant, from: at(7), until: at(10), actions: ['manage-goals'] },
    { ...work, maxTrials: 2 }, { ...work, id: 'again', until: at(10) },
  ]);
  const reasons = a.decisions.get('CA').reasons.join(' ');
  for (const reason of [/start/i, /commission/, /trial/i, /until/i]) assert.match(reasons, reason);
  assert.equal(a.checkCommission('CA', 7).status, 'outside');
  assert.equal(a.decisions.get('again').atDecision, 'outside');
});

test('a sibling claim gives no mandate to commission there or move a goal across branches', async () => {
  const a = await replay(({ impact, claim, grant, work, subscriber }) => [
    { ...impact, id: 'X', key: 'other' }, { ...claim, goal: 'X' },
    { ...grant, actions: ['manage-goals', 'commission'] }, { ...work, goal: 'X' },
    { ...subscriber, actor: 'checker', grant: 'G2', id: 'move', revises: 'S1', parent: 'X' },
    { ...subscriber, actor: 'checker', grant: 'G2', id: 'take', revises: 'X', key: 'other' },
    { ...impact, actor: 'checker', grant: 'G2', id: 'replace', revises: 'I1' },
    { kind: 'retire', id: 'end', actor: 'checker', grant: 'G2', target: 'I1' },
  ]);
  for (const id of ['CA', 'move', 'take', 'replace', 'end']) {
    assert.equal(a.decisions.get(id).atDecision, 'outside', id);
  }
});

test('ineffective revisions cannot reserve a key, become parents, replace a directive or be renewed', async () => {
  const a = await replay(({ directive, impact, subscriber }) => [
    { ...directive, id: 'bad', revises: 'D1', actor: 'secretariat' },
    { ...impact, id: 'duplicate' }, { ...impact, id: 'wrong', key: 'new', revises: 'I1' },
    { ...subscriber, id: 'child', key: 'child', parent: 'wrong' },
    { ...impact, id: 'fake', key: 'new', revises: 'wrong' },
    { ...impact, id: 'valid', key: 'new' },
    { kind: 'retire', id: 'missing', actor: 'checker', target: 'I1' },
  ]);
  for (const id of ['bad', 'duplicate', 'wrong', 'child', 'fake']) {
    assert.equal(a.decisions.get(id).atDecision, 'outside', id);
    assert.equal(a.goals.has(id), false);
  }
  assert.equal(a.decisions.get('missing').atDecision, 'indeterminate');
  assert.equal(a.goals.get('valid').state, 'current');
  assert.equal(a.goals.get('I1').state, 'current');
});

test('retirement leaves descendants for explicit renewal under a current parent', async () => {
  const a = await replay(({ grant, work, subscriber }) => [grant, work,
    { kind: 'retire', id: 'end', actor: 'secretariat', target: 'I1', grant: 'G1' },
    { ...work, id: 'late' },
    { ...subscriber, id: 'S2', revises: 'S1', parent: 'D1' },
    { ...subscriber, id: 'S3', revises: 'S1', parent: 'D1' },
  ]);
  assert.equal(a.goals.get('I1').state, 'retired');
  assert.equal(a.goals.get('S2').state, 'current');
  assert.equal(a.decisions.get('late').atDecision, 'outside');
  assert.equal(a.decisions.get('S3').atDecision, 'outside');
  assert.equal(a.checkCommission('CA', 6).status, 'within');
  assert.equal(a.checkCommission('CA', 7).status, 'outside');
});

test('replacement requires a fresh mandate on the successor and explicit renewal at each level', async () => {
  const a = await replay(({ directive, root, impact, subscriber, grant, work }) => [
    grant, work, { ...directive, id: 'D2', revises: 'D1' },
    { ...root, id: 'fresh', goal: 'D2' },
    { ...impact, id: 'old', parent: 'D2', revises: 'I1' },
    { ...impact, id: 'I2', parent: 'D2', revises: 'I1', grant: 'fresh' },
    { ...subscriber, id: 'S2', parent: 'I2', revises: 'S1', grant: 'fresh' },
    { ...work, id: 'reuse', goal: 'S2' },
    { ...work, id: 'new', goal: 'S2', actor: 'secretariat', grant: 'fresh' },
  ]);
  assert.equal(a.decisions.get('old').atDecision, 'outside');
  assert.equal(a.decisions.get('G2').atCutoff, 'outside');
  assert.equal(a.decisions.get('reuse').atDecision, 'outside');
  assert.equal(a.decisions.get('new').atDecision, 'within');
  assert.equal(a.goals.get('I2').state, 'current');
  assert.equal(a.checkCommission('CA', 6).status, 'within');
  assert.equal(a.checkCommission('CA', 7).status, 'outside');
});

test('a grantor cannot revoke a directive by delegation and an empty action set confers no power', async () => {
  const a = await replay(({ grant, work }) => [
    { kind: 'retire', actor: 'secretariat', id: 'attempt', grant: 'G1', target: 'D1' },
    { ...grant, actions: [] }, work,
    { kind: 'retire', actor: 'board', id: 'end', target: 'D1' },
  ]);
  assert.equal(a.decisions.get('attempt').atDecision, 'outside');
  assert.equal(a.decisions.get('G2').atDecision, 'indeterminate');
  assert.equal(a.decisions.get('CA').atDecision, 'outside');
  assert.equal(a.goals.get('D1').state, 'retired');
});

test('an expired child grant is labelled at cutoff even while its issuer retains authority', async () => {
  const a = await replay(({ grant, work }) => [
    { ...grant, until: at(7) }, { ...work, until: at(7) },
    { ...work, id: 'late', until: at(7) },
  ]);
  assert.equal(a.decisions.get('G1').atCutoff, 'within');
  assert.equal(a.decisions.get('G2').atDecision, 'within');
  assert.equal(a.decisions.get('G2').atCutoff, 'outside');
  assert.match(a.decisions.get('G2').reasons.join(' '), /cutoff.*G2.*expired/i);
  assert.equal(a.checkCommission('CA', 7).status, 'outside');
  assert.equal(a.decisions.get('late').atDecision, 'outside');
});
