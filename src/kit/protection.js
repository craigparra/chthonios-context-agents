import { KIT_API, KIT_NAMESPACE } from './version.js';

const RBAC = 'rbac.chthonios.org/v1';
const RBAC_GROUP = RBAC.split('/')[0];
const KIT_GROUP = KIT_API.split('/')[0];
const lc = (s) => String(s ?? '').toLowerCase();
// no namespace and `default` are both global
const nsOf = (r) => (lc(r.metadata?.namespace) === 'default' ? '' : lc(r.metadata?.namespace));
const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

// What must be bound: each target is a kind in a group, with the verbs that must be covered.
const RELEASES = { namespaces: [lc(KIT_NAMESPACE), ''], reach: [lc(KIT_NAMESPACE), ''], targets: [{ group: KIT_GROUP, resource: 'Release', verbs: ['create', 'update'] }] };
// Only a binding in default protects the roles, since one in the kit namespace reaches only the kit. A grant to
// the unauthenticated counts wherever it is: in the kit namespace it lets them add bindings that apply to releases.
const ROLES = {
  namespaces: [''],
  reach: [lc(KIT_NAMESPACE), ''],
  targets: [
    { group: RBAC_GROUP, resource: 'Role', verbs: ['create', 'update', 'delete'] },
    { group: RBAC_GROUP, resource: 'RoleBinding', verbs: ['create', 'delete'] },
  ],
};

// The server compares verbs, groups, resources and role names exactly, so a plural or another case doesn't match.
// resourceNames limits a rule to those names; `any` ignores that, for who could write at all.
function covers(rule, { group, resource }, verb, any = false) {
  return list(rule?.apiGroups).some((g) => g === '*' || g === group)
    && list(rule.resources).some((r) => r === '*' || r === resource)
    && list(rule.verbs).some((v) => v === '*' || v === verb)
    && (any || list(rule.resourceNames).length === 0 || list(rule.resourceNames).includes('*'));
}

const opensToAnyone = (b) => list(b.spec?.subjects).some((s) => lc(s?.kind) === 'group' && lc(s.name) === 'system:unauthenticated');

// A verb on a kind is open to everyone until some rule covers it, so a scope is protected only when
// every verb of every target is covered by a binding that applies there.
function protectedBy({ namespaces, reach, targets }, bindings, roles) {
  const rules = [];
  for (const b of bindings) {
    const ns = nsOf(b);
    if (!reach.includes(ns)) continue;
    const ref = b.spec?.roleRef;
    const found = roles.find((r) => nsOf(r) === ns && r.metadata?.name === ref?.name);
    if (!found) continue;
    const granted = list(found.spec?.rules);
    // a grant to the unauthenticated lets anyone in, beside any strict binding
    if (opensToAnyone(b) && granted.some((r) => targets.some((t) => t.verbs.some((v) => covers(r, t, v, true))))) return false;
    if (namespaces.includes(ns)) rules.push(...granted);
  }
  return targets.every((t) => t.verbs.every((v) => rules.some((r) => covers(r, t, v))));
}

// protected: kit releases can be written only by those bound. rolesProtected: the roles that say so
// can be changed only by those bound in default, since a binding in context-kit alone leaves Role and RoleBinding open.
export async function releaseProtection(client) {
  try {
    const [bindings, roles] = await Promise.all([
      client.listAll('/kinds/RoleBinding', { apiVersion: RBAC }),
      client.listAll('/kinds/Role', { apiVersion: RBAC }),
    ]);
    return { protected: protectedBy(RELEASES, bindings.items, roles.items), rolesProtected: protectedBy(ROLES, bindings.items, roles.items) };
  } catch (e) {
    const note = `could not read the access rules: ${e.message}`;
    return { protected: null, rolesProtected: null, note };
  }
}
