# Review a goal

`chth-ctx review-goal` replays a goal from a local history file. It shows who could act, what work followed, and which
challenges were still open at a point you choose.

```text
chth-ctx review-goal CORPUS GOAL_REVISION [--through N]
```

- [Try a two-entry review](#try-a-two-entry-review)
- [Choose what to replay](#choose-what-to-replay)
- [Write a corpus](#write-a-corpus)
- [Understand the report](#understand-the-report)
- [Authority and review](#authority-and-review)
- [Outcomes and attribution](#outcomes-and-attribution)

The other [offline workflows](offline.md) all add to this same file.

## Try a two-entry review

Run this in an empty folder. If `chth-ctx` is not [on your path](cli.md#run-it), put `npx @chthonios/context-agents@next`
in its place. The board sets a target. A checker then questions how to measure it.

```sh
cat > review.jsonl <<'JSON'
{"format":"chthonios-review/1","corpus":"delivery","panel":"board","participants":[{"id":"board","type":"organisation","name":"Board","reviewer":null},{"id":"checker","type":"agent","name":"Checker","reviewer":null}],"sources":[]}
{"pos":1,"at":"2026-12-14T09:00:00Z","id":"D1","actor":"board","kind":"directive","reason":"Avoid missed orders","key":"delivery-time","effect":"Shorten delivery times","beneficiary":"Customers","scope":"Orders","priorities":["Urgent orders first"],"constraints":[],"budget":"One day","guidance":"Measure hours to delivery"}
{"pos":2,"at":"2026-12-14T09:05:00Z","id":"H1","actor":"checker","kind":"challenge","reason":"Set a consistent baseline","target":"D1","grounds":"Start time is unclear","requested":"Define the start","example":"An order arrives before payment clears"}
JSON
chth-ctx review-goal review.jsonl D1 --through 1
chth-ctx review-goal - D1 < review.jsonl
```

The first command stops at position 1, so `openQuestions` is empty. The second reads the same file from stdin, to the
end. Its `openQuestions` holds the challenge `H1`, with `reviewer: null` and a conflict that says nobody was appointed to
review it. The directive stays in force. A challenge does not cancel a decision.

## Choose what to replay

- **The file:** give a path, or `-` for stdin.
- **The goal:** give the entry ID of a directive or goal that took effect by the cutoff. You can still review an old
  revision after it is replaced or retired.
- **The cutoff:** `--through N` stops after position N, which must exist. N is a whole number from 1 to
  9007199254740991, without leading zeros. Leave it out to read everything.

With `--through`, the command checks every entry up to the cutoff and ignores the rest. It returns as soon as that line
ends, so a program that keeps stdin open must send the newline.

Exit codes are the [same for all offline commands](offline.md#results-and-exit-codes). A disputed history still exits
with 0. An invalid history, a missing position or an unknown goal exits with 1.

## Write a corpus

A corpus is a JSON Lines file. The first line describes it. Every other line is one entry, in order. The
[rules for every file](offline.md#rules-for-every-file) apply. There are no blank lines, and IDs are case-sensitive.
Renaming or moving the file does not change its identity.

Below, `?` marks an optional field and `[]` an array. Other values are text unless the page says otherwise.

### The first line

| Field | Holds |
|---|---|
| `format` | `"chthonios-review/1"` |
| `corpus` | The ID you give this corpus |
| `panel` | The ID of the organisation that sets goals |
| `participants[]` | `{id, type, name, reviewer}`. `type` is `person`, `agent` or `organisation`. `reviewer` is another participant's ID, or `null` if nobody is appointed |
| `sources[]` | `{id, revision, description}`. Each ID stands for one exact revision of something outside the file |

Give every participant, source and entry its own ID and never reuse one. If somebody reviews their own work, the report
shows the conflict.

### Entries

Every entry has these fields, plus those for its kind.

| Field | Holds |
|---|---|
| `pos` | A positive whole number, larger than the one before |
| `at` | The time. It may repeat but never go back. `pos` breaks ties |
| `id`, `actor`, `kind`, `reason` | Its ID, the participant who acted, its kind and why |
| `persona?` | A versioned description of how the actor worked. It gives no authority |
| `supports?[]`, `refutes?[]` | IDs of observations |
| `remedies?` | The ID of a resolution this entry acts on |

An entry can refer only to earlier ones.

| Kind | Additional fields |
|---|---|
| `directive` | `key, effect, beneficiary, scope, priorities[], constraints[], budget, guidance, revises?` |
| `goal` | `key, parent, effect, beneficiary, scope, owner, signal, constraints[], grant, revises?` |
| `retire` | `target, grant?`. The target is a directive or goal |
| `withdraw` | `target, grant?`. The target is a grant |
| `grant` | `goal, recipient, actions[], from, until, maxTrials, mayDelegate, grant?`. `mayDelegate` is a boolean. `grant` is the parent grant |
| `commission` | `goal, grant, recipient, task, permitted[], requested, maxTrials, until`. `permitted` lists input references |
| `start` | `commission, inputs`. `inputs` is an array of the references really used, or `null` if unknown. The entry's ID is the trial's ID |
| `finish` | `trial, result, outputs[]`. `result` is `success` or `failure`. Output names are unique within the trial. Only the performer can finish, once |
| `claim` | `increment, goal, circumstances, counterexample`. `increment` is a subordinate goal. `reason` argues how it contributes |
| `observation` | `goal, subject, trial?, source, circumstances, measure, value, unit, denominator?, period?` |
| `finding` | `target, interpretation, method, uncertainty, proposal`. Needs a versioned method and both `supports` and `refutes` |
| `challenge` | `target, grounds, requested, example?`. Needs an example or at least one evidence link |
| `response` | `challenge, answer` |
| `resolution` | `challenge, verdict`. `verdict` is `uphold` or `dismiss` |
| `correction` | `target, note` |

**Input references.** Write `{source}` with a declared source ID, or `{trial, output}` with a start ID and an output name
from its finish.

**Observations.** `subject` names the entry that was examined. `source` is an input reference.

- If the subject is a start or a finish, the trial comes from it, and a different `trial` is an error. For any other
  subject, `trial` is optional. It is never guessed from `source`.
- If there is a trial, `goal` must be the exact goal revision on its commission.
- `value` is a number, text or a boolean. `denominator` is a number, zero or more. `period` is `{from, until}`, with
  `until` later.

## Understand the report

Lists follow the order of the history. Look up an ID in `records` for the original reasons and evidence.

| Field | Holds |
|---|---|
| `corpus`, `cutoff` | The corpus ID, and the last entry read as `{pos, at}` |
| `goal`, `ancestors` | The goal, and its parents from the root down. Each has `state` and `requiresJudgement` |
| `participants` | The participants involved, with their reviewers |
| `decisions` | `{id, atDecision, atCutoff, chain, reasons}` for each directive, goal, grant, commission, retirement and withdrawal. Directives and goals add `state` and `requiresJudgement`. `chain` lists the grants relied on, from the root |
| `claims`, `findings` | Those entries |
| `trials` | `{id, commission, goal, actor, status, reasons, inputs, outputs, result}`. Until a trial finishes, `outputs` is empty and `result` is `null` |
| `direct` | Observations on this goal revision |
| `downstream` | Observations on work that used its outputs |
| `disputes` | Challenges, with `accountable, reviewer, responses, status, resolution, conflicts, remedies`. `conflicts` is an array of `{id, reasons}` |
| `openQuestions` | The disputes still open |
| `records` | The sources and original entries involved, including corrections and attempts that had no effect |

In `direct` and `downstream`, an observation of a trial also has its `trial` ID, the `producers` of its inputs as
`{trial, output, goal}`, and `unknown`, the trials whose inputs are not known. A denominator of zero gives `rate: null`.

## Authority and review

### Was the decision allowed?

`atDecision` answers for the time it was made. `atCutoff` answers for the cutoff. Both, and a trial's `status`, are one of
`within`, `outside` or `indeterminate`. Only a decision that was within authority takes effect.

A goal's `state` is separate.

| State | Means |
|---|---|
| `current` | In force |
| `superseded` | Replaced by a later revision |
| `retired` | Ended |
| `reconsider` | Its parent was replaced or retired, so somebody must decide again |
| `ineffective` | The attempt to set it failed |

### How authority passes down

- The panel controls directives and the first grants. Each later decision cites one chain of grants.
- `manage-goals` allows subordinate goals. `commission` allows commissioning work.
- A grant can be passed on only with `mayDelegate`. It can never widen the scope, actions, time or limits.
- A time window includes `from` and excludes `until`.
- The grantor or the panel can withdraw a grant.
- `maxTrials` is a positive whole number for each commission. Every attempt counts, even a failed one.
- A start is checked against the whole chain and the permitted inputs. Work that has started may finish after the
  authority ends.

### How goals change

To revise a goal, reuse its `key` and name its latest effective revision in `revises`. A goal has one parent, and goals
cannot form a loop. When a goal is replaced or retired, the goals below it wait for a new decision. A correction adds a
note and changes nothing.

If a replacement leaves out `revises`, it fails. The report on the revision then in force shows the failed attempt and
why. It grants no authority.

### How a dispute ends

A dispute is `open` until the reviewer appointed for the accountable participant resolves it as `upheld` or `dismissed`.
That reviewer must be independent. The challenger, the accountable participant and the performer cannot settle it. A
response alone does not.

A resolution, the remedy for it and later evidence that things improved are three separate records.

## Outcomes and attribution

The report links an outcome to earlier work only through recorded use of an exact output.

- An empty `inputs` array means nothing was used. `null` means nobody knows.
- The same output name, a shared goal or a claim does not show use.
- A missing observation leaves the outcome unknown.
- A measurement of zero with nothing exposed gives no rate.
- A result for a child goal never counts as a result for its parent.

The report marks budgets and prose constraints for a person to judge. [What these records cannot
show](offline.md#what-these-records-cannot-show) lists the other limits.

## Next

[Run a trial](trial.md) to capture an agent's attempt in this same file.
