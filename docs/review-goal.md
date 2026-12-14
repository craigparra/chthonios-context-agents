# Review a goal offline

`chth-ctx review-goal CORPUS GOAL_REVISION [--through N]` reconstructs who could act, what work followed and which challenges remained open. A review is a self-contained corpus. The command needs only a file or stdin. It never fetches a reference, runs an agent, loads a service profile or looks for a repository. The optional staging area `chthonios-context-bench` plays no role in replay. Keep expected answers outside the corpus and the measured agent's workspace.

To prepare a workspace, capture an attempt and compare its reported conditions with another, see [offline trials](trial.md). Each run carries its successor review in this same format.

To apply versioned requirements to a finished trial, use [offline scorecards](scorecard.md). An assessment appends an ordinary finding to a successor review. The same challenge, response and resolution records apply.

A [repeated benchmark](benchmark.md) registers its schedule as a finding on the goal before any attempt. Keep that finding in the accepted history when recording work and challenges.

## Try a two-entry review

Run this in a scratch directory with `chth-ctx` on your path. The board sets a target. A checker then questions how to measure it.

```sh
cat > review.jsonl <<'JSON'
{"format":"chthonios-review/1","corpus":"delivery","panel":"board","participants":[{"id":"board","type":"organisation","name":"Board","reviewer":null},{"id":"checker","type":"agent","name":"Checker","reviewer":null}],"sources":[]}
{"pos":1,"at":"2026-12-14T09:00:00Z","id":"D1","actor":"board","kind":"directive","reason":"Avoid missed orders","key":"delivery-time","effect":"Shorten delivery times","beneficiary":"Customers","scope":"Orders","priorities":["Urgent orders first"],"constraints":[],"budget":"One day","guidance":"Measure hours to delivery"}
{"pos":2,"at":"2026-12-14T09:05:00Z","id":"H1","actor":"checker","kind":"challenge","reason":"Set a consistent baseline","target":"D1","grounds":"Start time is unclear","requested":"Define the start","example":"An order arrives before payment clears"}
JSON
chth-ctx review-goal review.jsonl D1 --through 1
chth-ctx review-goal - D1 < review.jsonl
```

At position 1, `openQuestions` is empty. In the second report it contains `H1` with `reviewer: null` and a conflict explaining the missing appointment. The directive stays current.

## Select a history

- Supply a caller-relative or absolute file path, or `-` for stdin. Select a directive or goal by the **entry ID** of a revision that took effect by the cutoff. An older revision remains reviewable after replacement or retirement.
- Give `--through` at most once. Use a decimal integer from 1 to 9007199254740991 without leading zeros. That position must exist. The reader validates every entry through it, ignores later bytes and returns immediately when the cutoff line ends. Send a newline if the writer will stay open. Omit the option to read through EOF.
- Exit 0 produces one newline-terminated JSON object on stdout, even for a disputed history or a failed authority check. Help (`--help` or `-h`) prints usage and exits 0. Unreadable input, invalid history, a missing position or an unavailable revision exits 1. Argument errors exit 2. Errors go to stderr with no partial report.

## Write a corpus

Use UTF-8 JSON Lines with one object per line, no blank lines or extra fields. In the shapes below, `?` marks an optional field and brackets mark arrays. Unless specified, values are nonblank strings. IDs are case-sensitive. Give the corpus, each participant, each source revision and every entry distinct, stable IDs. Renaming or moving the file preserves its identity.

The first object declares `{format, corpus, panel, participants, sources}`.

- `format` is `"chthonios-review/1"`. The author assigns `corpus`. The `panel` ID names a declared organisation.
- `participants` contains `{id, type, name, reviewer}` objects. Use `person`, `agent` or `organisation` for `type`. The reviewer is another participant ID or `null` for no appointment. Self-review conflicts stay visible.
- `sources` contains `{id, revision, description}` objects. Each ID identifies one exact external revision.

Follow with at least one entry. Each has `{pos, at, id, actor, kind, reason, persona?, supports?, refutes?, remedies?}` plus the fields for its kind. Use increasing positive safe integers for `pos`. Use UTC ISO 8601 timestamps ending in `Z` throughout. Times may tie but never decrease. Position breaks ties. The last included entry supplies the cutoff time.

Use participant IDs for `actor`, `owner` and `recipient`. A versioned `persona` describes how a participant acted and has no authority. Record references always name earlier entries by ID. Both `supports` and `refutes` are arrays of observation IDs. The optional `remedies` names a resolution. An input reference is either `{source}` with a declared source ID or `{trial, output}` with a start ID and an output name from its earlier finish.

| Kind | Additional fields |
|---|---|
| `directive` | `key, effect, beneficiary, scope, priorities[], constraints[], budget, guidance, revises?` |
| `goal` | `key, parent, effect, beneficiary, scope, owner, signal, constraints[], grant, revises?` |
| `retire` | `target, grant?` for a directive or goal |
| `withdraw` | `target, grant?` for a grant |
| `grant` | `goal, recipient, actions[], from, until, maxTrials, mayDelegate, grant?` with a boolean delegation flag and optional parent grant |
| `commission` | `goal, grant, recipient, task, permitted[], requested, maxTrials, until` with permitted input references |
| `start` | `commission, inputs` with actual input references in an array, or `null` if unknown. The entry ID identifies the trial. |
| `finish` | `trial, result, outputs[]` with `success` or `failure`. Each output name must be unique within the finish. Different trials can reuse a name. Only the performer can finish, once. |
| `claim` | `increment, goal, circumstances, counterexample` with a subordinate goal as the increment. Give the contribution argument in `reason`. |
| `observation` | `goal, subject, trial?, source, circumstances, measure, value, unit, denominator?, period?` |
| `finding` | `target, interpretation, method, uncertainty, proposal` with a versioned method and both evidence arrays required |
| `challenge` | `target, grounds, requested, example?` with an example or at least one evidence link |
| `response` | `challenge, answer` |
| `resolution` | `challenge, verdict` with `uphold` or `dismiss` |
| `correction` | `target, note` |

An observation names the examined entry in `subject` and an input reference in `source`. When the subject is a start or finish, the reader uses that trial and rejects a conflicting `trial` ID. For other subjects, `trial` is optional. The reader never infers a trial from `source`. Whenever a trial is identified, `goal` must match the exact goal revision on its commission.

The value can be a number, string or boolean. Supply a nonnegative numeric denominator and a `{from, until}` period with increasing instants where applicable.

## Understand the report

The object has the following fields. Lists of entries follow history order. Look up IDs in `records` for the original reasons, guidance and evidence.

| Field | Shape and meaning |
|---|---|
| `corpus`, `cutoff` | Author's corpus ID and `{pos, at}` |
| `goal`, `ancestors` | Selected entry and an array from the root to its parent. Each adds `state` and boolean `requiresJudgement`. |
| `participants` | Relevant participant declarations in declaration order, including reviewers |
| `decisions` | Array of `{id, atDecision, atCutoff, chain, reasons}` for directives, goals, grants, commissions, retirements and withdrawals. Directives and goals add `state` and `requiresJudgement`. The chain lists cited grant IDs from the root. Reasons are strings. |
| `claims`, `findings` | Arrays of claim and finding entries respectively |
| `trials` | Array of `{id, commission, goal, actor, status, reasons, inputs, outputs, result}`. Reasons and output names are arrays. Until completion, outputs are empty and result is `null`. |
| `direct`, `downstream` | Arrays of observations on this revision and on work consuming its outputs respectively. Trial observations include the resolved `trial` ID, `producers` (array of `{trial, output, goal}`) and `unknown` (array of trial IDs with unknown inputs). A zero denominator adds `rate: null`. |
| `disputes` | Challenge entries with `accountable, reviewer, responses, status, resolution, conflicts, remedies`. Accountable and reviewer identify participants. Reviewer and resolution may be `null`. Responses and effective remedies are ID arrays. Conflicts are `{id, reasons}` objects in an array, each with an array of reasons. |
| `openQuestions` | The subset of disputes still open |
| `records` | One array of referenced source declarations followed by relevant original entries, including corrections and ineffective attempts |

### Authority and review

Read `atDecision` for authority then and `atCutoff` for the later mandate check. Both use `within`, `outside` or `indeterminate`, as does trial `status` at start. Only decisions within authority take effect. Goal state is separate and can be `current`, `superseded`, `retired`, `reconsider` for stranded descendants or `ineffective` for a failed attempt.

The panel controls directives and initial grants. Follow one explicit grant chain. The `manage-goals` action covers subordinate goals and `commission` allows commissioning in scope. Delegation requires `mayDelegate` and cannot extend scope, actions, time or limits. Windows include `from` and exclude `until`. A grantor or the panel can withdraw a grant. Reuse a goal's `key` and cite its latest effective revision in `revises`. A goal has one parent and ancestry must be acyclic. Replacement and retirement leave descendants awaiting explicit reconsideration. Corrections only annotate history.

If a replacement attempt omits `revises`, the report for the latest effective revision with that `key` at the time of the attempt shows the failed decision and its reasons. The attempt grants no authority and brings no additional work into the review.

Use a positive safe integer for `maxTrials` per commission. Every attempt by the recipient counts, even a failure. Starts recheck the entire chain and permitted inputs. Started work can finish after authority lapses. The reader flags budgets and prose constraints for human judgement. It cannot verify spending, authenticate participants or grant live permission.

A dispute stays `open` until an independent reviewer appointed for the accountable actor resolves it as `upheld` or `dismissed`. A challenger, accountable actor or assigned performer cannot settle it. Responses alone leave it open. A challenge does not withdraw a mandate. A resolution, an authorised remedy and later evidence of improvement are separate records.

Follow exact consumed outputs across trials to see exposure. An empty input array means known absence, while `null` leaves attribution unknown. Matching output names, shared goals and claims cannot establish use or causation. A missing observation leaves the outcome unknown. A measured zero with no exposure gives no rate. Child results never count as parent outcomes.
