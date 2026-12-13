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
  assert.deepEqual(await check(t, []), { protected: false, rolesProtected: false });
});

test('create and update on Release bound in context-kit: protected', async (t) => {
  const r = await check(t, [role('context-kit', 'releasers', [rule(['create', 'update'])]), binding('context-kit', 'b', 'releasers')]);
  assert.deepEqual(r, { protected: true, rolesProtected: false });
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

// Who may change the roles: the server applies bindings in default or in no namespace to every namespace
const RB = 'rbac.chthonios.org';
const rbac = (resources, verbs, extra = {}) => ({ apiGroups: [RB], resources, verbs, ...extra });
const FULL = [rbac(['Role'], ['create', 'update', 'delete']), rbac(['RoleBinding'], ['create', 'delete'])];
const roles = async (t, rules, ns = 'default', make = binding) => (await check(t, [role(ns, 'ra', rules), make(ns, 'b', 'ra')])).rolesProtected;

test('roles are protected by create, update and delete on Role and create and delete on RoleBinding in default', async (t) => {
  assert.equal(await roles(t, FULL), true);
  assert.equal(await roles(t, FULL, null), true);
  assert.equal(await roles(t, [rbac(['Role', 'RoleBinding'], ['create', 'update', 'delete'])]), true);
});

for (const [what, rules] of [
  ['create on Role', [rbac(['Role'], ['update', 'delete']), FULL[1]]],
  ['update on Role', [rbac(['Role'], ['create', 'delete']), FULL[1]]],
  ['delete on Role', [rbac(['Role'], ['create', 'update']), FULL[1]]],
  ['create on RoleBinding', [FULL[0], rbac(['RoleBinding'], ['delete'])]],
  ['delete on RoleBinding', [FULL[0], rbac(['RoleBinding'], ['create'])]],
  ['Role in the wrong case', [rbac(['role'], ['create', 'update', 'delete']), FULL[1]]],
  ['another group', [{ ...FULL[0], apiGroups: ['iac.chthonios.org'] }, FULL[1]]],
  ['a role limited by resourceNames', [{ ...FULL[0], resourceNames: ['kit-releaser'] }, FULL[1]]],
]) {
  test(`roles are not protected without ${what}`, async (t) => {
    assert.equal(await roles(t, rules), false);
  });
}

test('a binding only in context-kit does not protect the roles', async (t) => {
  assert.equal(await roles(t, FULL, 'context-kit'), false);
});

test('a * rule on * in default protects the roles', async (t) => {
  assert.equal(await roles(t, [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }]), true);
});

test('a binding for system:unauthenticated leaves the roles open', async (t) => {
  const r = await check(t, [
    role('default', 'strict', FULL), binding('default', 'b1', 'strict'),
    role('default', 'open', [rbac(['RoleBinding'], ['create'], { resourceNames: ['x'] })]), groupBinding('default', 'b2', 'open', 'system:unauthenticated'),
  ]);
  assert.equal(r.rolesProtected, false);
});

test('rolesProtected does not change what protected means', async (t) => {
  const r = await check(t, [role('default', 'ra', FULL), binding('default', 'b', 'ra')]);
  assert.deepEqual(r, { protected: false, rolesProtected: true });
});

test('an unreadable server answers null for both', async (t) => {
  const r = await check(t, [], { htmlErrorFor: (m, p) => (p.startsWith('/kinds/') ? 403 : undefined) });
  assert.deepEqual([r.protected, r.rolesProtected], [null, null]);
});

test('a system:unauthenticated grant on the roles, in context-kit, default or no namespace, leaves them open', async (t) => {
  for (const ns of ['context-kit', 'default', null]) {
    for (const rule of [rbac(['Role'], ['create']), rbac(['RoleBinding'], ['delete'], { resourceNames: ['x'] }), rbac(['Role'], ['update'])]) {
      const r = await check(t, [
        role('default', 'strict', FULL), binding('default', 'b1', 'strict'),
        role(ns, 'open', [rule]), groupBinding(ns, 'b2', 'open', 'system:unauthenticated'),
      ]);
      assert.equal(r.rolesProtected, false, `${ns} ${JSON.stringify(rule)}`);
    }
  }
});

test('a strict binding in context-kit, beside the one in default, leaves the roles protected', async (t) => {
  const r = await check(t, [
    role('default', 'strict', FULL), binding('default', 'b1', 'strict'),
    role('context-kit', 'more', [rbac(['Role'], ['create'])]), binding('context-kit', 'b2', 'more'),
  ]);
  assert.equal(r.rolesProtected, true);
});
