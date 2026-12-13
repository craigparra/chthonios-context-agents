import { KIT_API, KIT_NAMESPACE } from './version.js';

const RBAC = 'rbac.chthonios.org/v1';
const KIT_GROUP = KIT_API.split('/')[0];
const lc = (s) => String(s ?? '').toLowerCase();
// no namespace and `default` are both global
const nsOf = (r) => (lc(r.metadata?.namespace) === 'default' ? '' : lc(r.metadata?.namespace));
const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

// The server compares verbs, groups, resources and role names exactly, so a plural or another case doesn't match.
// resourceNames limits a rule to those names; `any` ignores that, for who could write at all.
function covers(rule, verb, any = false) {
  return list(rule?.apiGroups).some((g) => g === '*' || g === KIT_GROUP)
    && list(rule.resources).some((r) => r === '*' || r === 'Release')
    && list(rule.verbs).some((v) => v === '*' || v === verb)
    && (any || list(rule.resourceNames).length === 0 || list(rule.resourceNames).includes('*'));
}

const opensToAnyone = (b) => list(b.spec?.subjects).some((s) => lc(s?.kind) === 'group' && lc(s.name) === 'system:unauthenticated');

// A verb on a kind is open to everyone until some rule covers it, so a release is protected only when
// create and update are each covered by a binding that applies in context-kit (or globally).
export async function releaseProtection(client) {
  try {
    const [bindings, roles] = await Promise.all([
      client.listAll('/kinds/RoleBinding', { apiVersion: RBAC }),
      client.listAll('/kinds/Role', { apiVersion: RBAC }),
    ]);
    const rules = [];
    for (const b of bindings.items) {
      const ns = nsOf(b);
      if (ns !== lc(KIT_NAMESPACE) && ns !== '') continue;
      const ref = b.spec?.roleRef;
      const found = roles.items.find((r) => nsOf(r) === ns && r.metadata?.name === ref?.name);
      if (!found) continue;
      const granted = list(found.spec?.rules);
      // a grant to the unauthenticated lets anyone in, beside any strict binding
      if (opensToAnyone(b) && granted.some((r) => ['create', 'update'].some((v) => covers(r, v, true)))) return { protected: false };
      rules.push(...granted);
    }
    return { protected: ['create', 'update'].every((v) => rules.some((r) => covers(r, v))) };
  } catch (e) {
    return { protected: null, note: `could not read the access rules: ${e.message}` };
  }
}
