# Select a method

`chth-ctx selection` helps a panel decide whether to adopt a new method, and when to go back to the old one. The panel
writes a policy first. Named agents then act within it, and every decision can be rebuilt from the evidence it used.

```text
chth-ctx selection define REVIEW INDEX POLICY --out DIR
chth-ctx selection register REVIEW INDEX COMPARISON --out DIR
chth-ctx selection decide REVIEW INDEX REQUEST --out DIR
chth-ctx selection review REVIEW INDEX POLICY_ID
chth-ctx selection review REVIEW INDEX POLICY_ID --from DECISION_ID
```

- [How it works](#how-it-works)
- [Check a preference before you use it](#check-a-preference-before-you-use-it)
- [Run the example](#run-the-example)
- [Replay the commands](#replay-the-commands)
- [Maintain the private history and index](#maintain-the-private-history-and-index)
- [Define the mandate](#define-the-mandate)
- [Register before results](#register-before-results)
- [Read qualification](#read-qualification)
- [Run the trial in real use](#run-the-trial-in-real-use)
- [Decide, monitor and reverse](#decide-monitor-and-reverse)
- [Review the chain](#review-the-chain)
- [Measured cost](#measured-cost)

Read [Measure agent work offline](offline.md) first for the shared words, file rules and exit codes. You also need to know
[benchmarks](benchmark.md) and [evaluations](evaluation.md), because a selection uses one of each.

## How it works

The method in use is the **incumbent**. The proposed one is the **challenger**. They can be two agent configurations, two
scorecards or two judges for one question.

1. **Define.** The panel sets the scope, the limits, the thresholds and who may act.
2. **Register.** A delegate names one challenger, before any results exist.
3. **Qualify.** The challenger must win on held-out cases.
4. **Trial.** Both methods are used in real work on new cases. The incumbent stays preferred.
5. **Adopt.** If the trial passes, the challenger becomes the preference.
6. **Monitor.** If something goes wrong, reliance stops until somebody decides. They can roll back.

The result is a **preference**: a record that one method is the choice for a particular kind of work.

## Check a preference before you use it

Run `selection review` on the latest history and read these together.

| Field | Holds |
|---|---|
| `cutoff.at` | The time the answer is good for |
| `reliance.preferred` | The digest of the method to use, or null if there is none to rely on |
| `reliance.recorded` | The last recorded choice. It may be suspended |

> **An old report does not tell you what is safe today.** Use `preferred`, not `recorded`.

A preference covers one corpus, one exact goal revision, one circumstance and one role, plus the rubric if the role is
judge. Read the policy's definition, exclusions, beneficiary and consuming goal. If a case is unclear or fits two
definitions, ask the panel. Never stretch a preference, or credit a parent goal with a child's result.

A preference gives no permission to commission work, change access, deploy, change a shared evaluator or release a kit
item.

## Run the example

Run this from a checkout of the repository, after `npm install`. It takes under a minute and removes its own files.

```sh
node scripts/selection-example.js bin/cli.js
```

> **All the evidence is made up.** No model ran. The first sample reports its use as `operational` only to exercise that
> path.

Policy `P26` compares two revisions of the research kit for finding indirect readers in routine mappings. Critical
migrations are excluded.

| Stage | What happens |
|---|---|
| Qualification | On two held-out families, the challenger wins one and ties one. On a separate control, the card detects a missing reader |
| Trial | On four new families, both methods pass locally. Two plans meet the architect's goal only with the challenger. Both plans meet it in the other two families |
| Choice | Decision `A26` adopts the challenger. It has used 31 of 40 attempts: 3 for controls, 12 for the benchmark and 16 for the trial |
| Incident | A later plan misses a reader. Reliance stops |
| Reversal | Decision `K26` returns to the original kit |
| Second sample | The same plans, marked `simulated`, leave all four pairs unresolved. Adoption is refused and the history is unchanged |

A good list can still lose a reader on its way into a plan. The trial exists to test that step.

The earlier [benchmark](benchmark.md#run-the-example) and [evaluation](evaluation.md#run-the-example) could not support
this decision. Their results were known before any policy, one held-out pair was unresolved, and nobody used the two kits
in comparable work. Keep the incumbent in that position, look into the handover and plan a new comparison. A policy
issued today cannot qualify old work.

## Replay the commands

This builds the example's files and then issues each selection event again with the CLI. Start from the repository root,
with `chth-ctx` [on your path](cli.md#run-it). Use both blocks in one shell. The private folder stays for you to look at.

```sh
corpus=$(mktemp -d)
node --input-type=module - "$corpus" <<'JS'
import fs from 'node:fs';
import { workflow, incident, rollback } from './test/selection/workflow.js';
const adoption = await workflow(null, { root: process.argv[2] });
const done = await rollback(await incident(adoption));
for (const name of done.index.events) fs.renameSync(done.file(name), done.file('original-' + name));
JS
cd "$corpus"
```

```sh
chth-ctx selection define review.jsonl empty.json policy.json --out mandate
chth-ctx selection register audit/review.jsonl selection-index.json comparison.json --out round
chth-ctx selection review checked.jsonl checked-index.json P26 > qualification.json
chth-ctx selection decide checked.jsonl checked-index.json pilot.json --out pilot
chth-ctx selection review later-pilot.jsonl operational-index.json P26 > trial.json
chth-ctx selection decide later-pilot.jsonl operational-index.json choice.json --out choice
chth-ctx selection review choice/review.jsonl choice-index.json P26 > adopted.json
chth-ctx selection review incident.jsonl later-index.json P26 --from A26 > comparison-report.json
chth-ctx selection decide incident.jsonl later-index.json rollback.json --out rollback
chth-ctx selection review rollback/review.jsonl rollback-index.json P26 > restored.json
cmp original-rollback/review.jsonl rollback/review.jsonl
```

The last command prints nothing, because the rebuilt history is identical. `P26` is a policy ID. `--from` takes the ID of
a decision under it.

If a write succeeds but its output is lost, look for the new folder and check it before you try again.

## Maintain the private history and index

You keep two things: the latest [review](review-goal.md), and an index of the folders that hold the evidence. Declare every
participant, reviewer and source in the review's first line before you seal anything. Start the index with all five lists.

```json
{"format":"chthonios-selection-index/1","events":[],"studies":[],"audits":[],"runs":[],"assessments":[]}
```

| After you | Add to | Continue on |
|---|---|---|
| Define a policy | `events` | Its `review.jsonl`. Use it to define the [benchmark](benchmark.md) and then the [evaluation](evaluation.md) |
| Define the benchmark and the evaluation | `studies` and `audits` | The audit's `review.jsonl`. The audit already holds its controlled runs, so do not list them again |
| Register the comparison | `events` | Its `review.jsonl`. Collect the work on it |
| Record or assess work | `runs` and `assessments` | The latest review. Keep failed work too |
| Make a decision | `events` | Its `review.jsonl`. Add monitoring runs later |

Each write creates `selection.json` and `review.jsonl`. Keep them together. It prints `id`, `action`, `digest` and
`policy`.

- List each folder once, relative to the index. Order does not matter, and you can move the whole set.
- A missing result in an open comparison is a gap. A listed folder that cannot be read is an error.
- Keep older copies of the index if you want to look directly at earlier points.

### Fields every write needs

| Field | Holds |
|---|---|
| `format` | The format of that file |
| `id` | A new ID. It cannot start with `-` |
| `actor`, `at`, `reason` | Who, when and why |
| `prefix` | The last entry's `pos`, and the `length` and `sha256` of the whole review you pass |
| `previous` | The digest of the last selection event in this scope, or null for the first |

Take `prefix` from `cutoff` and `previous` from `head` in the latest report. Before the first write, work out `prefix`
yourself.

```sh
node --input-type=module - review.jsonl <<'JS'
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const bytes = fs.readFileSync(process.argv[2]);
const { pos } = JSON.parse(bytes.toString('utf8').trimEnd().split('\n').at(-1));
console.log(JSON.stringify({ pos, length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
JS
```

## Define the mandate

The policy's format is `chthonios-selection-policy/1`. The panel writes it and chooses every limit. Nothing has a default.
The example writes a complete `policy.json`, and [the schema](../src/selection/protocol.js) has the exact types. Give empty
lists as `[]`.

| Group | Fields |
|---|---|
| Who and where | `actor`: the review's panel. `approval`: an earlier directive in force, or a declared `source` and `revision`. `scope`: `corpus`, `goal`, `circumstance`, `role`, and `rubricDigest` for a judge |
| Starting point | `starting`: the incumbent in full. `rationale`: why. `circumstances`: `definition`, `inclusions`, `exclusions` |
| Intended use | `beneficiary`. `consumer`: `goal`, `task`, `requested`. `outcome` and `safeguards`: [value or proportion tests](scorecard.md#criteria). `when?`: a condition that must be true |
| Protection | `changes`: what may change. `protected`: settings that may not. `defects`: `id` and `consequence` for each defect an evaluator must catch. `safety`, `stop`. `ceilings`: `measure, unit, source, maximum` for each run. `constraints`: `id, text` for conditions a person must judge |
| Authority | `from`, `until`, `reviewAt`. `appointments`: `actor, actions, from, until` |
| Thresholds | `minimum`: `families, wins, controls, operationalFamilies, operationalWins`. `controls` counts independent families for each defect. `maximum`: `comparisons, operationalFamilies, attempts` |

### Describe the method

The role decides how you describe the incumbent and the challenger.

| Role | Description | The policy also needs |
|---|---|---|
| `work` | `{role, instructions, settings, inputs, runtimeSeeds}`. Give every [setting](trial.md#settings) a value or mark it as not applicable. `inputs` lists only shared files. `runtimeSeeds` may be null | `cardDigest`, and that card's `expectation` |
| `card` | `{role, digest}` | `question`, and `changes` set to `["card"]` |
| `judge` | `{role, actor, persona, rubricDigest, unit}`. `persona` may be null | `question`, whose text hashes to `rubricDigest`, a boolean `target`, and `changes` set to `["judge"]` |

### Who may act

- The policy can appoint agents to `register`, `trial`, `adopt`, `close`, `rollback` and `retire`. They cannot pass this
  on. Only the panel can withdraw the policy.
- Whoever opens a trial or adopts must be independent of the performers, authors, assessors and judges on both sides, and
  of whoever supplied the deciding evidence. A new persona does not make the same agent independent.
- An appointment includes its start and excludes its end. What was done before it ended still stands.
- An ordinary grant gives no right to select. Each trial still needs [ordinary authority](review-goal.md#authority-and-review).

## Register before results

Use one new benchmark, one new evaluation and one challenger. Only one comparison can be open in a scope. The order
matters. This is the example's timeline on 15 December 2026, in UTC.

| Time | Event |
|---|---|
| 01:00 | Define the card and issue policy `P26` |
| 02:00 to 03:00 | Register benchmark `B26`, build the controlled answers and register evaluation `E26` |
| 03:01 | Register comparison `R26`, before any attempt is prepared or answer collected |
| 04:00, 05:00 | The evaluation closes, then qualification |
| 05:01 to 10:00 | Open the trial `T26` and collect paired uses |
| 10:01 | Adopt in `A26` |
| 11:00 | An incident leads to the rollback `K26` |
| 18:00, 20:00 | The review is due. The policy ends |

### Write the comparison

The format is `chthonios-selection-comparison/1`.

| Field | Holds |
|---|---|
| `policy` | The policy's ID |
| `study`, `audit` | `{id, digest}` for each |
| `incumbent`, `challenger` | Full descriptions |
| `explored[]` | `{alternative, studies, reason}`: what else was looked at |
| `nomination`, `hypothesis`, `counterexample` | Why this challenger, what you expect, and what would prove you wrong |
| `scenarios[]` | `{id, circumstance, reason}` for every scenario in the evaluation, once |
| `attestations[]` | `{family, reason}` for every reserved case and control family |
| `representativeness`, `limitations`, `uncovered[]` | What the sample does and does not show |
| `qualifiesAt`, `trialClosesAt`, `reviewAt` | In that order, within the policy. `qualifiesAt` is at or after the evaluation closes |

### Deadlines

A sample closes at the first entry at or after its deadline. An ordinary finding can mark that point. A result exactly at
the deadline is late. The clock on your machine is never used, and a later time on a request does not close a sample.

### Budget and freshness

- The whole next stage must fit the attempts that are left before you register or open a trial.
- Every start on a comparison's commissions counts: development, controls, use, extras, failures and unauthorised work.
  A vote or an assessment costs nothing. Use new commissions for each comparison.
- Closing a comparison frees what it did not use. It still counts as one comparison.
- Each comparison needs new reserved families. Keep development, held-out and trial cases apart, and variants of one case
  together. A new name or path does not make seen material fresh.
- A person must look for exposure that was never recorded, cases that mean the same, and leaks between sessions.

Limits carry on until a new policy. They never block a protective action by somebody who may take it.

## Read qualification

Each comparison has a `qualification` and a `benefit`. Each is `pending` while its sample is open, then `passed` or
`blocked`. For detail, read `rows`, `families`, `counts`, `reasons` and `dependencies`.

### What is compared

- **Work:** two configurations with one reusable change across all cases. The first finding with the fixed card must count
  in every held-out slot. Settings, use, required criteria and ceilings are checked. The controls must show that the card
  accepts both valid answers and rejects the damaged one. Any judge the card needs is checked against its own reference.
- **Cards or judges:** each decides on every original, damaged and equivalent answer, against an independent reference. A
  judge needs references for true and for false. Two judges who agree can both be wrong. The benchmark's own runs are not
  needed.

### How it is counted

| In a pair | Result |
|---|---|
| The challenger is right and the incumbent wrong | Win |
| Both are right | Tie |
| The challenger is wrong, or a required result is missing or invalid | Blocks |

A family counts as one win at most. A family with both a gain and a problem is mixed, which blocks. A second attempt or a
late response cannot fill a place. A gap in a diagnostic check alone does not block. For work, also read `forecasts`,
`preferences` and `protectedUses`. A breach by the challenger in real use can block the trial even when its local results
are good.

## Run the trial in real use

A `trial` decision reserves new cases and keeps the incumbent preferred. See `pilot.json` and the
[code that builds it](../test/selection/pilot.js).

### Reserve the cases

`pilot` holds `closesAt` (the registered `trialClosesAt`), `first`, `producerPath`, `consumer` and `cases`.

| Part | Holds |
|---|---|
| `first` | `incumbent` or `challenger`. The starting side alternates by family |
| `consumer` | `instructions, settings, answerPath, outputPath` |
| Each case | `id, family, rationale, circumstance, attestation, inputs, checker, observer`, and an `assessor` unless you compare judges |
| `producer` and `consumer` commissions | `id, actor, grant, recipient, reason`. The producer adds `task, requested` |
| `incumbent` and `challenger` | The IDs each side will use, below |

| Role | Each side reserves |
|---|---|
| Work | A `producer` with `trial, finish, facts`, an `assessment` and a `consumer` |
| Card | An `assessment` and a `consumer`. The case has one `common` producer |
| Judge | A `vote` and a `consumer`. The case has one `common` producer |

Each side's `consumer` reserves `trial, finish, outcome, provenance, safeguards`, and `applicability` if the policy has a
condition. Use one case for each new family, and new IDs throughout.

### Do the work

1. Commission the first piece of work, following the terms in `pilot/selection.json` under `result.pilot.cases`.
2. Check every prepared `work/` folder against its private receipt before you hand it over. Compare `taskSha256` and each
   input. For an evaluation packet, [check the whole list](evaluation.md#hand-over-a-packet).
3. Give each participant one `work/` folder, in a session of its own.
4. Commission the use only after the answer exists. Check its hash against the named output.
5. Keep to the scheduled order and the first result. Anyone may refuse unsafe work. Leave that slot empty and visible.

### Give both sides the same task

The recipient, task, instructions, inputs, settings and file names are the same on both sides. Only the thing being tested
differs. Each side needs its own successful trial, under one commission.

| Role | The recipient gets |
|---|---|
| Work | That side's own answer. Both answers must first pass the card and make its prediction. Never hand over an answer you know is unsafe |
| Card | The same answer, and one advice file. One independent assessor applies both cards in turn to the same evidence. `met` gives "accept" and `missed` gives "investigate" |
| Judge | The same answer, and one advice file. Two independent judges vote separately. A vote that matches `target` gives "accept", otherwise "investigate" |

For cards and judges, declare `pilot.advice.accept` and `pilot.advice.investigate` as `{ref, path, sha256}`, each with its
own source. Both use the path `advice.txt`. Their contents are exactly `accept` or `investigate` and one newline. Give
only the one that applies, and check it against the assessment or vote.

### Observe the results

After each use finishes, an independent observer cites the result and records the outcome, the safeguards and the
condition if there is one. A separate observation records how real the use was, with the measure
`evaluation/1/provenance` and the unit `use`. Both sides must be `operational`.

The trial passes only when all of these are true.

- Every scheduled pair is resolved, with exactly one direct use on each side.
- Both sides meet every safeguard and ceiling.
- The challenger meets every requirement of the beneficiary.
- Enough families are won.

If the same answer or advice leads to different outcomes, the pair is unresolved. A second use that started before the
close can undo a result, even if you learn of it later. A use that starts at or after the close is outside the sample, so
follow it separately. Saving money never makes up for a breach.

## Decide, monitor and reverse

The format is `chthonios-selection-decision/1`. Add `policy, action, uncertainty, alternative, proposal, supports,
refutes` to the common fields. `supports` and `refutes` cite different earlier observations. You may name an independent
`resolution`. For `trial` and `adopt`, give an `{id, reason}` in `constraints` for each of the policy's constraints.

The command works out every check itself. Nothing you write can override failed evidence.

| Action | Also needs | Effect |
|---|---|---|
| `trial` | `round`, `pilot` | Opens the trial, once, after qualification passes |
| `adopt` | `round`, `monitoring` with an independent `observer`, `instructions` and `reviewAt` | Prefers the challenger and keeps the incumbent as the fallback. Both stages must still pass after the trial closes |
| `retain` or `revise` | `round` | Ends the comparison and keeps the incumbent, even if the challenger could be adopted. Uses the `close` permission |
| `rollback` | `target`: the latest adoption in force, even if suspended | Ends it and any open comparison. Returns to the method just before, if that is still eligible |
| `retire` | `target`: the policy for the starting method, or the registration or adoption of a challenger | Removes that method. To retire the incumbent, roll back first, or add `stop: true` to leave no preference |
| `withdraw` | `target`: the policy | Ends the mandate and any open comparison. Panel only |

`monitoring.reviewAt` is in the future, and no later than the registered date. A rollback never skips past a retired
method. If no method is left, ask the panel.

To change the terms, delegates or circumstance in the same scope, issue a new policy. Its `replaces` gives the old
`policy`, its `state` (`withdrawn` or `expired`) and a `reason`. A new goal revision needs its own policy. Earlier wins do
not carry over.

### Report an incident

After adoption, keep recording later uses. First record the work, its result, the outcome and how real the use was. Then
add one observation about the adoption.

```json
{"kind":"observation","id":"later-report","pos":195,"at":"2026-12-15T11:00:00Z","actor":"incident-observer","goal":"I1","trial":"later","subject":"A26","source":{"trial":"later","output":"plan"},"measure":"selection/1/incident","unit":"use","value":"adverse","supports":["later-outcome"],"reason":"Check the retained plan.","circumstances":"selection/1/{\"producer\":\"op-1-challenger-answer\",\"decision\":null,\"circumstance\":\"indirect\"}\nChecked the synthetic plan against the answer."}
```

- `value` is `adverse` or `favourable`. Cite the observation of the outcome in `supports`.
- The first line of `circumstances` is `selection/1/` and compact JSON: the trial that produced the answer, the
  `decision` and the circumstance. For work, `decision` is null. For advice, it is the assessment's finding or the vote.
  Then add a newline and an account of what you saw.
- The reporter is the appointed observer or another independent agent.
- Each use counts once, however many reports it has.

An adverse report that is not settled, or a verified breach, suspends reliance. A favourable report can reveal a breach
too. Checking can show that the use was out of scope, used another method or met every requirement. A later success does
not clear an incident, and neither does a reply.

## Review the chain

To dispute something, add an ordinary [challenge](review-goal.md#authority-and-review) to it.

| To dispute | Target |
|---|---|
| The rule | The policy, such as `P26` |
| The comparison | The registration, such as `R26` |
| A decision | `T26` or `A26` |
| Authority or evidence | The grant, registration, observation or incident. Grant disputes appear under `mandateDisputes` |

An open or upheld dispute can suspend every choice that depends on that evidence, including later adoptions. Independent
evidence may still support the result. Removing disputed evidence never turns a conflict into a win.

Look at `reliance.holds`, `reliance.fallback`, `gaps`, `investigations` and each participant's `actions`. Nothing switches
by itself. If the dispute is dismissed, reliance returns only when every other check passes. A dismissal does not undo a
rollback, a retirement or the end of a policy. At the review date the adoption goes on hold until somebody decides.

Every review rebuilds each event from the evidence it had. `history` shows each participant's authority then and now. With
`--from A26`, compare `issued.record` and `issued.finding` with `current`, and read `changes`. Later evidence can change
what you may rely on now. It does not change the decision as it was made.

## Measured cost

The [example script](../scripts/selection-example.js) times one review, including startup.

| Host, Node v20.20.2 arm64 | Sample | Starts | Setup | Review | JSON bytes |
|---|---|---:|---:|---:|---:|
| macOS | Adopted | 31 | 10,299 ms | 450 ms | 311,751 |
| macOS | Simulated, blocked | 31 | 8,975 ms | 406 ms | 310,879 |
| macOS | Pending schedule | 3 | 1,057 ms | 421 ms | 4,173,530 |
| Linux container | Adopted | 31 | 13,474 ms | 584 ms | 311,751 |
| Linux container | Simulated, blocked | 31 | 12,275 ms | 521 ms | 310,879 |
| Linux container | Pending schedule | 3 | 1,201 ms | 553 ms | 4,173,530 |

The pending sample has 1,200 benchmark slots and no results, so it does not measure 1,200 completed runs. These are single
runs on one machine, not a guarantee.
