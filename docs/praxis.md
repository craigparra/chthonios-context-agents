# Praxes

A praxis is one area of agent work, such as poetry or programming. It is a `Praxis` resource
(`agent.chthonios.org/v1`) in `context-requests`: a manifest of the kit items it uses, and the routes and rules it owns.

- **It uses kit items.** `agent.uses` lists each persona and skill its routes need, as `PersonaProfile/<name>` or
  `Skill/<name>`. Kit items are released on their own, and several praxes may share one, so a praxis never owns them.
- **It owns routes and rules.** Each carries the label `praxis: <name>`. Routes go in `context-requests`. Rules go in
  `agent`, with the label `agent-rules: active` as well, so the rule session `agent-rules` runs them.
- **It may need another praxis.** `agent.needs` names each one, which must be installed first.

Results of its routes carry the same label, so a praxis's work can be listed by it.

## The folder

A praxis is kept as a folder, as in `chthonios-context-praxes`.

| File | Holds |
|---|---|
| `praxis.yaml` | One `Praxis`, without a namespace. `agent.routes` and `agent.rules` are filled in from the other files |
| `routes.yaml` | Its `AgentRoute`s, without a namespace |
| `rules.yaml` | Its `RuleSet`s, if it has any |

An empty list is left out of the `Praxis`, because the pack's schema refuses one.

## The commands

Each takes `--profile NAME` and `--base URL`, as [the other commands](cli.md) do. Exit 0 means done, 1 refused or
failed, and 2 a usage error.

```sh
chth-ctx praxis install ./poetry --dry-run
chth-ctx praxis install ./poetry
chth-ctx praxis list
chth-ctx praxis status poetry
chth-ctx praxis remove poetry
```

**`install DIR`** applies the routes and rules, then the `Praxis`. It writes nothing, and exits 1, while:

- an item in `uses` has no release. It prints the `chth-ctx kit publish` and `chth-ctx kit release` steps for each;
- a praxis in `needs` isn't installed;
- a route or rule of the same name belongs to another praxis, or to none;
- another route already matches one of its tasks, because the agent server fails a request that two routes match.

Installing again updates the praxis, and deletes any route or rule it owns that the folder no longer has. It finds
them by label. `--dry-run` prints what it would apply and remove.

**`install` never publishes or releases a kit item.** That is a person's decision, made with
[`chth-ctx kit`](kit.md).

**`list`** prints each installed praxis with its version and description, and whether every item it uses is still released. `unreleased` names any that aren't.

**`status NAME`** prints whether each item in `uses` is released, and the routes and rules the praxis owns. It exits 1
if the praxis isn't installed or an item isn't released.

**`remove NAME`** deletes the praxis's routes, rules and `Praxis`, and leaves the kit as it is. It refuses while another
installed praxis needs it.
