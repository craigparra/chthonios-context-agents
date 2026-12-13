import { KIT_API, KIT_NAMESPACE } from './version.js';

const RBAC = 'rbac.chthonios.org/v1';
const KIT_GROUP = KIT_API.split('/')[0];
const lc = (s) => String(s ?? '').toLowerCase();
// no namespace and `default` are both global
const nsOf = (r) => (lc(r.metadata?.namespace) === 'default' ? '' : lc(r.metadata?.namespace));
const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function covers(rule, verb) {
  return list(rule?.apiGroups).some((g) => g === '*' || lc(g) === KIT_GROUP)
    && list(rule.resources).some((r) => r === '*' || ['release', 'releases'].includes(lc(r)))
    && list(rule.verbs).some((v) => v === '*' || lc(v) === verb)
    && (list(rule.resourceNames).length === 0 || list(rule.resourceNames).includes('*'));
}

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
      if (lc(ref?.kind) !== 'role') continue;
      const found = roles.items.find((r) => nsOf(r) === ns && lc(r.metadata?.name) === lc(ref.name));
      if (found) rules.push(...list(found.spec?.rules));
    }
    return { protected: ['create', 'update'].every((v) => rules.some((r) => covers(r, v))) };
  } catch (e) {
    return { protected: null, note: `could not read the access rules: ${e.message}` };
  }
}
