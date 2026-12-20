# Develop and release

How to work on this repository, test it and publish the package. To use the package, start with [Install](install.md).

- [Set up](#set-up)
- [Layout](#layout)
- [Test](#test)
- [Run the worked examples](#run-the-worked-examples)
- [Write documentation](#write-documentation)
- [Release](#release)

You need Node.js 20 or later. The [agent guide](../AGENTS.md) has the rules for changes.

## Set up

```sh
git clone https://github.com/craigparra/chthonios-context-agents.git
cd chthonios-context-agents
npm install
npm run dev:skills
```

`dev:skills` renders all five skills into `.claude/skills/`, which Git ignores, so Claude Code can use them here. The
checked-in `.mcp.json` runs the MCP server from your working copy.

Run the command from the checkout with `node bin/cli.js`.

## Layout

| Path | Holds |
|---|---|
| `bin/cli.js` | The entry point for both command names |
| `src/commands/` | One thin module per command |
| `src/mcp/` | The [MCP server](mcp.md) |
| `src/kit/` | The [kit](kit.md): publish, release, find and load |
| `src/hooks/` | The [session hook](hooks.md) dispatcher |
| `src/install/` | The [installer](install.md), with one adapter per agent |
| `src/tools/` | `extract`, `terms` and `check` |
| `src/ledger/` | Splitting a source into units and accounting for them |
| `src/review/`, `src/trial/`, `src/scorecard/`, `src/benchmark/`, `src/evaluation/`, `src/selection/` | The [offline workflows](offline.md) |
| `skills/` | Skill sources, with `{{CLI}}` where the command goes |
| `test/` | Tests, laid out like `src/` |
| `docs/superpowers/` | Design records. They describe decisions at the time and are not kept current |

## Test

```sh
npm test
```

The tests use an in-process fake server, so no service is needed. To run one part, name its files.

```sh
node --test test/mcp/*.test.js
```

`test/pack.test.js` checks what the npm package contains. Documentation and tests are left out of it, except the README.

## Run the worked examples

Three scripts run the larger offline workflows with made-up data and check the results. They use temporary folders and
remove them.

```sh
node scripts/benchmark-example.js bin/cli.js
node scripts/evaluation-example.js bin/cli.js
node scripts/selection-example.js bin/cli.js
```

To test the package as users get it, pack it, install the archive in a temporary folder and pass the path of the
installed `chth-ctx` instead.

## Write documentation

- Give each page one subject. Say what it covers in the first lines, then list its sections.
- Use plain words and short sentences. Address the reader as "you".
- Put the condition before the instruction, and a warning before the step it applies to.
- Run every command you change.
- Put shared rules on one page and link to it. [Offline measurement](offline.md#rules-for-every-file) and
  [configuration](configure.md) do this.
- Use full GitHub URLs in the README, because npm shows it without the other pages.

## Release

Releases go to npm's `next` tag, and `latest` moves with it. The automatic publishing workflow in `.github/workflows` is disabled.

1. Check the published versions and the one in `package.json`.

   ```sh
   npm view @chthonios/context-agents dist-tags
   ```

2. If the version is already published, advance it once.

   ```sh
   npm version patch --no-git-tag-version
   ```

3. Write the release notes in `docs/releases/`, and update the version and link in the README and in
   [the MCP example](mcp.md#register-it-by-hand).
4. Test and pack.

   ```sh
   npm test
   npm pack
   ```

5. Install the archive in a clean folder and try it.
6. Push the source and the documentation. The README on npm links to the `main` branch.
7. Publish the archive you tested.

   ```sh
   npm publish ./chthonios-context-agents-<version>.tgz --access public --tag next
   npm dist-tag add @chthonios/context-agents@<version> latest
   ```

8. Check the result.

   ```sh
   npx @chthonios/context-agents@next --version
   ```

If the packaged skills changed, a person can then [upgrade each server's kit](kit.md#seed-or-upgrade-a-server).
