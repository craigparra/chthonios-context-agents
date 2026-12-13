import { isDeepStrictEqual } from 'node:util';
import { PACKAGE, VERSION } from '../version.js';
import { packagedKit } from './packaged.js';
import { compareText, versionItem } from './version.js';

const reason = (version, hash) => `Seeded by ${PACKAGE}@${version} sha256=${hash}`;

// Only exact, normal major.minor.patch releases can establish a strict ordering.
function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return null;
  const numbers = version.split('.').map(Number);
  return numbers.every(Number.isSafeInteger) ? numbers : null;
}

function earlierSeed(release, current, packageVersion) {
  const previous = /@([^ @]+) sha256=/.exec(release.reason)?.[1];
  if (release.reason !== reason(previous, current.hash)) return false;
  const from = parts(previous);
  const to = parts(packageVersion);
  if (!from || !to) return false;
  const i = from.findIndex((n, i) => n !== to[i]);
  return i >= 0 && from[i] < to[i];
}

function checkRelease(name, release) {
  if (!release) return;
  if (release.problem) throw new Error(release.problem);
  if (release.name !== name || versionItem(release.version) !== name || (release.previous && versionItem(release.previous) !== name)) {
    throw new Error(`Release ${name} refers to another item`);
  }
}

async function releasedSkill(store, name, version) {
  const current = await store.version(version);
  if (current?.kind !== 'Skill' || current.item !== name || current.name !== version) {
    throw new Error(`Release ${name} has no matching Skill version`);
  }
  return current;
}

async function seedOne(store, row, copy, packageVersion, dryRun) {
  const { name, version } = row;
  if (copy.version.item !== name) throw new Error(`${version} does not belong to ${name}`);
  const release = await store.release(name);
  checkRelease(name, release);
  let parent;
  if (release) {
    const current = await releasedSkill(store, name, release.version);
    row.before = current.name;
    if (version !== current.name) {
      await store.files(current);
      if (!release.retired && earlierSeed(release, current, packageVersion)) parent = current;
    }
    if (release.retired) row.action = 'retired';
    else if (version === current.name) row.action = 'unchanged';
    else row.action = parent ? 'advance' : 'diverged';
  } else {
    const drafts = await store.versions(name);
    if (drafts.some((v) => v.kind !== 'Skill')) throw new Error(`${name} has non-Skill versions`);
    const other = drafts.find((v) => v.name !== version);
    row.action = other ? 'diverged' : 'seed';
    if (other) row.detail = `Unreleased draft ${other.name} exists`;
  }

  await store.publishPackaged(copy, { parent, dryRun });
  if (dryRun || !['seed', 'advance'].includes(row.action)) return;
  const marker = reason(packageVersion, copy.version.hash);
  const [result] = await store.setReleases([{ name, version }], marker, undefined, (latest) => {
    checkRelease(name, latest);
    return isDeepStrictEqual(release, latest);
  });
  if (result.conflict) {
    row.before = null;
    if (result.before) row.before = (await releasedSkill(store, name, result.before)).name;
    row.action = 'diverged';
    row.detail = 'Release changed during publication';
    return;
  }
  const saved = await store.release(name);
  checkRelease(name, saved);
  if (saved?.version !== version || saved.retired || saved.reason !== marker || saved.previous !== release?.version) {
    throw new Error(`Could not verify Release ${name} after publication`);
  }
}

export async function seedKit(store, { dryRun = false, packageVersion = VERSION, copies = packagedKit() } = {}) {
  const rows = [];
  // Name order puts ingest before its dependents ingest-api and reconcile.
  const ordered = [...copies].sort(([a], [b]) => compareText(a, b));
  for (const [name, copy] of ordered) {
    const row = { name, version: copy?.version?.name ?? null, before: null };
    try {
      await seedOne(store, row, copy, packageVersion, dryRun);
    } catch (error) {
      row.action = 'failed';
      row.detail = error.message;
    }
    rows.push(row);
  }
  return rows;
}
