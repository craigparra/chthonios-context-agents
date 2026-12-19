# Run a benchmark

A benchmark compares two or more configurations over repeated, scheduled trials. `chth-ctx benchmark` registers the
schedule before any work starts, prepares each attempt and reports the pairs. Every scheduled attempt stays in the
report, including the failures.

```text
chth-ctx benchmark define REVIEW CARD DESIGN --out STUDY
chth-ctx benchmark prepare REVIEW STUDY NUMBER --at UTC --files ROOT --out PREPARATION
chth-ctx benchmark review REVIEW STUDY EVIDENCE
```

- [How it works](#how-it-works)
- [Run the example](#run-the-example)
- [Register the design](#register-the-design)
- [Coordinate one attempt at a time](#coordinate-one-attempt-at-a-time)
- [Read and challenge the report](#read-and-challenge-the-report)
- [Reproduce the order](#reproduce-the-order)
- [Measured limits](#measured-limits)

Read [Measure agent work offline](offline.md) first for the shared words, file rules and exit codes. A benchmark uses one
[review](review-goal.md), one [scorecard](scorecard.md) and many [trials](trial.md).

## How it works

- Each **case** is a task with its inputs. Cases from one source belong to one **family**.
- Families are split into **development**, which you may tune against, and **held-out**, which you may not.
- The **baseline** is what you use now. A **candidate** changes something about it.
- A **pair** is the baseline's attempt and a candidate's attempt at the same case and repetition. The first scorecard
  finding on each attempt decides the pair.

A benchmark answers whether the local answer got better. It tracks later use separately, because a better list does not
guarantee a better plan.

## Run the example

Run this from a checkout of the repository, after `npm install`. It takes a few seconds. It simulates the participants in
temporary folders and removes them.

```sh
node scripts/benchmark-example.js bin/cli.js
```

The [example](../test/benchmark/example.js) changes only the revision of the research skill. Its card checks for false
alarms and for missed readers.

| Partition | Families | Pairs | Both met | Baseline only | Candidate only | Both missed | Unresolved |
|---|---:|---:|---:|---:|---:|---:|---:|
| Development | 1 | 2 | 0 | 0 | 2 | 0 | 0 |
| Held out | 2 | 4 | 1 | 1 | 1 | 0 | 1 |

The candidate improved both development answers. On held-out cases it won one pair and lost one. It timed out in slot 9,
so that pair is unresolved.

Later, an architect used the good analysis from slot 5 and still left Ledger out of the plan. An independent observation
therefore contradicts the prediction in `assessment-5`. The assessment of the analysis itself stands.

## Register the design

The design is one JSON file. This is the complete one from the [example](../test/benchmark/fixtures.js).

```json
{
  "format": "chthonios-benchmark-design/1",
  "id": "B24", "corpus": "impact", "goal": "I1",
  "author": "coordinator", "at": "2026-12-15T01:00:00Z",
  "hypothesis": "The revised skill improves consumer impact analysis.",
  "beneficiary": "Architects",
  "circumstances": "An analyst uses a supplied dependency graph.",
  "counterexample": "The revised skill misses readers the baseline finds.",
  "assessor": "assessor",
  "cases": [
    {
      "id": "billing", "family": "billing", "partition": "development",
      "reason": "Represent the billing mapping scenario.",
      "commission": "commission-billing",
      "inputs": [
        {"ref":{"source":"billing-graph"},"path":"graph.json","sha256":"75d29b8727d3f994d6a90822cc1d9b07eba8d196db4d5086d324b4079076e42f","scope":"case"},
        {"ref":{"source":"common-context"},"path":"context.md","sha256":"afb6dd4d916a636127c3124fb9556739ea0d6da8bbabe76d37222897d8edff80","scope":"shared"}
      ]
    },
    {
      "id": "indirect", "family": "indirect", "partition": "held-out",
      "reason": "Represent the indirect mapping scenario.",
      "commission": "commission-indirect",
      "inputs": [
        {"ref":{"source":"indirect-graph"},"path":"graph.json","sha256":"25e9481d6d482e431d04e16dbb658e2b839300cc65c701cb55eddc93424686ce","scope":"case"},
        {"ref":{"source":"common-context"},"path":"context.md","sha256":"afb6dd4d916a636127c3124fb9556739ea0d6da8bbabe76d37222897d8edff80","scope":"shared"}
      ]
    },
    {
      "id": "uncertain", "family": "uncertain", "partition": "held-out",
      "reason": "Represent the uncertain mapping scenario.",
      "commission": "commission-uncertain",
      "inputs": [
        {"ref":{"source":"uncertain-graph"},"path":"graph.json","sha256":"eab5a41e3946cd01798c2bf3e36e85502544d74ae1126274567b90261e80a822","scope":"case"},
        {"ref":{"source":"common-context"},"path":"context.md","sha256":"afb6dd4d916a636127c3124fb9556739ea0d6da8bbabe76d37222897d8edff80","scope":"shared"}
      ]
    }
  ],
  "baseline": {
    "id": "base",
    "instructions": ["Report affected consumers and unresolved dependencies."],
    "settings": {
      "agent": "analyst-harness", "agentVersion": "1", "provider": "synthetic",
      "model": "test-model", "modelRevision": "test-model-2026-12-15",
      "reasoningLevel": "medium", "persona": {"applicable":false},
      "seed": 44, "sampling": {"temperature":0},
      "kit": ["research-0123456789ab"], "tools": [], "environment": []
    }
  },
  "candidates": [{"id":"new","settings":{"kit":["research-abcdef012345"]}}],
  "repetitions": 2, "scheduleSeed": "dec-15"
}
```

### Before you register

- Define the card for the exact goal revision.
- Choose a registration ID you have not used, and a time no earlier than the card and the review's last entry.
- Give each case a commission of its own. It sets the performer, the task and the requested output. It must permit every
  variant of the inputs and have enough attempts left. Two configurations and two repetitions need four.
- Choose an assessor who performs none of the work. The author and the assessor must both be declared agents.

### Cases

- Give every case at least one input with `"scope": "case"`. Use `"shared"` only for material that is common to all.
- Put an incident or contract, and everything derived from it, in one family. The same bytes cannot belong to two
  families, even under another name.
- Each partition needs at least one family.

### Candidates

Each candidate lists only what it changes from the baseline.

| Field | Replaces |
|---|---|
| `instructions` | The whole list |
| `settings` | The settings you name. The [trial settings](trial.md#settings) apply |
| `replacements` | Inputs at existing paths, as `{caseId, path, ref, sha256}` |

A candidate must change something on every case. Renaming the same bytes is not a change. If a candidate changes several
things, you learn about the combination.

Leave out settings you do not know. Use at least two `repetitions`. To give each repetition its own model seed, add
`runtimeSeeds` with one seed for each. Every configuration then uses them, and no candidate can change the seed.

## Coordinate one attempt at a time

### 1. Register the study

```sh
chth-ctx scorecard define review.jsonl definition.json --out card
chth-ctx benchmark define review.jsonl card design.json --out study
printf '%s\n' '{"format":"chthonios-benchmark-evidence/1","runs":[],"assessments":[]}' > evidence.json
chth-ctx benchmark review study/review.jsonl study evidence.json
```

`define` prints the ID, the digest and the number of slots. `study/benchmark.json` seals the design, the card, the
resolved settings and the schedule. `study/review.jsonl` is the review with the registration added. From here on, use
that review and its successors.

Registering gives no authority and reserves no attempts. To change the design or the card, register a new study.

### 2. Prepare the next slot

Prepare the lowest slot that has not started. `--files` names the folder with that case's inputs.

```sh
chth-ctx benchmark prepare study/review.jsonl study 1 --at 2026-12-15T01:01:00Z --files billing --out prep-1
```

> **Give the performer only `prep-1/work/`, in a fresh session.** Check the task, file names and material for hints about
> the answer or the configuration. Only the checker should have the expected answers.

### 3. Record what came back

Have the harness write the [result](trial.md#result--chthonios-trial-result1), with the actual settings and hashes.

```sh
chth-ctx trial record study/review.jsonl prep-1 result-1.json --files returned-1 --out run-1
```

Record failures too. You can rebuild a preparation before it starts. Once it has started, a failed attempt uses up its
slot.

### 4. Check and assess

1. An independent checker adds observations to a copy of the run's review, here `checked-1.jsonl`.
2. The registered assessor writes a [request](scorecard.md#request--chthonios-scorecard-request1), here `request-1.json`.
   Set `through` to the latest accepted position.
3. Assess the run with the registered card.

```sh
chth-ctx scorecard assess checked-1.jsonl card request-1.json --run run-1 --out assessment-1
```

### 5. Update the index and continue

Add the run and the assessment to `evidence.json`. Paths are relative to that file.

```json
{
  "format": "chthonios-benchmark-evidence/1",
  "runs": ["run-1"],
  "assessments": ["assessment-1"]
}
```

```sh
chth-ctx benchmark review assessment-1/review.jsonl study evidence.json
chth-ctx benchmark prepare assessment-1/review.jsonl study 2 --at 2026-12-15T01:02:00Z --files billing --out prep-2
```

Include every run, even if it failed or was never assessed. An assessment made with `--run` needs its run in the index.

### Keep the order

- Finish every start on the study's commissions before you prepare another slot.
- Finish all development slots before any held-out one.
- If slot 3 ran before slot 2, finish 3, go back to 2 if authority allows, then continue at 4. Both out-of-order attempts
  stay unresolved.
- An extra start fills no slot. It can use up authority and expose a case.
- Keep the evidence, even if authority ends or an assessment is missing.

`review` checks every file, the registration and each assessment again. It stops if a listed folder is missing or a byte
has changed. If you leave something out of the index, the report shows the gap. The order of the index does not matter.

## Read and challenge the report

The format is `chthonios-benchmark-report/1`. Read it in this order.

### 1. Is the evidence complete?

Go through `slots`. Compare each attempt's authority, state and settings with what was asked.

- Declared settings must match. If a setting was not declared, a known difference rules the pair out, and a missing value
  leaves a gap.
- An unknown model revision stays unknown, even if the model's name matches.
- `executions` counts a baseline that several candidates share once, and keeps failures apart from quality. Resource
  totals keep their unit, source and coverage.

### 2. Was held-out material exposed?

Registration refuses held-out material that this review already shows in use. Unplanned use later compromises the
family's remaining starts. Look at `extra` and `exposure`.

Work that uses a scheduled answer does not expose the case behind it. It does if it also reads the original case.

The command cannot see use that nobody recorded, or recognise two cases that mean the same. Once a held-out family has
influenced your tuning, move it to development and reserve a new one.

### 3. Does the first finding stand?

The first finding with the registered card decides the slot. Later ones are shown and change nothing.

The pair is unresolved if that finding is missing its assessment, comes from the wrong assessor, was made after the fact
or is not tied to its run. An open or upheld challenge to it also leaves the pair unresolved. If an independent reviewer
dismisses the challenge, the finding counts again. Use the ordinary [challenge process](review-goal.md#authority-and-review).

Check challenges to the registration, the authority and the observations separately.

### 4. What do the pairs say?

A pair in `pairs` needs two successful, verified attempts as specified, each judged `met` or `missed`. If it has no
result, read its reasons. The five counts in `partitions` add up to the planned pairs.

Read development and held-out results separately. Look at how many families and cases have resolved pairs before you look
at wins. Repeating one contract does not add a family. The report gives no overall ranking and promotes nothing.

### 5. What happened when the work was used?

Look at `followUp` in each slot, and at `consumers`. The [scorecard's prediction
rules](scorecard.md#follow-a-recorded-expectation) apply. If one piece of work used several answers, it is still one
outcome.

## Reproduce the order

You can work out the schedule yourself. Version 1 hashes compact JSON arrays, each followed by a newline, with SHA-256.

1. Run development first, then held-out.
2. Within each, sort the cases by the hash of `[scheduleSeed,"case",caseId]`. Break ties by case ID, in UTF-8 byte order.
3. For repetition `r`, counting from zero, rotate that list left by `r`.
4. For each case, read the first eight hex digits of the hash of `[scheduleSeed,"start",caseId]` as a number and add `r`.
   Rotate the list of baseline and candidates left by that many places, wrapping around.
5. Number the slots from 1. Each trial ID is `benchmark-` and the hash of `[corpus,id,number]`, with the registration ID.

In the example, the first four slots on Billing are `base`, `new`, `new`, `base`. Slot 1 is
`benchmark-5ef4394a621154dc1a4a807181f4654ccd16d759df2c8a7dccfd6d4ddd11944a`.

`scheduleSeed` sets only the order. It has nothing to do with a model's seed.

## Measured limits

Each review was timed once, on Node v20.20.2 on an arm64 Mac, including startup.

| Review | Time | JSON bytes |
|---|---:|---:|
| 12 recorded runs, 11 assessments and later use | 163.4 ms | 130,450 |
| 1,200 planned slots, empty index | 235.6 ms | 3,366,323 |

The second used 200 repetitions, so all 600 pairs were unresolved. These figures describe one machine. Nobody has
measured a replay of thousands of completed runs.

## Next

- [Evaluate the evaluators](evaluation.md) to check the card and its predictions.
- [Select a method](selection.md) to decide what to do with the result.
