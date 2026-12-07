# `@chthonios/context-agents` npx installer: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish one npm package, `@chthonios/context-agents`. It carries the MCP server and the skill tools (ported from Python to Node), and has an installer that adds, updates and removes the `chth-ctx-*` skills and the `chthonios-context` MCP server in Claude Code, Codex and OpenCode, globally or per project.

**Architecture:**
- `mcp/` is folded into a single package at the repo root.
- The Python skill scripts become subcommands of `bin/cli.js` and share the MCP server's client, cache and config.
- The installer works in three stages:
  1. It plans actions over all selected harnesses.
  2. It applies them with backups and rollback.
  3. It records them in a manifest, which `update`, `uninstall` and `status` work from.
- Each harness is a small adapter.

**Tech stack:**
- Node ≥ 20, ESM, `node --test`.
- Existing: `@modelcontextprotocol/sdk`, `yaml`, `zod`.
- New: `ajv` (8.x, `ajv/dist/2020`), `neo4j-driver` (6.x), `jsonc-parser` (3.x), `smol-toml` (1.x), `@clack/prompts` (1.x).

**Spec:** `docs/superpowers/specs/2026-12-07-npx-installer-design.md`. Read it before starting any task.

## Global constraints

- Package name `@chthonios/context-agents`. Bins: `chthonios-context-agents` and `chth-ctx`, both `bin/cli.js`. Engines: `node >=20`.
- Skill names: `chth-ctx-corpus-to-statements`, `chth-ctx-graph-view`, `chth-ctx-neo4j-export`. MCP server key: `chthonios-context`.
- MCP entry: `command: "npx"`, `args: ["-y", "@chthonios/context-agents@<version>", "mcp"]`, plus `"--profile", "<name>"` when installed with `--profile`.
- Manifest paths:
  - global: `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json`
  - project: `<project>/.chthonios-context.json`
- The MCP profile config stays at `~/.config/chthonios-mcp/config.json`. It is never overwritten, and created only when the user agrees.
- macOS and Linux only. No Windows code paths, `cmd /c`, or backslash handling.
- Clean installs only: no detection or migration of legacy `chthonios` keys or unprefixed skill folders.
- A project install commits everything. Nothing is added to `.gitignore`.
- The tools keep their Python counterparts' arguments, defaults, exit codes and output text.
- `--base` resolution for the tools: `--base`, then `CHTHONIOS_BASE`, then the selected profile's `baseUrl`, then `http://localhost:8080/iac`. Headers and `referenceNamespaces` come from the selected profile (`--profile`, then `CHTHONIOS_PROFILE`, then the config default).
- Config edits change only our own entry. Every other byte, comments included, is preserved.
- No `postinstall` scripts and no `sudo`. The installer writes only to harness folders, the manifest path, and (on consent) the MCP profile config.
- Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review focus

1. **Config files with comments and other content.** `opencode.jsonc` with comments and trailing commas, a `config.toml` with other `[mcp_servers.*]` tables and comments, or a `.mcp.json` with other servers. After install and then uninstall, each file must be byte-identical to the original. Tested in Tasks 9–11.
2. **A fresh machine.** The harness config file or its parent folder doesn't exist yet. The installer creates a minimal valid file. Tested in Tasks 9–11.
3. **Running `install` twice.** There must be no duplicate entries, and the second run reports "up to date" and writes nothing. Tested in Task 12.
4. **An installed `SKILL.md` edited by hand, then `uninstall` or `update`.** The hash doesn't match. Under `--yes` the folder is kept and reported; otherwise the installer asks. Tested in Task 8.
5. **A failure partway through.** For example, the `claude` CLI exits non-zero after skill folders were written. Everything is rolled back, and the process exits 1 naming the failed step. Tested in Task 8.

---

### Task 1: One package at the repo root

**Files:**
- Move (`git mv`): `mcp/src/*` → `src/mcp/`, `mcp/test/*` → `test/mcp/`, `mcp/package.json` and `mcp/package-lock.json` → repo root, `mcp/README.md` → `docs/mcp.md`
- Delete: `mcp/bin/chthonios-mcp.js`, `mcp/`
- Create: `bin/cli.js`, `src/version.js`, `test/cli.test.js`
- Modify: `package.json`, `src/mcp/server.js:12` (`VERSION`), `test/mcp/bin.test.js:12` (`BIN`), `.mcp.json`, `.gitignore`

**Interfaces:**
- Produces:
  - `src/version.js`: `export const VERSION: string`, read from `package.json`.
  - `src/version.js`: `export const PACKAGE = '@chthonios/context-agents'`.
  - `bin/cli.js` dispatches `argv[2]` to `src/commands/<name>.js`, whose `export async function run(argv: string[]): Promise<number>` returns the exit code.
  - Known commands: `mcp`, `terms`, `check`, `render`, `neo4j`, `install`, `update`, `uninstall`, `status`. With no subcommand, or when the first argument starts with `-` (other than `--version` and `--help`), it runs `install`.
- `src/commands/mcp.js` contains the body of the old `bin/chthonios-mcp.js`, with these behaviours kept:
  - It passes the remaining argv to `loadConfig` so `--config` and `--profile` still work.
  - It logs to stderr only.
  - Its error prefix becomes `chthonios-context:`.

- [ ] **Step 1: Write the failing tests** in `test/cli.test.js`:
  - `cli --version prints the package version`: spawn `node bin/cli.js --version` and assert stdout is `${pkg.version}\n` and the exit code is 0.
  - `cli unknown subcommand exits 2`: `node bin/cli.js frobnicate` exits 2, and stderr includes `unknown command: frobnicate`.

  In `test/mcp/bin.test.js`, change `BIN` to `bin/cli.js`, prepend `'mcp'` to `args`, and expect the stderr prefix `chthonios-context:`.
- [ ] **Step 2:** Run `npm test`. Expect FAIL: `bin/cli.js` doesn't exist yet.
- [ ] **Step 3: Do the move and update the files.**
  - `package.json`:
    - `name`: `@chthonios/context-agents`
    - `version`: `0.1.0`
    - `bin`: both bin names → `bin/cli.js`
    - `files`: `["bin", "src", "skills", "assets", "README.md"]`
    - `scripts.test`: `node --test`
    - `publishConfig.access`: `public`
  - `server.js`: `VERSION` comes from `src/version.js`, and the server name becomes `chthonios-context`.
  - `.mcp.json`: `{"mcpServers":{"chthonios-context":{"command":"node","args":["bin/cli.js","mcp"]}}}`
  - Run `npm install` at the root.
- [ ] **Step 4:** Run `npm test`. Expect all existing MCP tests and the two new ones to pass.
- [ ] **Step 5: Commit:** `refactor: one package @chthonios/context-agents at the repo root; cli dispatch; mcp subcommand`

### Task 2: The tools' shared runtime and catalogue rules

**Files:**
- Create: `src/tools/runtime.js`, `test/tools/runtime.test.js`
- Modify: `src/mcp/cache.js`
- Test: `test/mcp/cache.test.js`

**Interfaces:**
- Consumes: `loadConfig` and `getProfile` (`src/mcp/config.js`), `Client` (`src/mcp/client.js`), `CatalogueCache` (`src/mcp/cache.js`).
- Produces:
  - `openTarget({ base?: string, profile?: string, env?: object, configPath?: string, homedir?: string }) → { profile, client: Client, cache: CatalogueCache }`. It applies the `--base` resolution from the Global constraints.
  - `CHTHONIOS_REFERENCE_NAMESPACES` (comma-separated) overrides `profile.referenceNamespaces`.
  - `CHTHONIOS_CACHE_TTL_HOURS` overrides `config.cacheTtlHours`.
  - `CatalogueCache.getFresh() → Promise<catalogue>`. For one-shot CLIs, it rebuilds **synchronously** when stale. `get()` keeps the MCP server's stale-while-rebuild behaviour.
  - `CatalogueCache.schemas() → Promise<{ crds: object[], schemas: object[] }>`. It lists `/kinds/CustomResourceDefinition` and `/kinds/ResourceSchema` (`apiVersion=iac.chthonios.org/v1`), and caches them as `schemas.json` in `dir()` under the same TTL. `refresh()` deletes the file.
  - `CatalogueCache.#build()` throws `ChthoniosError` with the message `no context pack at <baseUrl>: <n> terms in the reference namespaces. Check the base URL (it ends in /iac) and that the pack is loaded.` when the built catalogue has zero terms, and **writes nothing**. This rule now applies to the MCP server too.
  - `parseToolArgs(argv, options)`: a thin wrapper over `node:util.parseArgs` that adds the common `--base`, `--profile` and `--refresh` options.

- [ ] **Step 1: Write the failing tests.** Port the cases from `skills/corpus-to-statements/tests/test_catalogue.py` to `test/mcp/cache.test.js`, using `startFake` from `test/mcp/fake-server.js`:
  - `empty catalogue is refused and not cached`: `startFake({})`. `getFresh()` rejects with `/no context pack/`, and `fs.existsSync(path.join(cache.dir(), 'catalogue.json')) === false`.
  - `stale catalogue is rebuilt by getFresh`: build once, rewrite `builtAt` to `now - (ttl + 1h)`, call `getFresh()`, and assert `fake.requests.length` grew. A third call doesn't grow it.
  - `cache key includes reference namespaces`: two profiles that differ only in `referenceNamespaces` give different `dir()` values.

  And in `test/tools/runtime.test.js`:
  - `base precedence`: `--base` beats `CHTHONIOS_BASE`, which beats the profile's `baseUrl`, which beats the default.
  - `profile headers kept when --base overrides`.
- [ ] **Step 2:** Run `node --test test/mcp/cache.test.js test/tools/runtime.test.js`. Expect FAIL.
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4:** Run `npm test`. Expect PASS, with existing MCP tests unaffected.
- [ ] **Step 5: Commit:** `feat(tools): shared runtime; the catalogue is never cached empty; getFresh and schemas for one-shot tools`

### Task 3: `terms` (port of `terms.py`)

**Files:**
- Create: `src/commands/terms.js`, `src/tools/terms.js`, `test/tools/terms.test.js`
- Extend if needed: `test/mcp/fake-server.js`, to serve the fixtures used by `tests/fake_server.py` (`STATEMENTS`, CRDs)

**Interfaces:**
- Consumes: `openTarget`, `parseToolArgs`, `getFresh()`, `searchTerms` / `getTerm` / `subTerms` (`src/mcp/catalogue.js`), `kindSchema()` (`src/mcp/cache.js`).
- Produces: `terms search <words…> [--type class|property|individual] [--with file]… [--limit 12]`, `terms get <curie> [--with file]…`, `terms props <api> <kind> [group]`. These are the Python subcommands, and the output lines are formatted exactly as `terms.py`'s `show()`, `cmd_search`, `cmd_get` and `cmd_props` format them.

- [ ] **Step 1: Write the failing tests.** Port every case in `skills/corpus-to-statements/tests/test_terms.py` to `test/tools/terms.test.js`, keeping the asserted strings verbatim:
  - `foaf:knows  [property, kind ObjectProperty]`
  - `ref: { namespace: dcterms, apiVersion: rdf.chthonios.org/v1, kind: Property, name: title }`
  - `comment: A name given to the resource.`
  - `domain: foaf:Person`, `range: foaf:Person`
  - `foaf: knows, name`, `dcterms: title`
  - The catalogue is cached on the second run.
  - No pack files are read (run with `cwd` set to an empty temp directory).

  Call `run(argv)` in-process and capture stdout.
- [ ] **Step 2:** Run `node --test test/tools/terms.test.js`. Expect FAIL.
- [ ] **Step 3: Implement** by mapping the MCP catalogue's term shape to `terms.py`'s print format. `--with <resources.yaml>` reads local resources the way `terms.py:from_file` does.
- [ ] **Step 4:** Run `node --test test/tools/terms.test.js`. Expect PASS. If a local service is up (`curl -sf http://localhost:8080/iac/namespaces/foaf/Statement?apiVersion=context.chthonios.org/v1 >/dev/null`), also diff `node bin/cli.js terms search person` against `.venv/bin/python -I skills/corpus-to-statements/scripts/terms.py search person`. Expect no differences.
- [ ] **Step 5: Commit:** `feat(tools): terms, ported from terms.py`

### Task 4: `check` (port of `check.py`)

**Files:**
- Create: `src/commands/check.js`, `src/tools/check.js`, `test/tools/check.test.js`

**Interfaces:**
- Consumes: `openTarget`, `getFresh()`, `schemas()`.
- Produces: `check <files…> [--source file]… [--claims dir] [--offline] [--refresh]`, with the same errors, warnings and exit codes as `check.py`.
- Validation uses `Ajv2020` from `ajv/dist/2020`, with every ResourceSchema added by its `$id` (the role `referencing.Registry` plays in `check.py:build_validators`). Set `strict: false`, because the service's schemas are not written for Ajv's strict mode.
- `check.py:on_server` (resolving references that aren't in the cache) becomes a `client.get`, skipped under `--offline`.

- [ ] **Step 1: Write the failing tests.** Port the five cases in `skills/corpus-to-statements/tests/test_check.py` to `test/tools/check.test.js`, with their fixtures and verbatim message fragments (`schema`, `resolves`, `range`, `domain`, `no kind`). Add `exit code is 1 when errors are found, 0 when clean`.
- [ ] **Step 2:** Run `node --test test/tools/check.test.js`. Expect FAIL.
- [ ] **Step 3: Implement**, porting `Ontology`, `literal_problem`, `refs_in` and the `--claims` cross-checks function by function.
- [ ] **Step 4:** Run it again. Expect PASS. Do the live diff against `check.py` on a corpus workspace if one is available.
- [ ] **Step 5: Commit:** `feat(tools): check, ported from check.py, validating with ajv against the service's schemas`

### Task 5: `render` (port of `render.py`)

**Files:**
- Move (`git mv`): `skills/graph-view/assets/*` → `assets/graph-view/`
- Create: `src/commands/render.js`, `src/tools/render.js`, `src/tools/load.js`, `test/tools/render.test.js`, `test/fixtures/statements.yaml`

**Interfaces:**
- Produces:
  - `src/tools/load.js`: `loadInputs(inputs: string[], { client }) → Promise<object[]>`. It accepts a Statements YAML file, a `ResourceList` (JSON or YAML), an API list URL (every page), or a `w=` URL, and de-duplicates by namespace and name. This is `render.py:load` and `fetch`. Task 6 reuses it.
  - `render <inputs…> --title T --out F`, with every other option from `render.py:235-253`, keeping their names and defaults.
  - The template is read from `new URL('../../assets/graph-view/template.html', import.meta.url)`.
- [ ] **Step 1: Write the failing tests** (`render.py` has no tests; these become the contract):
  - `renders a self-contained page`: render `test/fixtures/statements.yaml` with `--created 2026-01-01T00:00:00Z`. The output HTML has no `http(s)://` `<script src`, contains each Statement's subject CURIE, and contains the title.
  - `emits the view's own Statements`: `--emit out.yaml` produces a `bibo:Document` typed `dcmitype:InteractiveResource`, with `dcterms:created` equal to `2026-01-01T00:00:00Z`.
  - `--no-self leaves the view out of the graph`.
  - `URL inputs fetch every page`: against `startFake` with `maxPage: 2` and 5 statements, all 5 appear.
  - `parity with render.py`: if `.venv/bin/python` exists, render the fixture with both implementations, using the same `--created` and `--name`. The `--emit` YAML must be identical, and so must the JSON data block in the HTML. Skip the test otherwise.
- [ ] **Step 2:** Run `node --test test/tools/render.test.js`. Expect FAIL.
- [ ] **Step 3: Implement**, porting `render.py` function by function.
- [ ] **Step 4:** Run it again. Expect PASS, including the parity test.
- [ ] **Step 5: Commit:** `feat(tools): render, ported from render.py; graph-view assets move to assets/`

### Task 6: `neo4j` (port of `load.py` and `mapping.py`)

**Files:**
- Create: `src/commands/neo4j.js`, `src/tools/neo4j/mapping.js`, `src/tools/neo4j/load.js`, `test/tools/neo4j-mapping.test.js`, `test/tools/neo4j-load.test.js`

**Interfaces:**
- Consumes: `loadInputs` (Task 5).
- Produces:
  - `mapping.js`: `uid(ref)`, `curie(ref)`, `isRef(x)`, `literalText(v)`, `statementRef(st)`, `dedupe(sts)`, `buildRows(sts, loadedAt) → { nodes, rels, statements, … }`, and the constants `LABEL`, `REL_TYPE`, `STATEMENT_GROUP`, all as in `mapping.py`.
  - `neo4j [inputs…] [--all] [--base] [--uri] [--user] [--database neo4j] [--replace] [--wipe] [--yes] [--batch 1000] [--dry-run]`, with `NEO4J_PASSWORD` required and never a flag.
- `neo4j-driver` is a regular dependency.
- [ ] **Step 1: Write the failing tests.**
  - Port all cases of `skills/neo4j-export/scripts/test_mapping.py` to `test/tools/neo4j-mapping.test.js`, keeping the values verbatim.
  - Port `test_load.py` to `test/tools/neo4j-load.test.js`. The argument cases always run. The Neo4j cases are skipped unless `NEO4J_TEST_URI` and `NEO4J_TEST_PASSWORD` are set, and write only to `zz-test-*` namespaces.
- [ ] **Step 2:** Run `node --test test/tools/neo4j-*.test.js`. Expect FAIL.
- [ ] **Step 3: Implement**, porting `mapping.py` and `load.py`, with the Cypher text unchanged.
- [ ] **Step 4:** Run it again. Expect PASS, with the load cases skipped when there's no Neo4j.
- [ ] **Step 5: Commit:** `feat(tools): neo4j, ported from load.py and mapping.py`

### Task 7: Skill sources, rendering, and removing Python

**Files:**
- Modify: `skills/*/SKILL.md`, `skills/corpus-to-statements/eval.md`, `skills/corpus-to-statements/patterns.md`
- Delete: `skills/*/scripts/`, `skills/corpus-to-statements/tests/`, the `.venv` lines in `.gitignore`
- Create: `src/install/skills.js`, `scripts/dev-skills.js`, `test/install/skills.test.js`
- Modify: `package.json` (`scripts["dev:skills"]`), `AGENTS.md`, `README.md`
- Replace: the `.claude/skills` symlink, with a gitignored rendered folder

**Interfaces:**
- Produces:
  - `SKILLS = ['corpus-to-statements', 'graph-view', 'neo4j-export']`.
  - `PREFIX = 'chth-ctx-'`.
  - `renderSkills({ cli: string, profile?: string }) → Map<skillDirName, Map<relPath, string>>`. It is pure: it reads `skills/` from the package and writes nothing.
  - `cli` is `npx -y @chthonios/context-agents@<version>` when installing, and `node <abs repo>/bin/cli.js` in dev.
  - Rendering does three things:
    - It replaces `{{CLI}}`, prefixed with `CHTHONIOS_PROFILE=<name> ` when `profile` is given.
    - It prefixes the frontmatter `name`.
    - It rewrites the skill names wherever they stand alone in the text, using the regex `(?<![\w/.-])(corpus-to-statements|graph-view|neo4j-export)(?![\w-])`.
- In the skill sources, the Requirements sections drop Python and the virtualenv. The shell functions become:
  - `terms() { {{CLI}} terms --base "$BASE" "$@"; }`
  - `check() { {{CLI}} check --base "$BASE" "$@"; }`
  - `view() { {{CLI}} render "$@"; }`
  - `neo() { {{CLI}} neo4j "$@"; }`
- References to scripts in the text change: `render.py <file>` → `view <file>`, `check.py` → `check`, and `$SKILL/scripts/...` is removed. "the `chthonios` MCP server" → "the `chthonios-context` MCP server". The test notes in the neo4j skill move to AGENTS.md.

- [ ] **Step 1: Write the failing tests** in `test/install/skills.test.js`:
  - `names are prefixed`: each rendered `SKILL.md` frontmatter `name` matches `/^chth-ctx-/`, and the map keys equal `SKILLS.map(s => PREFIX + s)`.
  - `no placeholders or python remain`: no rendered file contains `{{`, `.venv`, `python` or `scripts/`.
  - `cross-references rewritten`: the rendered `chth-ctx-graph-view/SKILL.md` contains `chth-ctx-corpus-to-statements` and no standalone bare `corpus-to-statements`.
  - `profile prefixes the CLI`: with `profile: 'shared'`, it contains `CHTHONIOS_PROFILE=shared npx -y @chthonios/context-agents@`.
- [ ] **Step 2:** Run `node --test test/install/skills.test.js`. Expect FAIL.
- [ ] **Step 3: Implement** `skills.js`. Edit the skill sources. Write `scripts/dev-skills.js`: it renders with `cli = node <repo>/bin/cli.js` into `.claude/skills/` after removing the symlink, and `.gitignore` gains `.claude/skills/`. Delete the Python files.
- [ ] **Step 4:** Run `npm test && npm run dev:skills && ls .claude/skills`. Expect PASS and three `chth-ctx-*` folders.
- [ ] **Step 5: Update AGENTS.md** (Tests and Skills sections: Node only, `npm run dev:skills`) and README.md (install line `npx @chthonios/context-agents`). Commit: `feat(skills): skills call the package's tools; rendered with prefixed names; Python removed`

### Task 8: The installer core: plan, apply, rollback, manifest

**Files:**
- Create: `src/install/manifest.js`, `src/install/engine.js`, `src/install/paths.js`, `src/install/edit.js`, `test/install/engine.test.js`, `test/install/manifest.test.js`

**Interfaces:**
- `paths.js`:
  - `env = { home, cwd, xdgConfig, codexHome }`, with defaults from `process.env` and `os.homedir()`.
  - `manifestPath(scope, env)`.
  - `skillTargets(harnesses: string[], scope, env) → Array<{ dir: string, harnesses: string[] }>`. The overlap rule:
    - Claude → `.claude/skills` (global `~/.claude/skills`).
    - Codex → `.agents/skills` (global `~/.agents/skills`).
    - OpenCode joins the Claude target if Claude is selected, otherwise the Codex target. If neither is selected, it gets `.opencode/skills` (global `${xdgConfig}/opencode/skills`).
- `manifest.js`:
  - `readManifest(file) → Manifest | null`.
  - `writeManifest(file, m)`, with 2-space JSON and a trailing newline.
  - `hashDir(dir) → string`: sha256 over the sorted relative paths and the contents with CRLF → LF.
  - The manifest shape: `{ version, scope, harnesses: string[], profile?: string, entries: Entry[] }`.
  - `Entry` is one of:
    - `{ type: 'skill-dir', path, harnesses, hash }`
    - `{ type: 'mcp-entry', harness, file?: string, via?: 'cli', key: 'chthonios-context' }`
- `edit.js`:
  - `editJsonc(file, jsonPath: string[], value | undefined) → { before: string | null, after: string }`, using `jsonc-parser`'s `modify` and `applyEdits`, keeping the existing indentation. `undefined` removes the key. A missing file starts from `{}`.
  - `editTomlBlock(file, key, body | undefined)`: see Task 10.
- `engine.js`: the adapter contract every harness implements:

  ```js
  { id: 'claude'|'codex'|'opencode',
    detect(env) → boolean,
    mcpActions(scope, env, entry: { command, args }) → Action[],
    inspect(scope, env) → { ours: Entry[], foreign: string[] } }
  ```

  An `Action` is `{ kind: 'write-dir'|'remove-dir'|'edit-file'|'run', describe: string, do(): Promise<undo> }`.
  - `plan({ harnesses, scope, env, version, profile, manifest }) → Action[]`.
  - `apply(actions) → Promise<void>`. On the first failure, it runs the undo functions of everything already done, in reverse order, then rethrows `InstallError(step, cause)`.
  - Every `edit-file` keeps `<file>.chth-ctx.bak` until the whole run succeeds, then deletes it.
  - `conflicts(plan, manifest) → string[]`: target `chth-ctx-*` folders or `chthonios-context` entries that exist but aren't in the manifest.

- [ ] **Step 1: Write the failing tests.** Use a temp `home` and `cwd`, and a fake adapter whose `run` action can be told to fail.
  - `skillTargets overlap`: `['claude','opencode']` gives one target, `.claude/skills`, with both harnesses. `['codex','opencode']` gives `.agents/skills`. `['opencode']` gives `.opencode/skills`. All three give two targets, `.claude` with claude and opencode, `.agents` with codex.
  - `rollback restores everything on failure` (Review focus 5): pre-create `.mcp.json` with other content, plan skills plus a failing `run`. `apply` rejects with `InstallError`, the skill folders are gone, `.mcp.json` is byte-identical, and no `.bak` remains.
  - `hash ignores line endings`: the same content with CRLF and with LF hashes equally.
  - `modified skill kept under --yes` (Review focus 4): edit an installed `SKILL.md`, then `planUninstall({ yes: true })` leaves that folder and reports it in `kept`.
  - `conflicts reported`: a pre-existing `.claude/skills/chth-ctx-graph-view` with no manifest gives `conflicts()` = `['.claude/skills/chth-ctx-graph-view']`.
  - `editJsonc preserves comments`: a file with comments and trailing commas, add then remove, is byte-identical.
- [ ] **Step 2:** Run `node --test test/install/`. Expect FAIL.
- [ ] **Step 3: Implement.** The skill-dir actions write `renderSkills()` output (Task 7) to `<target>/<skillName>/`. `planUninstall` and `planUpdate` are derived from the manifest: update plans the running version, then adds `remove-*` actions for manifest entries no longer planned.
- [ ] **Step 4:** Run `node --test test/install/`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(install): planning, apply with rollback, manifest and skill targets`

### Task 9: The Claude Code adapter

**Files:**
- Create: `src/install/adapters/claude.js`, `test/install/claude.test.js`, `test/install/fake-bin.js` (writes a fake CLI script to a temp `PATH` folder that logs its argv to a file and exits with a configured code)

**Interfaces:**
- `detect`: `claude` on `PATH`, or `~/.claude` exists.
- Project scope: `editJsonc(<cwd>/.mcp.json, ['mcpServers','chthonios-context'], { command, args })`.
- Global scope: `run claude mcp add --scope user chthonios-context -- <command> <args…>`, undone by `claude mcp remove --scope user chthonios-context`. If `claude` isn't on `PATH`, the action is `skip`: it is reported, and the exact command is printed for the user to run. `inspect` uses `claude mcp get chthonios-context` (exit 0 means present).
- [ ] **Step 1: Write the failing tests.**
  - `project entry added and removed, other servers untouched`: an existing `.mcp.json` with another server is byte-identical after install then uninstall (Review focus 1).
  - `project .mcp.json created when missing` (Review focus 2).
  - `global uses claude mcp add with pinned npx args`: the fake CLI log equals `mcp add --scope user chthonios-context -- npx -y @chthonios/context-agents@0.1.0 mcp`.
  - `global without claude CLI is skipped with the command printed`.
  - `profile appends --profile`.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5: Commit:** `feat(install): claude code adapter`

### Task 10: The Codex adapter

**Files:**
- Create: `src/install/adapters/codex.js`, `test/install/codex.test.js`
- Modify: `src/install/edit.js` (`editTomlBlock`)

**Interfaces:**
- Config file: global `${CODEX_HOME:-~/.codex}/config.toml`, project `<cwd>/.codex/config.toml`.
- `editTomlBlock(file, 'chthonios-context', body | undefined)` writes or removes exactly this block, appended at the end of the file with one blank line before it:

  ```toml
  # >>> chthonios-context (managed by @chthonios/context-agents; edits are overwritten)
  [mcp_servers.chthonios-context]
  command = "npx"
  args = ["-y", "@chthonios/context-agents@0.1.0", "mcp"]
  # <<< chthonios-context
  ```

  - Removal deletes from the opening marker through the closing marker, and the one blank line added before it.
  - After every write, the file is parsed with `smol-toml`. A parse failure undoes the edit and throws.
  - `inspect` reports a `[mcp_servers.chthonios-context]` or `[mcp_servers."chthonios-context"]` table outside the markers as a `foreign` conflict.
- `detect`: `codex` on `PATH`, or `${CODEX_HOME:-~/.codex}` exists.
- For a project install, print: `Codex loads .codex/config.toml only for trusted projects: trust this project in Codex.`
- [ ] **Step 1: Write the failing tests.**
  - `block round-trip keeps comments and other servers byte-identical` (Review focus 1): the fixture has a comment header, `[mcp_servers.other]` and `model = "x"`.
  - `missing file and folder created` (Review focus 2).
  - `reinstall replaces the block, never duplicates`: install with version 0.1.0, then 0.2.0, gives one block containing `@0.2.0`.
  - `foreign table reported as conflict`.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5: Commit:** `feat(install): codex adapter`

### Task 11: The OpenCode adapter

**Files:**
- Create: `src/install/adapters/opencode.js`, `test/install/opencode.test.js`

**Interfaces:**
- Config file:
  - Global: `${xdgConfig}/opencode/opencode.jsonc` if it exists, else `opencode.json` if it exists, else create `opencode.json`.
  - Project: the same order over `<cwd>/opencode.jsonc`, `<cwd>/opencode.json`, `<cwd>/.opencode/opencode.jsonc`, `<cwd>/.opencode/opencode.json`. Create `<cwd>/opencode.json` if none exists.
- Entry: `editJsonc(file, OPENCODE_MCP_PATH.concat('chthonios-context'), { type: 'local', command: [command, ...args] })`, with `export const OPENCODE_MCP_PATH = ['mcp', 'servers']`.
- `detect`: `opencode` on `PATH`, or `${xdgConfig}/opencode` exists.
- [ ] **Step 1: Write the failing tests.**
  - `jsonc with comments and trailing commas is byte-identical after install and uninstall` (Review focus 1).
  - `prefers an existing .jsonc over creating .json`.
  - `creates opencode.json with $schema when none exists` (Review focus 2). The created file is `{"$schema":"https://opencode.ai/config.json","mcp":{"servers":{…}}}`.
- [ ] **Step 2:** Run. Expect FAIL. **Step 3:** Implement. **Step 4:** Run. Expect PASS.
- [ ] **Step 5: Verify against the real OpenCode, if it is installed.** In a temp project, run `node bin/cli.js install --harness opencode --scope project --yes`, then `opencode mcp list`. Expect `chthonios-context` to be listed. If OpenCode reads `mcp.<name>` and not `mcp.servers.<name>`, change `OPENCODE_MCP_PATH` and the test fixtures to match. Also check how OpenCode handles the same skill name in both `.claude/skills` and `.agents/skills`, and record the finding in the commit message.
- [ ] **Step 6: Commit:** `feat(install): opencode adapter`

### Task 12: The `install`, `update`, `uninstall` and `status` commands

**Files:**
- Create: `src/commands/{install,update,uninstall,status}.js`, `src/install/prompts.js`, `src/install/profile-config.js`, `test/install/commands.test.js`

**Interfaces:**
- Flags (via `node:util.parseArgs`): `--harness <list>`, `--scope global|project`, `--profile <name>`, `--yes`, `--adopt`, `--dry-run`. Without a TTY and without `--harness` and `--scope`, exit 2 with `--harness and --scope are required when not running interactively`.
- `prompts.js`, which can be injected for tests: `ask({ detected: string[], defaultScope }) → { scope, harnesses } | null`, built on `@clack/prompts` (`select` for the scope, `multiselect` for the harnesses with the detected ones pre-selected and the others hinted `not detected`, then `confirm` after printing every action's `describe`).
- The default scope is `project` when `<cwd>/.git` exists, otherwise `global`.
- `install` flow:
  1. Read the manifest for the scope.
  2. If it exists and its `version` differs from `VERSION`, and `CHTH_CTX_NO_REEXEC` is unset, re-exec `npx -y @chthonios/context-agents@<manifest.version> install <same args>` with `CHTH_CTX_NO_REEXEC=1` and inherited stdio, and return its exit code.
  3. Plan.
  4. Check for conflicts. If there are any, abort with the list (exit 1), unless `--adopt`, or the user picks adopt at the prompt.
  5. If every planned file already matches the manifest hashes and entries, print `up to date` and exit 0.
  6. Under `--dry-run`, print the plan and exit 0.
  7. Apply, then write the manifest.
  8. Run `profile-config` (`~/.config/chthonios-mcp/config.json` is missing and the session is interactive: ask for a base URL, defaulting to `http://localhost:8080/iac`, and write `{ "profile": "local", "profiles": { "local": { "baseUrl": <url>, "headers": {} } } }`; under `--yes`, print a one-line hint instead).
  9. Warn if the other scope's manifest exists: `also installed <globally|in this project> (<path>): harnesses will see each skill twice`.
- `update`: re-plans from the manifest (its harnesses, scope and profile) with `VERSION`. It needs a manifest, and exits 1 with `nothing installed in <scope> scope` otherwise.
- `uninstall`: `planUninstall` (Task 8), then deletes the manifest.
- `status`: for each scope that has a manifest, prints the version, harnesses and profile, then one line per entry, `ok`, `modified` or `missing`. Exits 0.
- [ ] **Step 1: Write the failing tests.** Run end to end, in-process, with a temp `HOME`, a temp `cwd` holding `.git/`, and fake `claude`, `codex` and `opencode` on `PATH` (`fake-bin.js`):
  - `install all three in project scope writes the expected files and manifest`: `.claude/skills/chth-ctx-*` (3), `.agents/skills/chth-ctx-*` (3), `.mcp.json`, `.codex/config.toml`, `opencode.json`, and a `.chthonios-context.json` listing 2 skill-dir targets × 3 skills plus 3 mcp entries.
  - `second install prints up to date and writes nothing` (Review focus 3): the mtimes are unchanged.
  - `update rewrites the version`: edit the manifest version to `0.0.9` with `CHTH_CTX_NO_REEXEC=1`, run `update`, and the files and manifest say `VERSION`.
  - `uninstall leaves nothing of ours`: no `chth-ctx-*` folders, no `chthonios-context` keys, no manifest. The pre-existing config files are byte-identical.
  - `install with differing manifest version re-execs`: with an injected `exec`, it is called with `npx -y @chthonios/context-agents@0.0.9 install …`.
  - `non-interactive without flags exits 2`.
  - `status reports modified`: after editing an installed `SKILL.md`, the output contains `modified`.
- [ ] **Step 2:** Run `node --test test/install/commands.test.js`. Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`. Expect everything to pass.
- [ ] **Step 5: Commit:** `feat(install): install, update, uninstall and status commands`

### Task 13: Packaging and documentation

**Files:**
- Modify: `README.md`, `AGENTS.md`, `docs/mcp.md`
- Create: `test/pack.test.js`

**Interfaces:**
- `README.md`: what the package is; `npx @chthonios/context-agents` (interactive) and the flag form; the global and project scopes and what a project install commits; `update`, `uninstall` and `status`; the profile config; and that it's macOS and Linux only (Windows users can use WSL).
- `AGENTS.md`: the layout (`bin/`, `src/{mcp,tools,install,commands}`, `skills/`, `assets/`), the tests (`npm test`; the neo4j load tests need `NEO4J_TEST_URI` and `NEO4J_TEST_PASSWORD`), and `npm run dev:skills`. Remove the Python sections.
- `docs/mcp.md`: register it with `npx`, and the server key `chthonios-context`.
- [ ] **Step 1: Write the failing test.** `test/pack.test.js`: `npm pack --dry-run --json` lists `bin/cli.js`, the unrendered skill source `skills/corpus-to-statements/SKILL.md`, `assets/graph-view/template.html` and `src/install/engine.js`, and no `test/` or `docs/` files.
- [ ] **Step 2:** Run. Expect FAIL if `files` is wrong; otherwise go straight to the docs.
- [ ] **Step 3:** Write the docs. Fix `files` if needed.
- [ ] **Step 4: Run `npm test`, then do a manual smoke test.**
  1. `npm pack`.
  2. In a temp git repo, run `npx -y ./chthonios-context-agents-0.1.0.tgz install --harness claude,codex,opencode --scope project --yes`.
  3. `claude mcp list` shows `chthonios-context`.
  4. `codex mcp list` shows it too, once the project is trusted.
  5. Then `uninstall --scope project --yes`, and the folder is clean.
- [ ] **Step 5: Commit:** `docs: install with npx; package layout; Node-only tests`. **Do not publish.** Publishing to npm is the user's step.
