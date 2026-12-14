# Compare repeated trials offline

Does a revised skill help an analyst identify affected consumers? Does the next architect include those consumers in the change plan? A benchmark compares answers to the first question in pairs. It tracks evidence for the second question separately.

The panel sets the goal and constraints in one [accepted review](review-goal.md). A coordinator registers the comparison, prepares each [trial](trial.md) and collects the evidence. An assessor applies one [scorecard](scorecard.md) throughout. These commands use explicit local files. They never start a model, run supplied content, load a profile, fetch a reference or score Statement evidence.

```text
chth-ctx benchmark define REVIEW CARD DESIGN --out STUDY
chth-ctx benchmark prepare REVIEW STUDY NUMBER --at UTC --files ROOT --out PREPARATION
chth-ctx benchmark review REVIEW STUDY EVIDENCE
```

## Run the example

Run this example from the repository root with Node 20. The offline install needs the project dependencies installed locally and available in your npm cache. The script uses the installed CLI in temporary directories, simulates the participants and cleans up the experiment.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  archive=$(npm pack --offline --silent --ignore-scripts --pack-destination "$tmp")
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$tmp" "$tmp/$archive"
  node scripts/benchmark-example.js "$tmp/node_modules/.bin/chth-ctx"
)
```

The [synthetic example](../test/benchmark/example.js) changes only the research skill revision. It checks false positives and missed readers with positive exposure. An empty answer avoids false positives but misses Billing. Each pair uses the same case and repetition.

| Partition | Families | Planned pairs | Both met | Baseline only | Candidate only | Both missed | Unresolved |
|---|---:|---:|---:|---:|---:|---:|---:|
| Development | 1 | 2 | 0 | 0 | 2 | 0 | 0 |
| Held out | 2 | 4 | 1 | 1 | 1 | 0 | 1 |

The candidate improved both Billing answers. On the indirect mapping it found Ledger once when the baseline missed it, then both passed. On the uncertain mapping only the baseline passed the first repetition. The candidate timed out in slot 9, leaving the second pair unresolved. Later the architect used the passing analysis from slot 5 but missed Ledger. An independent observation contradicts the prediction from `assessment-5`. The local assessment still stands.

## Register the design

Start with a fresh registration ID and a sealed card for the exact goal revision. Registration time must be at or after the latest history entry and the card definition. Use a dedicated commission per case with permission for every input variant and capacity for all remaining attempts. With two configurations and two repetitions, each commission needs four attempts. The commission sets the performer, task and requested output. The author and assessor must be declared agents. Choose an assessor distinct from every performer.

Here is the complete `design.json` for the [example materials](../test/benchmark/fixtures.js). The two reserved contracts belong to separate families.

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

Use strict UTF-8 JSON, UTC timestamps ending in `Z`, and full lowercase SHA-256 digests of the supplied file bytes. Follow the [trial rules for references, paths and settings](trial.md#declarations). Give every case at least one `case` input. Assign each incident or contract and its derivatives to the same family. Each partition needs at least one family. Case-specific references and bytes belong to one family, even under another name. Reserve `shared` for genuinely common material.

Supply one or more candidates. Each can replace the whole `instructions` array, individual known settings or inputs via a `replacements` array of `{caseId,path,ref,sha256}` objects at existing paths. Each candidate must change something on every case. Renaming identical bytes alone has no effect. Multiple changes test the combination. Omit unknown settings and declare only known values. Use at least two repetitions. An optional `runtimeSeeds` array supplies one seed per repetition to all configurations and precludes a candidate seed change.

### Reproduce the order

Version 1 hashes compact UTF-8 JSON arrays with a trailing newline using SHA-256. Run development first. Within each partition sort cases by the hash of `[scheduleSeed,"case",caseId]`, breaking ties by case ID in UTF-8 byte order. For repetition index `r` starting at zero, rotate that list left by `r` places. For each case, interpret the first eight hex digits of the hash of `[scheduleSeed,"start",caseId]` as an unsigned integer. Add `r` and rotate the baseline followed by the declared candidates left by that many places, wrapping around.

Assign numbers starting at 1. Each trial ID is `benchmark-` followed by the hash of `[corpus,id,number]` using the registration ID. Here the first four configurations are `base, new, new, base` on Billing. Slot 1 is `benchmark-5ef4394a621154dc1a4a807181f4654ccd16d759df2c8a7dccfd6d4ddd11944a`. The schedule seed controls ordering independently of runtime seeds.

## Coordinate one attempt at a time

Use one coordinator and carry the latest accepted successor forward. Use fresh output directories under existing parents, outside all supplied trees. Keep paths stable and use regular files without symlinks. The following sequence shows the first attempt with the example inputs.

```sh
chth-ctx scorecard define review.jsonl definition.json --out card
chth-ctx benchmark define review.jsonl card design.json --out study
printf '%s\n' '{"format":"chthonios-benchmark-evidence/1","runs":[],"assessments":[]}' > evidence.json
chth-ctx benchmark review study/review.jsonl study evidence.json
chth-ctx benchmark prepare study/review.jsonl study 1 --at 2026-12-15T01:01:00Z --files billing --out prep-1
```

1. **Keep the study private.** `study/benchmark.json` seals the design, card, resolved conditions, schedule and exact history prefix. `study/review.jsonl` appends a finding on the goal whose method is `benchmark/1/` followed by the digest. Retain trusted digests separately. A registration grants no authority and reserves no attempts. Record changes to a design or card in a fresh study.
2. **Check conditions before handing over work.** Prepare the lowest numbered slot without a recorded start. Use the selected input files under `--files` and a proposed time at or after the latest record. Inspect the commission, instructions, filenames and permitted material for clues to the answer or assignment. Give only `prep-1/work/` to a fresh isolated workspace and session. Keep the receipt, history, schedule, card and observations private. Only the checker should have the expected answers. Exclude credentials and checker instructions from every task.
3. **Capture actual use.** Have the harness provide a [result declaration](trial.md#result--chthonios-trial-result1), including actual settings, task and input hashes, and return files separately. Record failures too. A preparation can be rebuilt before a start. A failed attempt consumes its slot. Check authority again at the actual start.
4. **Assess the retained output.** Have an independent checker append observations to a copy of the run's history, here `checked-1.jsonl`. Have the registered assessor prepare a [request](scorecard.md#write-declarations) targeting the scheduled trial with `through` equal to the latest accepted position. Use the pinned card and bind the run.

```sh
chth-ctx trial record study/review.jsonl prep-1 result-1.json --files returned-1 --out run-1
# After the checker and assessor supply checked-1.jsonl and request-1.json
chth-ctx scorecard assess checked-1.jsonl card request-1.json --run run-1 --out assessment-1
```

Update `evidence.json` after each attempt. This is the complete index after the first assessment.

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

Wait for all outstanding starts on the study commissions to finish before preparing another slot. Finish every development slot before starting reserved work. If slot 3 ran before slot 2, finish 3, resume at 2 where authority permits and continue at 4. Both displaced and premature attempts stay unresolved. Extra starts can consume authority and expose cases. They fill no scheduled slot. Keep the evidence even if authority expires or an assessment is missing.

Supply run and assessment directories relative to the index file, once each. Include failed and unassessed runs. Include the matching run for each assessment that binds one. Review verifies retained files, cross-run bindings, the original registration and each supplied assessment against the accepted history. A missing listed directory, conflicting binding, unrelated record or changed byte in a bound prefix or output stops replay. An omitted attachment leaves a visible gap. You can move the experiment and reorder the index without changing the report. Preserve earlier history bytes exactly, including whitespace.

## Read and challenge the report

Successful operations write one JSON line and exit 0, even for partial or unresolved studies. Define returns `{id,digest,slots}` with the slot count. Prepare returns `{number,trial}`. Review returns `chthonios-benchmark-report/1`. Use `--help` or `-h` without files. Invalid data or I/O exits 1 and usage errors exit 2 with a bounded diagnostic on stderr.

- **Check coverage.** Read `slots` in order. Compare authority, execution state, available records and reported controls against each request. A missing model revision remains unknown even with a matching alias. Declared settings must match. For unspecified settings, a known difference disqualifies the pair and missing information leaves a gap. Known inapplicability and an empty list are distinct. `executions` counts shared baselines once and separates failures from quality. Resource totals retain unit, source and coverage.
- **Check exposure.** Registration rejects known prior use of held-out material in this review. Unplanned use after registration compromises later starts in the affected family. Tracing stops at an assigned answer along that input path. A consumer that also reads the original case separately can still expose it. Inspect `extra` and `exposure`. The CLI cannot prove session isolation, detect all equivalent cases or rule out unrecorded prior use. Once a revealed family informs tuning, use it for development and reserve a fresh family for the next comparison.
- **Check the first finding.** The first finding on the trial with the registered card digest stays primary. A missing attachment, wrong assessor, retrospective assessment or missing execution binding leaves the comparison unresolved. Later findings remain visible. Follow the [challenge procedure](review-goal.md#authority-and-review) and replay the latest history. An open or upheld challenge directly against the primary finding prevents resolution of its pair. An independent dismissal restores eligibility if other checks pass. Review challenges to registration, authority and observations separately.
- **Read each partition separately.** Each comparison in `pairs` needs two successful, conforming, verified attempts with eligible primary assessments of `met` or `missed`. Otherwise inspect its reasons. The five counts in each `partitions` entry sum to planned pairs. Examine represented families and cases with resolved pairs, then required criteria across repetitions. Keep diagnostics separate. Repeating one contract adds no independent family. The report gives no pooled ranking, confidence claim or automatic promotion.
- **Follow later use.** Inspect each slot's `followUp` and the `consumers` list. [Prediction rules](scorecard.md#follow-a-recorded-expectation) separate subsequent support or contradiction from prior use, missing attribution and unresolved or out-of-scope outcomes. A shared consumer links several findings to one outcome. A synthetic observation alone establishes no production effect.

## Measured limits

The example measured each review once on Node v20.20.2, macOS arm64. Elapsed time includes process startup and stdout capture. Sizes include the final newline.

| Review | Elapsed | JSON bytes |
|---|---:|---:|
| 12 recorded runs, 11 assessments and later use | 163.4 ms | 130,450 |
| 1,200 planned slots, empty index | 235.6 ms | 3,366,323 |

The larger schedule used 200 repetitions and 400 permitted attempts per commission. All 600 pairs remained unresolved. Allow enough space for the full report when capturing stdout. These measurements describe one machine and impose no timing threshold. Replay of thousands of full execution records remains unmeasured.
