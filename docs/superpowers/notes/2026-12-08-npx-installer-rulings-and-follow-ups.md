# npx installer: rulings and follow-ups

This file records what building `@chthonios/context-agents` left behind:
- **Rulings:** decisions taken without asking, while the plan ran.
- **Follow-ups:** known gaps, none blocking the merge.

The build followed this plan and spec:
- Plan: `docs/superpowers/plans/2026-12-07-npx-installer.md`
- Spec: `docs/superpowers/specs/2026-12-07-npx-installer-design.md`

It was merged on 2026-12-08.

## Before publishing

- **License.** There is no LICENSE file and no `license` field in `package.json`. That is the owner's call.
- **Publishing.** `npm publish --access public` for `@chthonios/context-agents` is the owner's step. Until the package is published, the MCP entries that installs write (`npx -y @chthonios/context-agents@0.1.0 mcp`) cannot start.

## Rulings

Each ruling gives what was decided, then what it costs if the decision was wrong.

1. **Order of the config editors.** `edit.js` came with `editJsonc` first; `editTomlBlock` was added in the Codex task. *Cost if wrong:* nothing.
2. **Installer API signatures.** The engine signatures are pinned (`planInstall`, `planUpdate` and `planUninstall` are async and return `{actions, kept}`; `apply` returns `{warnings}`). *Cost if wrong:* cheap rework.
3. **Empty catalogue.** An empty catalogue is never cached, by the MCP server as well as the tools. Test fakes were given a term. *Cost if wrong:* test edits only.
4. **Skill wording.** "A short Python script" became "a short script". *Cost if wrong:* trivial.
5. **`terms search` results.** They now match the MCP `search_terms` tool, not `terms.py`: one catalogue, extra `context:*` terms, curies from the annotation. *Cost if wrong:* candidate lists differ slightly from before.
6. **`check` messages.** Some differ from `check.py`. YAML is read as 1.2, so `yes`/`no` are not booleans, and profile headers are sent on lookups. *Cost if wrong:* some messages read differently.
7. **Schema error wording.** The common keywords (length, pattern, min/max, items, anyOf/oneOf) use jsonschema's wording; rarer keywords keep ajv's. *Cost if wrong:* cheap.
8. **Graph-view asset path.** The path in the graph-view skill was stale between Tasks 5 and 7, and was fixed when the Python was deleted. *Cost if wrong:* nothing.
9. **Neo4j numbers.** The int/float difference is lost: `1.0` loads as `"1"`, while `null` still gives `"None"` as in Python. This is documented and pinned by a test. *Cost if wrong:* integer-valued floats load as `"1"`.
10. **Render parity test.** It was removed along with the Python. Byte parity had been verified before the Python was deleted. *Cost if wrong:* nothing.
11. **Test command.** The installer tests run as `node --test test/install/*.test.js`, because Node 24 rejects a bare directory. *Cost if wrong:* nothing.
12. **What uninstall removes.** The manifest records what an install created (the config file, parent objects and keys, folders), and uninstall removes them when they are empty or hold only our entries. *Cost if wrong:* an empty `{"mcpServers":{}}` or an empty skills folder could remain.
13. **JSONC edits.** `editJsonc` re-parses its own output and handles trailing commas; removal used to produce `{,}`. *Cost if wrong:* an `opencode.jsonc` could be corrupted, then rolled back.
14. **OpenCode duplicate skills.** Whether OpenCode de-duplicates same-name skills couldn't be verified read-only. Whenever all three harnesses are chosen, install warns that OpenCode may list each skill twice, and `status` shows the note. *Cost if wrong:* a harmless warning.
15. **Kept skill folders.** When uninstall keeps hand-modified skill folders, it rewrites the manifest to list only those folders, so a later uninstall still finds them. *Cost if wrong:* a leftover manifest to delete.
16. **Non-interactive `install` with no flags.** It follows the committed project manifest (the spec's teammate flow) instead of exiting 2. *Cost if wrong:* CI installs follow the manifest instead of failing.
17. **Failure messages.** They name the verb: `update failed at:` and `uninstall failed at:`. *Cost if wrong:* nothing.
18. **Profile headers.** A profile's headers are sent only when the effective base equals that profile's `baseUrl`. Otherwise no headers are sent and a warning is printed. This amends the plan's constraint that headers come from the selected profile. *Cost if wrong:* pointing `--base` at a mirror of your own server needs a profile of its own.
19. **Version re-exec.** Re-running at the manifest's version happens only for project installs. *Cost if wrong:* a global install at a newer version runs at the newer version.
20. **License field.** No `license` field was added. *Cost if wrong:* the owner adds one before publishing.

## Follow-ups (not blocking)

### From the final review

- **Whitespace in empty objects.** An empty object written over several lines (`{\n}`) comes back as `{}` after install then uninstall. Only whitespace is affected.
- **`mcp --help`.** It starts the server. It should print usage when stdin is a terminal.
- **`--help` on tools.** `terms --help` and `check --help` exit 2.
- **Claude entries at another version.** After a hand-run `claude mcp add` at one version, an `update` to a newer version still asks to adopt the entry. Accepting any entry of the `npx -y @chthonios/context-agents@<semver> mcp [--profile x]` shape would remove that friction.
- **Trailing comment placement.** When our entry is added after a property that has a trailing comment, the comment ends up after our entry. The file still round-trips byte for byte.
- **`--adopt` help.** It should say that adopting overwrites a hand-written Codex table, and that uninstall then removes it for good.

### From the per-task reviews

These are minor. Some may have been resolved by later tasks.

- **MCP server and cache.**
  - The log prefix is still `chthonios-mcp:`.
  - `transport.onclose` is set before `connect`.
  - `schemas()` has no in-flight dedupe.
  - A 404 from the kinds endpoints propagates raw.
  - A negative or zero `CHTHONIOS_CACHE_TTL_HOURS` is accepted.
  - The empty-catalogue message interpolates a count that is always 0.
- **`terms`.**
  - `--limit` is parsed loosely: `1e2` and `""` pass.
  - Flags meant for other subcommands are accepted silently.
  - `--with` on a resource without a namespace gives `undefined:name`.
  - Bool and dict output differs from Python's repr.
- **`check`.**
  - One failing `ajv.addSchema` aborts the whole run.
  - `--offline --refresh` ignores `--refresh`.
  - There is dead NaN code at `check.js` around lines 368-376.
  - `gYearMonth` accepts a leading `-`.
  - Combinator collapse misses `$ref` branches.
- **`render`.**
  - Dead test helpers.
  - The `sourceValue` prefix match has no `/` boundary.
  - No tests for `--glossary`, `--subject`, `--link-base`, `--document-path`, or replacing an earlier view.
  - The external client refuses cross-origin redirects, such as CDN hops.
- **`neo4j`.**
  - A prompt with no TTY on stdin returns empty, so `echo y | … --wipe` refuses.
  - Connection-error mapping is broader than Python's.
  - Sorting is by UTF-16 code unit rather than code point.
- **Skills.**
  - Prose still says "script(s)" for the Node tools (corpus `SKILL.md` around line 23, graph-view around lines 34 and 36).
  - The "no python" test bans the word anywhere.
- **Engine.**
  - A `.chth-ctx.bak` left by a crashed run is deleted silently.
  - Symlinks inside skill folders are excluded from the hash.
  - User fields added inside our own entry are removed with it.
- **Claude adapter.**
  - `cliHas` spawns synchronously, with no timeout.
  - An unparseable foreign entry under our name (for example an `http` type) is removed for good on install or update.
  - A failed restore re-add is swallowed.
  - `parseGet` splits args on whitespace.
  - The `fake-bin.js` interpolation is unescaped.
- **Codex adapter.**
  - The closer `indexOf` can match a longer line.
  - No tests for a hand-edited marker or a block in the middle of the file.
- **OpenCode adapter.** `onPath` is duplicated between `claude.js` and `opencode.js`.
- **Commands.**
  - A prompted base URL is not validated.
  - `commands.js` is about 450 lines and could be split per command.
  - A manifest without a valid `harnesses` gives a misleading message.
  - The re-exec passes `--scope` but not `--harness`.
  - The chmod-based manifest-write test fails when run as root.
  - The foreign-entries block is noisy on "up to date".
  - Test gaps: interactive adopt, re-exec flag appending, no OpenCode warning with only two harnesses.
