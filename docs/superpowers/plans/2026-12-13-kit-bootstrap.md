# Kit bootstrap and seeding implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can seed or upgrade the four packaged skills on a server. Claude Code, Codex and OpenCode each get one entry point that discovers and loads them during a session.

**Architecture:** Keep the four sources in npm for publication and fallback. Add a CLI command over the existing kit store. Separate the installer's one bootstrap skill from the package catalogue and use the manifest to migrate existing installations.

**Tech Stack:** Node 20, ESM, node:test, existing Clack prompts, MCP SDK and fake service. No new dependencies.

**Spec:** [The agent kit on the server](../specs/2026-12-13-agent-kit-design.md), step 3, especially Bootstrap, Trust and Tests. Hook dispatch, evaluation, service deployment and changes to live access policies are separate work.

## Global Constraints

- macOS and Linux only. Run from any directory. Use the service as the sole source of vocabulary and supply apiVersion on kind requests.
- Use `context-kit` and `kit.chthonios.org/v1`. Never delete kit resources or rewrite a Version. Preserve verified bytes, content hashes, revision history and retirement.
- Only a person explicitly invoking `chth-ctx kit publish` seeds the service. Installation, update, MCP startup and bootstrap never seed it.
- Keep explicit profile settings and unrelated config intact. Never print header values. Test with isolated homes and the fake server. No tests depend on the developer's installations or live services.
- The package contains ingest, ingest-api, reconcile and research as originals. Only `chth-ctx-skills` is installed into a harness. Refer to skills by their full prefixed names in skill text.

## Review Focus

1. A person has already improved, rolled back or retired a release. Publishing a package must preserve that decision.
2. A prior run failed after uploading a version. Retrying must reuse identical content and report what remains.
3. A dry run or alternative base URL must neither mutate the service nor leak profile credentials.
4. An old project installation has an edited skill, possibly shared by two harnesses. Its files and ownership must survive an unattended update.
5. A remote profile has no kit preference. First use should default to text, preserve other profiles and avoid repeated prompts.

## Decisions for review

- **Seed ownership.** Use an exact reason on the Release, `Seeded by @chthonios/context-agents@<version> sha256=<full hash>`. Compare against the referenced Version's verified hash and the incoming package version. This travels with the server. A local receipt is machine-specific. An annotation alone can survive unrelated writes because the service merges annotations. Do not infer ownership from a Version change note or a short hash. This convention conveys intent, not authorization. Release permissions remain the service's responsibility.
- **Conservative upgrades.** Only advance a known seed from a strictly earlier package release. Use numeric major, minor and patch ordering for normal npm releases. If the ordering is ambiguous, including unsupported prerelease syntax, report divergence. Never promote an older package over a newer one. Keep the release reason and history unchanged when the content is identical.
- **Conflicts.** Publish a differing package as a candidate, even on divergence. Link to the known earlier package version when established. Without a known packaged ancestor, publish it as an independent root. Never claim a package revised somebody else's work. Keep ordinary MCP revision requirements unchanged.
- **Concurrent writes.** Re-read the release after document verification immediately before a write. If it changed, leave it alone and report the candidate. This reduces the race window. The current API cannot guarantee an atomic compare-and-set, so avoid simultaneous release writers and document that limitation.

---

### Task 1: Seed and safely advance package versions

**Files:** Create `src/kit/seed.js` and `test/kit/seed.test.js`. Modify `src/kit/store.js` and `test/kit/store.test.js`.

**Interfaces:** Consume `packagedKit()` from `src/kit/packaged.js`, with each entry's verified version definition and original bytes. Export `seedKit(store, { dryRun = false, packageVersion = VERSION, copies = packagedKit() } = {})` returning an ordered array of `{name, version, before, action, detail?}`. Actions are `seed`, `advance`, `unchanged`, `diverged`, `retired` or `failed`. Use the same actions in preview and execution. Report failures per item.

- [ ] **1. Write failing tests.** Use the fake server and two package fixtures with different content. Check all four first releases, metadata, dependencies, raw placeholders and hashes. Assert the following properties, using the fake request log for writes.

```js
assert.deepEqual(first.map(r => r.action), Array(4).fill('seed'));
assert.deepEqual(retry.map(r => r.action), Array(4).fill('unchanged'));
assert.equal(writesAfterRetry, writesAfterFirst);
assert.equal(upgraded.previous, oldVersion.name);
assert.equal(upgraded.version, newVersion.name);
assert.equal(candidate.hash, newVersion.hash);
assert.deepEqual(await store.release('research'), humanRelease);
```

  Include a manual rollback, retirement, missing or malformed seed reason, mismatched full hash, same-version rebuild, downgrade, numeric ordering of 1.0.9 and 1.0.10, unrelated drafts without a release, and a release changed during verification. Reject wrong kinds, unreadable release state and failed integrity checks. Fail a release after successful publication and retry. Verify dry run sends zero POSTs.

- [ ] **2. Run** `node --test test/kit/seed.test.js test/kit/store.test.js`. Expect the missing seed implementation to fail.
- [ ] **3. Implement** a store method `publishPackaged(copy, { parent, dryRun })` for a packaged entry and optional verified parent Version. Share the existing item, document and immutable Version write path with ordinary publish. Build from the packaged definition without inheriting unrelated metadata. Validate file bytes and expected identity before writing. Keep the independent-root exception private to package seeding. Leave ordinary publish and release call signatures compatible.
- [ ] **4. Implement** `seedKit`. Process ingest before dependents. On an empty item publish and release. With no release and only the identical packaged candidate from a prior attempt, verify and finish the seed. With unrelated drafts and no release, leave them unreleased. Handle the remaining states as above. Check for a changed release immediately before POST using a guard in the existing release path. Avoid claiming that a failed row was released. Make retries safe and include both candidate and current names in conflict reports.
- [ ] **5. Verify** `node --test test/kit/*.test.js test/mcp/tools-kit.test.js` passes. Commit the four files with `feat(kit): seed packaged versions and preserve independent releases`.

### Task 2: Expose the person's seeding command

**Files:** Modify `bin/cli.js`, `test/cli.test.js`, `README.md` and `docs/mcp.md`. Create `src/commands/kit.js` and `test/commands/kit.test.js`.

**Interfaces:** Export `run(argv): Promise<number>` as the CLI expects. Use `openTarget({base, profile})` from `src/tools/runtime.js`, `KitStore` and Task 1's `seedKit`. Use `cliCommand` without a profile in the store constructor and the configured cache root.

- [ ] **1. Test** CLI dispatch and help, the command from outside the repository, a fake first publication, preview, partial refusal, repeat and divergence. Use asynchronous child processes so the fake service can answer. Exercise `--base`, `CHTHONIOS_BASE`, `--profile` and config selection.

```js
assert.equal(preview.code, 0);
assert.equal(fake.requests.filter(r => r.method === 'POST').length, 0);
assert.ok(fake.requests.every(r => !r.headers.authorization)); // different base
assert.match(conflict.stdout, /research.*diverged/);
assert.equal(partial.code, 1);
assert.equal(badFlag.code, 2);
```

- [ ] **2. Run** `node --test test/cli.test.js test/commands/kit.test.js`. Expect the unknown command failure.
- [ ] **3. Implement** `chth-ctx kit publish [--dry-run] [--profile NAME] [--base URL]`. Support help at both levels. Require the publish subcommand. Print the target without credentials and one line per item, including the current and proposed versions and guidance on resolving divergence. Distinguish preview from writes. Return 0 for a completed run including intentional skips, 1 for operational failures, 2 for usage errors. Document first seed, upgrades, retries, role requirements and concurrent writer limitations.
- [ ] **4. Run** both test files again and check `node bin/cli.js kit publish --help`. Expect success and no network request for help. Commit as `feat(cli): add kit publish and dry run`.

### Task 3: Install one bootstrap skill and migrate the old four

**Files:** Create `skills/skills/SKILL.md`. Modify `src/install/{skills,engine,commands}.js`, `scripts/dev-skills.js`, `test/install/{skills,engine,commands}.test.js`, `test/pack.test.js`, `README.md`, `docs/mcp.md` and `AGENTS.md`. Keep `src/kit/packaged.js` consuming only the original four.

**Interfaces:** Keep `SKILLS` and `renderSkills({cli, profile})` for the original four and development rendering. Add `BOOTSTRAP = 'skills'` and `renderBootstrap({cli, profile})` returning the same Map shape with one entry. The installer writes only the latter. Its manifest allowlist accepts both generations. Development rendering includes both.

- [ ] **1. Test** project and global installation, shared paths, migration, status, uninstall, rollback and adoption. Use legacy manifests with unchanged and edited directories. Check interactive refusal, explicit approval, unattended preservation, dry run and rerun. Retain original skill reference and navigation tests.

```js
assert.deepEqual([...renderBootstrap({cli: CLI}).keys()], ['chth-ctx-skills']);
assert.deepEqual([...packagedKit().keys()], ['ingest', 'ingest-api', 'reconcile', 'research']);
assert.equal(fs.readFileSync(editedFile, 'utf8'), originalUserEdit);
assert.ok(updated.entries.some(e => e.path === editedPath));
assert.ok(shipped.includes('skills/skills/SKILL.md'));
```

- [ ] **2. Run** `node --test test/install/*.test.js test/pack.test.js`. Expect failures for the missing bootstrap and old installation layout.
- [ ] **3. Write** the bootstrap with front matter naming `chth-ctx-skills`. Include concrete triggers for corpus ingestion, contracts, reconciliation and research. Explain `find_skills`, `load_skill`, following relative references from dir, handling requirements and warnings, session pins and recording execution.kit. Explain editing originals, previewing revisions and leaving release decisions to a person. No hooks or implicit publication.
- [ ] **4. Implement** the rendering split and reuse existing manifest removal, conflict, rollback and kept-entry behavior. Keep project version pinning, profile forwarding and shared folder deduplication. Update help and docs for migration and all three harnesses.
- [ ] **5. Verify** the installer tests plus `node --test test/kit/packaged.test.js test/mcp/tools-kit.test.js test/pack.test.js` pass. Commit as `feat(install): migrate static skills to chth-ctx-skills`.

### Task 4: Remember the remote trust choice

**Files:** Modify `src/install/{profile-config,prompts,commands}.js`, `test/install/commands.test.js` and `docs/mcp.md`. Create `test/install/profile-config.test.js`.

**Interfaces:** Pass the install's selected profile to `ensureProfileConfig` and expose an injected `prompts.kit()` returning `'text' | 'full' | 'off' | null`. Use the existing profile resolution and `defaultKit` rules.

- [ ] **1. Test** new and existing remote profiles, explicit settings, local defaults, custom config paths, environment substitutions, cancellation, concurrent edits, repeat installs and unattended installs. Include an already up-to-date installation with a missing preference. No prompt or profile write under dry run.

```js
assert.equal(saved.profiles.remote.kit, 'text');
assert.deepEqual(saved.profiles.other, previous.profiles.other);
assert.deepEqual(saved.profiles.remote.headers, previous.profiles.remote.headers);
assert.equal(kitPromptCountAfterTwoInstalls, 1);
assert.equal(afterCancelled, beforeCancelled);
```

- [ ] **2. Run** `node --test test/install/profile-config.test.js test/install/commands.test.js`. Expect missing-choice failures.
- [ ] **3. Implement** an interactive choice for an unset nonlocal profile with text initially selected. Describe full script access, text omissions and packaged-only loading. Persist only an affirmative selection to the user's config, preserving literal placeholders, permissions and all unrelated values. Refuse to overwrite a changed file. Never save expanded credentials. Keep the existing no-config offer, skip on cancellation, and retain safe defaults in unattended mode. A no-op install can still offer the missing choice. Update and uninstall never seed or remove the user's config.
- [ ] **4. Verify** `npm test` on Node 20 passes. Commit as `feat(install): remember remote kit trust per profile`.

## Final verification

- [ ] Run the full suite on Node 20, check the package contents with `npm pack --dry-run --json` and run `git diff --check` against the branch base.
- [ ] In an isolated home and project, exercise installation and migration. With a fake service and two independent MCP sessions, seed the four skills, improve and release research in one session and load it in the other. Verify the first session retains its pin and the next package upgrade preserves the human release.
- [ ] Confirm the original four still work through packaged fallback with the service unavailable. Confirm an untrusted remote profile defaults to text and off makes no discovery or load requests.
- [ ] Keep any real seeding and release of the four skills separate from automated verification. An actual research release affects all readers of that server.
