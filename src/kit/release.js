import { isRef } from '../mcp/refs.js';
import { isItemName, KIT_API, KIT_NAMESPACE, kitRef, versionItem } from './version.js';

const show = (v) => JSON.stringify(v);

// the server holds a scalar, {value} or a one-element list
function plain(v) {
  const x = Array.isArray(v) && v.length === 1 ? v[0] : v;
  return x !== null && typeof x === 'object' && !Array.isArray(x) && 'value' in x ? x.value : x;
}

const isTrue = (v) => plain(v) === true || plain(v) === 'true';

function versionOf(ref, what) {
  const r = plain(ref);
  if (!isRef(r) || r.namespace !== KIT_NAMESPACE || r.apiVersion !== KIT_API || r.kind !== 'Version') {
    throw new Error(`${what} ${show(r)} must refer to a Version in ${KIT_NAMESPACE} (${KIT_API})`);
  }
  if (!versionItem(r.name)) throw new Error(`${what}: ${show(r.name)} is not a valid version name: release a valid version to replace it`);
  return r.name;
}

// A Release that cannot be read comes back with version: null and a problem, so that it cannot hide the others.
export function readRelease(resource) {
  const name = resource?.metadata?.name;
  const retired = isTrue(resource?.spec?.owl?.deprecated);
  try {
    if (typeof name !== 'string') throw new Error('a Release has no name');
    if (!isItemName(name)) throw new Error(`Release ${show(name)} needs a plain item name without the "chth-ctx-" prefix`);
    const k = resource.spec?.kit ?? {};
    if (k.releases === undefined) throw new Error(`Release ${name} has no releases: release a version of ${name} to replace it`);
    const out = { name, version: versionOf(k.releases, `Release ${name}: releases`) };
    if (k.previous !== undefined) out.previous = versionOf(k.previous, `Release ${name}: previous`);
    const reason = plain(k.reason);
    if (typeof reason === 'string') out.reason = reason;
    return { ...out, retired };
  } catch (e) {
    return { name: typeof name === 'string' ? name : null, version: null, problem: e.message, retired };
  }
}

export function buildRelease({ name, version, previous, reason, retired }) {
  const kit = { releases: kitRef('Version', version), reason };
  if (previous) kit.previous = kitRef('Version', previous);
  return {
    apiVersion: KIT_API, kind: 'Release', metadata: { name, namespace: KIT_NAMESPACE },
    spec: { kit, ...(retired ? { owl: { deprecated: true } } : {}) },
  };
}
