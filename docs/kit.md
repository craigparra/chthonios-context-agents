# The kit

The kit is the set of skills, hook handlers and personas that agents load from the Chthonios service. Every agent on a
server gets the version a person released, with no copy to update on each machine.

- [How it works](#how-it-works)
- [Trust](#trust)
- [Load a skill](#load-a-skill)
- [Publish your own skill](#publish-your-own-skill)
- [Improve a skill](#improve-a-skill)
- [Roll back or retire](#roll-back-or-retire)
- [Seed or upgrade a server](#seed-or-upgrade-a-server)
- [Manage the kit from the command line](#manage-the-kit-from-the-command-line)

## How it works

| Word | Means |
|---|---|
| Item | A `Skill`, a `HookHandler` or a `PersonaProfile` |
| Version | One set of files for an item. It never changes. Its name is the item's name and a hash, such as `review-api-0123456789ab` |
| Draft | A version nobody has released. Agents load it only by its version name |
| Release | The version of an item that agents load by default |

The kit lives in the namespace `context-kit`, in the API `kit.chthonios.org/v1`. Nothing there is deleted, so you can
always return to an earlier version.

Publishing and releasing are separate steps. An agent may publish a draft when you ask. The release is a person's
decision, because it changes what every agent on the server does.

### Packaged copies

This package carries its own copies of `ingest`, `ingest-api`, `reconcile` and `research`. An agent gets one when the
service cannot be read, when it has no release of that item, or when the profile turns the kit off. The result then says
`source: "packaged"` and why. A retired item has no stand-in.

## Trust

A skill can carry scripts, and a hook handler is a program. The profile's `kit` setting says how much of that to accept.

| Value | Effect | Default for |
|---|---|---|
| `full` | Loads skills with their scripts. Hook handlers may run after [further checks](hooks.md#before-you-enable-handlers) | A server on this machine |
| `text` | Loads skills without their scripts. Ignores hook handlers | Any other server |
| `off` | Uses only the packaged skills and sends no request to find or load one | |

> **Choose `full` only for a server whose releases you would run as yourself.** Check who can release on it first.

Set `kit` in the [profile](configure.md#profiles). An interactive install asks once for a remote profile that has no
setting. It suggests `text`. Other commands, and an install with `--yes` or `--dry-run`, never change it.

With `text`, only `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.ttl` and `.csv` files are written, and a skill whose main
file is a script is refused. The result lists what was left out under `omitted`.

`off` does not block `publish_skill` or `release_skill`. Those still write if your account may.

## Load a skill

The installed skill `chth-ctx-skills` does this for the agent.

1. `find_skills` with `{"type":"Skill"}` lists what is released.
2. `load_skill` with a name, such as `chth-ctx-reconcile`, returns the main text and `dir`, the folder that holds the
   skill's files. Relative paths in the text start from `dir`.
3. The agent loads anything listed in `requires`, and checks `warnings` for programs this machine lacks.

Every file's hash is checked. If one differs, the load fails and nothing is written. No tool runs a script. The agent
runs it in your shell, under your normal permissions. Do not edit `dir`, because each load restores it.

### Pins

The MCP server keeps the first version of each item it loads, per profile, until it stops. A release during your session
does not change the instructions halfway through. The result names the newer version in `newer`. Give `version` to switch.

Retiring an item takes effect at once, pinned or not.

## Publish your own skill

Start with a folder that holds a `SKILL.md`. Put a `description` in its YAML front matter, saying when to use it.
Replace `shared` with your profile.

1. Preview. This writes nothing.

   ```sh
   chth-ctx kit publish ./review-api --profile shared --dry-run
   ```

2. Check the target URL, the version and the file list.

   > **Everyone who can read the server can read these files.** Remove any secrets. Files that Git ignores are included.
   > Hidden files, links and `node_modules` are not.

3. Publish the draft.

   ```sh
   chth-ctx kit publish ./review-api --profile shared --change "Initial API review"
   ```

   It prints `version=` and the version's name. Use that name below.

4. Pull the draft into an empty folder and read it.

   ```sh
   chth-ctx kit pull review-api ./inspect --version review-api-0123456789ab --profile shared
   ```

5. Release it.

   ```sh
   chth-ctx kit release review-api-0123456789ab --reason "Reviewed" --profile shared
   ```

6. Check that it is listed.

   ```sh
   chth-ctx kit list --profile shared
   ```

Names use lowercase letters, digits and single hyphens, up to 60 characters. A version holds up to 200 files and 5 MiB.

## Improve a skill

Pull the version on the server, edit it, and say which version you started from. Replace the version below with the one
`pull` prints.

```sh
chth-ctx kit pull review-api ./review-api --profile shared
chth-ctx kit publish ./review-api --revises review-api-0123456789ab --profile shared --dry-run
chth-ctx kit publish ./review-api --revises review-api-0123456789ab --profile shared --change "Check deprecated operations"
```

Then review and release it as above. Keep the `{{CLI}}` placeholders, which each machine fills in when it loads the skill.

- A pull that would leave files out under `text` fails. Use a profile with `kit: "full"`, if you trust the server.
- To merge several versions, repeat `--revises`.
- If two people revise the same version, both drafts are kept. Neither overwrites the other.
- If you publish content that already exists, you get the existing version back.

### Ask an agent to do it

An agent can use the MCP tools for the same steps.

1. `load_skill` with `editDir` set to a new or empty folder. If the result lists anything under `omitted`, stop.
   Publishing that folder would remove those files.
2. Edit the files in that folder.
3. `publish_skill` with the folder, `revises`, a `change` note and `dryRun: true`.
4. `publish_skill` again without `dryRun`.
5. A person releases it.

### Start from a packaged copy

If the skill you loaded was packaged, the server may not know its version.

1. Give the packaged version as `revises` in a dry run.
2. If the server says the item has no versions, leave `revises` out. Pass the `requires` list that `load_skill` returned,
   so the dependencies carry over.
3. If the item has other versions, the error names the newest. Load that version into a fresh `editDir`, check that its
   `source` is `server`, make your edits there and use it as `revises`.

## Roll back or retire

Release an earlier version to roll back.

```sh
chth-ctx kit release review-api-0123456789ab --reason "Return to the reviewed version" --profile shared
```

Retire an item to stop agents finding it. Its versions can still be loaded by name, and releasing one brings it back.

```sh
chth-ctx kit retire review-api --reason "Replaced by review-contracts" --profile shared
```

## Seed or upgrade a server

A new server has no skills, so agents use the packaged copies. `kit publish` without a folder puts the four packaged
skills on the server and releases them. Nothing else does this: not install, not update and not starting a session.

You need the kit vocabulary loaded on the service, and permission to
[publish and release](kit-access.md#who-needs-what). Run it again after you upgrade this package.

```sh
chth-ctx kit publish --profile shared --dry-run
chth-ctx kit publish --profile shared
```

The preview shows the target, and the current and proposed versions. Each item ends in one of these states.

| State | Means |
|---|---|
| `seed` | Published and released for the first time |
| `unchanged` | The same version is already released |
| `advance` | Upgraded from the version an earlier package seeded |
| `diverged` | Published as a draft, because someone released, rolled back or drafted a version of their own. Compare the two, merge what you want and release the result |
| `retired` | Left retired |
| `failed` | Not finished. Fix the problem and run the command again. It reuses what was already uploaded |

Do not release from two places at once. The command checks the release just before it writes, but the service cannot make
the check and the write one step.

## Manage the kit from the command line

Every command takes `--profile NAME` and `--base URL`.
[Which server is used](configure.md#which-server-is-used) explains how they combine.

| Command | Does |
|---|---|
| `chth-ctx kit list [QUERY] [--type TYPE]` | Lists released items and any packaged stand-ins. Put quotes around several words |
| `chth-ctx kit pull NAME DIR [--version VERSION]` | Exports the original files to a new or empty folder |
| `chth-ctx kit publish DIR --dry-run` | Shows what would be published |
| `chth-ctx kit publish DIR --change NOTE` | Publishes a draft |
| `chth-ctx kit release VERSION --reason TEXT` | Releases that exact version |
| `chth-ctx kit retire NAME --reason TEXT` | Retires an item |
| `chth-ctx kit publish` | [Seeds or upgrades](#seed-or-upgrade-a-server) the packaged skills |

These options describe the item when you publish a folder.

| Option | Sets | Default for a new item |
|---|---|---|
| `--name NAME` | The item's name | The folder's name |
| `--type TYPE` | `Skill`, `HookHandler` or `PersonaProfile` | `Skill` |
| `--description TEXT` | What it does and when to use it | The main file's front matter |
| `--main FILE` | The main file | `SKILL.md`, or `PERSONA.md` for a persona. A handler must name one |
| `--event EVENT` | The [event](hooks.md#events) a handler answers | None. A handler must name one |
| `--matcher REGEX` | The tool names a handler answers | None |
| `--requires ITEM` | Another item it needs, such as `ingest` or `PersonaProfile/reviewer`. Repeat for more | None |
| `--runtime PROGRAM` | A program its scripts need. Repeat for more | None |
| `--revises VERSION` | The version you started from. Repeat to merge | |

When you revise an item, anything you leave out comes from the earlier version. A list you give replaces the earlier
list. To empty one, use `--clear-requires`, `--clear-runtime` or `--matcher ""`.

This previews a persona and a hook handler.

```sh
chth-ctx kit publish ./reviewer --type PersonaProfile --profile shared --dry-run
chth-ctx kit publish ./baseline-hint --type HookHandler --main hint.cjs --event SessionStart \
  --description "Remind the agent to check the corpus baseline" --profile shared --dry-run
```

Releasing a handler can run code on every machine that trusts the server. Read [Session hooks](hooks.md) first.

The exit code is 0 for success, including items skipped on purpose, 1 for a failure and 2 for incorrect usage.
