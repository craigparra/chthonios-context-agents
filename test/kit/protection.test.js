import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { releaseProtection } from '../../src/kit/protection.js';

const RBAC = 'rbac.chthonios.org/v1';
const role = (namespace, name, rules) => ({ apiVersion: RBAC, kind: 'Role', metadata: { name, ...(namespace ? { namespace } : {}) }, spec: { rules } });
const binding = (namespace, name, roleName) => ({
  apiVersion: RBAC, kind: 'RoleBinding', metadata: { name, ...(namespace ? { namespace } : {}) },
  spec: { roleRef: { kind: 'Role', name: roleName, apiGroup: RBAC }, subjects: [{ kind: 'User', name: 'someone' }] },
});
const rule = (verbs, extra = {}) => ({ apiGroups: ['kit.chthonios.org'], resources: ['Release'], verbs, ...extra });

async function check(t, resources, opts = {}) {
  const fake = await startFake({ resources, ...opts });
  t.after(() => fake.close());
  return releaseProtection(new Client({ baseUrl: fake.baseUrl, headers: {} }, { timeoutMs: 3000 }));
}

test('no bindings: not protected', async (t) => {
  assert.deepEqual(await check(t, []), { protected: false });
});

test('create and update on Release bound in context-kit: protected', async (t) => {
  const r = await check(t, [role('context-kit', 'releasers', [rule(['create', 'update'])]), binding('context-kit', 'b', 'releasers')]);
  assert.deepEqual(r, { protected: true });
});

test('create and update may be covered by different rules', async (t) => {
  const r = await check(t, [role('context-kit', 'r', [rule(['create']), rule(['update'])]), binding('context-kit', 'b', 'r')]);
  assert.equal(r.protected, true);
});

// the server compares these exactly, so a near miss leaves Release open
for (const [what, rules, roleRefName] of [
  ['verbs in capitals', [rule(['CREATE', 'UPDATE'])], 'r'],
  ['the plural resource', [{ apiGroups: ['kit.chthonios.org'], resources: ['releases'], verbs: ['create', 'update'] }], 'r'],
  ['the lower-case resource', [{ apiGroups: ['kit.chthonios.org'], resources: ['release'], verbs: ['create', 'update'] }], 'r'],
  ['the group in capitals', [{ apiGroups: ['KIT.chthonios.org'], resources: ['Release'], verbs: ['create', 'update'] }], 'r'],
  ['the role name in another case', [rule(['create', 'update'])], 'R'],
]) {
  test(`${what}: not protected`, async (t) => {
    const r = await check(t, [role('context-kit', 'r', rules), binding('context-kit', 'b', roleRefName)]);
    assert.equal(r.protected, false);
  });
}

test('the role kind in roleRef is not checked', async (t) => {
  const b = binding('context-kit', 'b', 'r');
  b.spec.roleRef.kind = 'ClusterRole';
  assert.equal((await check(t, [role('context-kit', 'r', [rule(['create', 'update'])]), b])).protected, true);
});

const groupBinding = (namespace, name, roleName, group) => {
  const b = binding(namespace, name, roleName);
  b.spec.subjects = [{ kind: 'Group', name: group }];
  return b;
};

test('a binding for system:unauthenticated lets anyone in, beside a strict one', async (t) => {
  const r = await check(t, [
    role('context-kit', 'strict', [rule(['create', 'update'])]), binding('context-kit', 'b1', 'strict'),
    role('context-kit', 'open', [rule(['update'], { resourceNames: ['reconcile'] })]), groupBinding('context-kit', 'b2', 'open', 'System:Unauthenticated'),
  ]);
  assert.equal(r.protected, false);
});

test('a binding for system:authenticated counts as protection', async (t) => {
  const r = await check(t, [role('context-kit', 'r', [rule(['create', 'update'])]), groupBinding('context-kit', 'b', 'r', 'system:authenticated')]);
  assert.equal(r.protected, true);
});

test('create only: not protected', async (t) => {
  const r = await check(t, [role('context-kit', 'r', [rule(['create'])]), binding('context-kit', 'b', 'r')]);
  assert.equal(r.protected, false);
});

test('a global wildcard binding in default protects', async (t) => {
  const r = await check(t, [
    role('default', 'admin', [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }]), binding('default', 'b', 'admin'),
  ]);
  assert.equal(r.protected, true);
});

test('a global binding with no namespace uses a global role', async (t) => {
  const r = await check(t, [role(null, 'admin', [rule(['*'])]), binding(null, 'b', 'admin')]);
  assert.equal(r.protected, true);
});

test('a binding in context does not reach context-kit', async (t) => {
  const r = await check(t, [role('context', 'r', [rule(['create', 'update'])]), binding('context', 'b', 'r')]);
  assert.equal(r.protected, false);
});

test('a role limited by resourceNames does not cover any name', async (t) => {
  const r = await check(t, [role('context-kit', 'r', [rule(['create', 'update'], { resourceNames: ['reconcile'] })]), binding('context-kit', 'b', 'r')]);
  assert.equal(r.protected, false);
});

test('a resourceNames of * covers any name', async (t) => {
  const r = await check(t, [role('context-kit', 'r', [rule(['create', 'update'], { resourceNames: ['*'] })]), binding('context-kit', 'b', 'r')]);
  assert.equal(r.protected, true);
});

test('the role is looked up in the binding\'s own namespace', async (t) => {
  const r = await check(t, [role('default', 'r', [rule(['create', 'update'])]), binding('context-kit', 'b', 'r')]);
  assert.equal(r.protected, false);
});

test('a missing role: not protected', async (t) => {
  assert.equal((await check(t, [binding('context-kit', 'b', 'nope')])).protected, false);
});

test('a rule for another group or kind does not count', async (t) => {
  const r = await check(t, [
    role('context-kit', 'r', [{ apiGroups: ['other.org'], resources: ['Release'], verbs: ['*'] }, { apiGroups: ['kit.chthonios.org'], resources: ['Version'], verbs: ['*'] }]),
    binding('context-kit', 'b', 'r'),
  ]);
  assert.equal(r.protected, false);
});

test('403 answers null with a note', async (t) => {
  const r = await check(t, [], { htmlErrorFor: (m, p) => (p.startsWith('/kinds/') ? 403 : undefined) });
  assert.equal(r.protected, null);
  assert.match(r.note, /403/);
});

test('a server that is not there answers null with a note', async () => {
  const r = await releaseProtection(new Client({ baseUrl: 'http://127.0.0.1:1/iac', headers: {} }, { timeoutMs: 1000 }));
  assert.equal(r.protected, null);
  assert.ok(r.note);
});
