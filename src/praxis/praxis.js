// Installs a praxis: one area of agent work, kept as a folder of chthonios-context-praxes. A praxis uses kit items it
// doesn't own, and owns the routes and rules that carry its label, praxis: <name>. Installing never publishes or
// releases a kit item. It refuses while an item is unreleased, a praxis it needs is missing, or a route or rule of the
// same name belongs to something else.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ChthoniosError } from '../mcp/client.js';

const AGENT = 'agent.chthonios.org/v1';
const CORE = 'iac.chthonios.org/v1';
const KIT = 'kit.chthonios.org/v1';
const REQUESTS = 'context-requests';
const RULES = 'agent';
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const USES = /^(Skill|PersonaProfile)\/([a-z0-9]+(-[a-z0-9]+)*)$/;
const LIST = ['uses', 'needs', 'routes', 'rules'];

const at = (ns, kind, name) => `/namespaces/${encodeURIComponent(ns)}/${kind}${name ? `/${encodeURIComponent(name)}` : ''}`;

async function orNull(promise) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}

const all = async (client, ns, kind, apiVersion) => (await orNull(client.listAll(at(ns, kind), { apiVersion })))?.items ?? [];

function readDocs(file, required) {
  if (!fs.existsSync(file)) {
    if (required) throw new Error(`${path.basename(file)} is missing from the praxis folder`);
    return [];
  }
  return YAML.parseAllDocuments(fs.readFileSync(file, 'utf8')).map((d) => {
    if (d.errors.length) throw new Error(`${path.basename(file)}: ${d.errors[0].message}`);
    return d.toJS();
  }).filter(Boolean);
}

// Reads a praxis folder: praxis.yaml, routes.yaml and an optional rules.yaml.
export function readFolder(dir) {
  const [praxis, ...extra] = readDocs(path.join(dir, 'praxis.yaml'), true);
  if (!praxis || extra.length || praxis.apiVersion !== AGENT || praxis.kind !== 'Praxis') throw new Error('praxis.yaml must hold one Praxis');
  const name = praxis.metadata?.name;
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('the Praxis needs a lower-case name');
  const agent = praxis.spec?.agent ?? {};
  for (const key of LIST) if (agent[key] !== undefined && !(Array.isArray(agent[key]) && agent[key].every((v) => typeof v === 'string'))) {
    throw new Error(`agent.${key} must be a list of names`);
  }
  for (const item of agent.uses ?? []) if (!USES.test(item)) throw new Error(`uses ${item} is not Skill/<name> or PersonaProfile/<name>`);
  const routes = readDocs(path.join(dir, 'routes.yaml'), true);
  const rules = readDocs(path.join(dir, 'rules.yaml'), false);
  for (const r of routes) if (r.apiVersion !== AGENT || r.kind !== 'AgentRoute' || !NAME.test(r.metadata?.name ?? '')) throw new Error('routes.yaml may hold only named AgentRoutes');
  for (const r of rules) if (r.apiVersion !== CORE || r.kind !== 'RuleSet' || !NAME.test(r.metadata?.name ?? '')) throw new Error('rules.yaml may hold only named RuleSets');
  return { name, praxis, routes, rules };
}

const owner = (doc) => doc.metadata?.labels?.praxis;

// What installing the folder would do. Nothing is written.
export async function planInstall(client, dir) {
  const { name, praxis, routes, rules } = readFolder(dir);
  const label = (doc, ns, more = {}) => ({ ...doc, metadata: { ...doc.metadata, namespace: ns, labels: { ...doc.metadata.labels, ...more, praxis: name } } });
  const ownedRoutes = routes.map((r) => label(r, REQUESTS));
  const ownedRules = rules.map((r) => label(r, RULES, { 'agent-rules': 'active' }));
  const agent = { ...praxis.spec?.agent, routes: routes.map((r) => r.metadata.name), rules: rules.map((r) => r.metadata.name) };
  // The pack's schema refuses an empty list, so an empty one is left out.
  for (const key of LIST) if (!agent[key]?.length) delete agent[key];
  const manifest = label({ ...praxis, spec: { ...praxis.spec, agent } }, REQUESTS);

  const missing = [];
  for (const item of agent.uses ?? []) {
    const [, , itemName] = USES.exec(item);
    if (!(await orNull(client.get(at('context-kit', 'Release', itemName), { apiVersion: KIT })))) missing.push(item);
  }
  for (const need of agent.needs ?? []) {
    if (!(await orNull(client.get(at(REQUESTS, 'Praxis', need), { apiVersion: AGENT })))) missing.push(`Praxis/${need}`);
  }

  const conflicts = [];
  const haveRoutes = await all(client, REQUESTS, 'AgentRoute', AGENT);
  const haveRules = await all(client, RULES, 'RuleSet', CORE);
  const clash = (kind, have, wanted) => {
    for (const doc of wanted) {
      const found = have.find((h) => h.metadata.name === doc.metadata.name);
      if (found && owner(found) !== name) conflicts.push(`${kind} ${doc.metadata.name} belongs to ${owner(found) ? `praxis ${owner(found)}` : 'no praxis'}`);
    }
  };
  clash('AgentRoute', haveRoutes, ownedRoutes);
  clash('RuleSet', haveRules, ownedRules);
  // The agent server fails a request that two routes match, so a task must stay with one route.
  for (const r of ownedRoutes) {
    for (const h of haveRoutes) {
      if (owner(h) !== name && h.metadata.name !== r.metadata.name && h.spec?.agent?.task === r.spec?.agent?.task) {
        conflicts.push(`AgentRoute ${h.metadata.name} already matches task ${r.spec.agent.task}`);
      }
    }
  }

  const keep = new Set([...ownedRoutes, ...ownedRules].map((d) => `${d.kind}/${d.metadata.name}`));
  const remove = [...haveRoutes, ...haveRules].filter((d) => owner(d) === name && !keep.has(`${d.kind}/${d.metadata.name}`))
    .map((d) => ({ kind: d.kind, name: d.metadata.name }));
  return { name, apply: [...ownedRoutes, ...ownedRules, manifest], remove, missing, conflicts };
}

function refusal(plan, dir) {
  const lines = [`praxis ${plan.name} is not installed.`];
  for (const item of plan.missing) {
    const [kind, itemName] = item.split('/');
    if (kind === 'Praxis') lines.push(`  needs praxis ${itemName}: install it first`);
    else lines.push(`  ${item} is not released. From the folder that holds it:`,
      `    chth-ctx kit publish <folder of ${itemName}> --name ${itemName}${kind === 'PersonaProfile' ? ' --type PersonaProfile' : ''} --change "<what changed>"`,
      `    chth-ctx kit release <the version publish prints> --reason "<why>"`);
  }
  for (const c of plan.conflicts) lines.push(`  conflict: ${c}`);
  if (dir) lines.push(`  folder: ${dir}`);
  return lines.join('\n');
}

const doomed = (d) => d.kind === 'RuleSet' ? at(RULES, 'RuleSet', d.name) : at(REQUESTS, d.kind, d.name);
const apiOf = (kind) => (kind === 'RuleSet' ? CORE : AGENT);

// Installs or updates the praxis in dir. With dryRun, returns the plan and writes nothing.
export async function install(client, dir, { dryRun = false } = {}) {
  const plan = await planInstall(client, dir);
  if (plan.missing.length || plan.conflicts.length) return { ok: false, plan, message: refusal(plan, dir) };
  if (dryRun) return { ok: true, plan, dryRun: true };
  const applied = await client.applyYaml(plan.apply);
  if (applied.missing.length) {
    return { ok: false, plan, message: `the Chthonios server did not store ${applied.missing.map((m) => `${m.kind} ${m.name}`).join(', ')}. Run the install again` };
  }
  if (applied.refused.length) {
    const why = [...new Set([...applied.batches, ...applied.reapplyBatches].filter((b) => b.error).map((b) => `${b.status}: ${b.error}`))].join('; ');
    return { ok: false, plan, message: `the Chthonios server refused a request with ${applied.refused.map((m) => `${m.kind} ${m.name}`).join(', ')} (${why}). Nothing was removed. Run the install again once that is put right` };
  }
  for (const d of plan.remove) await client.del(doomed(d), { apiVersion: apiOf(d.kind) });
  return { ok: true, plan };
}

const isReleased = async (client, item) =>
  !!(await orNull(client.get(at('context-kit', 'Release', item.split('/')[1]), { apiVersion: KIT })));

// Each installed praxis, with its version, its description, and whether everything it uses is still released.
export async function list(client) {
  const out = [];
  for (const p of await all(client, REQUESTS, 'Praxis', AGENT)) {
    const d = p.spec?.dcterms?.description;
    const unreleased = [];
    for (const item of p.spec?.agent?.uses ?? []) if (!(await isReleased(client, item))) unreleased.push(item);
    out.push({ name: p.metadata.name, version: p.spec?.agent?.version, description: typeof d === 'string' ? d : d?.value,
      released: !unreleased.length, unreleased });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

// Whether the praxis is installed, and whether each item it uses is released.
export async function status(client, name) {
  const p = await orNull(client.get(at(REQUESTS, 'Praxis', name), { apiVersion: AGENT }));
  if (!p) return { name, installed: false };
  const uses = [];
  for (const item of p.spec?.agent?.uses ?? []) {
    uses.push({ item, released: await isReleased(client, item) });
  }
  const routes = (await all(client, REQUESTS, 'AgentRoute', AGENT)).filter((r) => owner(r) === name).map((r) => r.metadata.name);
  const rules = (await all(client, RULES, 'RuleSet', CORE)).filter((r) => owner(r) === name).map((r) => r.metadata.name);
  return { name, installed: true, version: p.spec?.agent?.version, uses, routes, rules };
}

// Deletes what the praxis owns, found by its label, and then the Praxis. Kit items stay.
export async function remove(client, name) {
  const praxes = await all(client, REQUESTS, 'Praxis', AGENT);
  if (!praxes.some((p) => p.metadata.name === name)) return { ok: false, message: `praxis ${name} is not installed` };
  const needing = praxes.filter((p) => p.metadata.name !== name && (p.spec?.agent?.needs ?? []).includes(name));
  if (needing.length) return { ok: false, message: needing.map((p) => `${p.metadata.name} needs ${name}`).join('; ') + '. Remove it first' };
  const owned = [...await all(client, REQUESTS, 'AgentRoute', AGENT), ...await all(client, RULES, 'RuleSet', CORE)]
    .filter((d) => owner(d) === name).map((d) => ({ kind: d.kind, name: d.metadata.name }));
  for (const d of owned) await client.del(doomed(d), { apiVersion: apiOf(d.kind) });
  await client.del(at(REQUESTS, 'Praxis', name), { apiVersion: AGENT });
  return { ok: true, removed: owned };
}
