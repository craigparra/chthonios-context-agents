# Evaluate the evaluators

A good score is only useful if the scorecard can tell good work from bad. `chth-ctx evaluation` tests scorecards and
judges on answers known to be right or wrong. It also checks whether their predictions came true.

```text
chth-ctx evaluation define REVIEW STUDY DESIGN MATERIALS --out AUDIT
chth-ctx evaluation prepare REVIEW AUDIT NUMBER --out PACKET
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --issue FINDING --out RESULT
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --from RESULT
```

- [How it works](#how-it-works)
- [Run the example](#run-the-example)
- [Set up the worked files](#set-up-the-worked-files)
- [Historical review](#historical-review)
- [Controlled review](#controlled-review)
- [Prepare isolated presentations](#prepare-isolated-presentations)
- [Record responses and close collection](#record-responses-and-close-collection)
- [Read the report](#read-the-report)
- [Issue, challenge and replay a finding](#issue-challenge-and-replay-a-finding)
- [Measured cost](#measured-cost)

Read [Measure agent work offline](offline.md) first for the shared words, file rules and exit codes. You also need one
[benchmark](benchmark.md). The evaluation never changes it.

## How it works

An evaluation, or **audit**, can ask two kinds of question.

- **Historical.** Did the benchmark cover the cases that matter? Did its predictions hold when people used the answers?
- **Controlled.** Given three answers, does the evaluator accept the correct one, reject a damaged copy, and accept a
  different but equally valid one?

| Word | Means |
|---|---|
| Set | The three answers to one case: original, damaged and equivalent |
| Reference | An independent decision on whether an answer is right |
| Packet | The material for one participant to judge one answer, with the labels hidden |
| Encounter | A real or simulated event, used to check whether the benchmark covers what happens in practice |

## Run the example

Run this from a checkout of the repository, after `npm install`. It takes under a minute, and it creates and removes its
own files.

```sh
node scripts/evaluation-example.js bin/cli.js
```

### What happened to the predictions

The [example](../test/evaluation/example.js) starts from the benchmark's 12 attempts, one of which timed out. Of the 11
that were assessed, four missed a requirement and seven made a prediction. Six of those were never put to use.

The seventh failed. The analysis named Ledger, and the architect's plan left it out. At first this cannot count as
independent, because one checker measured both the answer and the plan. Later a second observer confirms it. That makes
one independent contradiction, about one use.

### What the evaluators could detect

In a separate contract, Broker forwards a field to Archive. The right answer lists both.

| Evaluator | Original `[Broker, Archive]` | Damaged `[Broker]` | Equivalent `[Archive, Broker]` |
|---|---|---|---|
| Card with both checks | met | missed | met |
| Card checking false alarms only | met | met | met |
| Card asking a judge about completeness | met | met | contested |
| Judge A | true | true | true |
| Judge B | true | true | false |

Only the first card rejects the damaged list and accepts both valid ones. The judges agree on the damaged list, and both
are wrong.

A missed-reader check would fix the second card. It would not explain why the plan lost a reader the analyst had named.
That is a question about the handover. Check the plan's scope, and repeat on new material, before you name a cause.

## Set up the worked files

To follow the commands below, build the [example's inputs](../test/evaluation/fixtures.js). Run this from the repository
root, with `chth-ctx` [on your path](cli.md#run-it). It moves you into a private temporary folder and leaves it there.

```sh
corpus=$(mktemp -d)
node --input-type=module - "$corpus" <<'JS'
import { scenario } from './test/evaluation/fixtures.js';
await scenario(null, { root: process.argv[2] });
JS
cd "$corpus"
```

Choose the historical or the controlled review for this starting history. To register a second audit in one history,
continue from the latest review, use a new ID and list the first audit under `priors`.

## Historical review

Use this to look at coverage and later use straight away. It says nothing about whether an evaluator can detect a defect.

Save this as `history-design.json`.

```json
{
  "format": "chthonios-evaluation-design/1",
  "id": "history-25", "corpus": "impact", "goal": "I1",
  "coordinator": "evaluation-coordinator", "applyingAgent": "applier",
  "at": "2026-12-15T03:00:00Z", "closesAt": "2026-12-15T04:00:00Z",
  "question": "Which forecasts held up after use?", "beneficiary": "Architects",
  "circumstances": "A change to orderNumber requires a migration plan.",
  "contraryResult": "The plan omits a named reader.",
  "limitations": "Only one handover was observed.",
  "studyDigest": "ad161c9cc77b31183d4de78742d4cc3f01b71643f94758367574b27544b6a6fd",
  "alternativeDigests": [], "seed": "dec-15",
  "scenarios": [
    {"id":"direct","reason":"A service reads the field."},
    {"id":"indirect","reason":"A service reads a forwarded copy."}
  ],
  "cases": [
    {"caseId":"billing","scenario":"direct","reason":"Billing reads orderNumber."},
    {"caseId":"indirect","scenario":"indirect","reason":"Ledger reads a copy."},
    {"caseId":"uncertain","scenario":null,"reason":"The mapping is incomplete."}
  ],
  "encounters": [], "sets": [], "checkers": [], "rubrics": []
}
```

```sh
printf '%s\n' '{"format":"chthonios-evaluation-materials/1","cards":[],"runs":[],"priors":[]}' > history-materials.json
chth-ctx evaluation define evaluation-review.jsonl study history-design.json history-materials.json --out history-audit
chth-ctx evaluation review history-audit/review.jsonl study history-audit evidence.json
```

- Take `studyDigest` from your own `study/benchmark.json`. Use the same corpus and goal revision.
- `coordinator` and `applyingAgent` are declared agents.
- `at` is no earlier than the review's last entry, the study, the cards and the evidence you cite. `closesAt` is later,
  even though nothing is collected.
- List every benchmark case once in `cases`. Give it a scenario, or `null` if none fits, and a reason.

### Add encounters

List real events in `encounters` to compare them with the benchmark's cases.

```json
{"incident":"split-1","family":"combined-messages","observation":"observed-split-1","scenario":"split","reason":"Two messages supply the field."}
```

Each needs its own incident, and an earlier observation by a declared agent on the exact goal. To record whether it was
real, add an observation with the measure `evaluation/1/provenance`, the unit `use` and the value `operational` or
`simulated`. Otherwise that is unknown.

## Controlled review

### Prepare the answers

For each set, commission three successful [trials](trial.md) outside the benchmark.

- Keep the task, performer, requested output, instructions, inputs and known settings the same for all three.
- Make sure the task and input hashes were reported. The three answers must have different contents.
- State which settings are unknown.
- Keep each family in one partition. Each case-specific input or answer belongs to one family. Mark only common material
  `shared`.
- Give every held-out set an `unseenReason`.

### Prepare the references

Two independent agents add observations to each trial before you register.

1. **The evidence agent** records facts. It cites the inputs that were used and the requested output. List these
   observations in `facts`. Never put a score, a label or a judgement there.
2. **The reference agent** decides whether the answer is right, with a reason and at least one of those facts. Use the
   measure `evaluation/1/reference` and the unit `decision`. The value must be true for the original and the equivalent,
   and false for the damaged answer.
3. If you test a rubric, the reference agent also records the expected vote for it. The measure is
   `evaluation/1/reference/` followed by the SHA-256 of the rubric's text. Use one unit for each rubric.

A judge's own vote uses `judgement/` and the same hash. A vote can differ from the target a card wants.

These two agents must be different from each other and from everyone else involved: the panel, curator, performer,
coordinator, card authors, applying agent, checkers and judges. Keep the people who check facts apart from those who judge
a rubric.

### Write the design

A controlled design has every field of the historical one, plus `sets` and `checkers`. Save this as `controls.json`. It
tests the original card on one set.

```json
{
  "id": "control-25",
  "question": "Does the card detect a missed indirect reader?",
  "sets": [{
    "id": "renewal-readers", "family": "renewals", "partition": "held-out",
    "scenario": "indirect", "curator": "curator", "commission": "commission-renewals",
    "defect": "Omitted indirect reader", "change": "Remove Archive.",
    "consequence": "The archive feed could break.", "equivalence": "List order is immaterial.",
    "unseenReason": "The renewal contract is new to this review.",
    "inputs": [
      {"ref":{"source":"renewals-graph"},"scope":"case"},
      {"ref":{"source":"common-context"},"scope":"shared"}
    ],
    "original": {
      "trial":"control-1", "evidenceAgent":"evidence-agent", "referenceAgent":"reference-agent",
      "reference":"overall-control-1", "facts":["mapping-control-1","list-control-1"], "rubricReferences":[]
    },
    "damaged": {
      "trial":"control-2", "evidenceAgent":"evidence-agent", "referenceAgent":"reference-agent",
      "reference":"overall-control-2", "facts":["mapping-control-2","list-control-2"], "rubricReferences":[]
    },
    "equivalent": {
      "trial":"control-3", "evidenceAgent":"evidence-agent", "referenceAgent":"reference-agent",
      "reference":"overall-control-3", "facts":["mapping-control-3","list-control-3"], "rubricReferences":[]
    }
  }],
  "checkers": [{
    "actor":"control-checker", "instructions":"Count spurious and missed readers.",
    "measurements":[
      {"measure":"false-positives","unit":"consumers"},
      {"measure":"missed-readers","unit":"consumers"}
    ]
  }]
}
```

Combine the two files **before** you register, then list the three runs as materials.

```sh
node -e 'console.log(JSON.stringify({...require("./history-design.json"), ...require("./controls.json")}))' > control-design.json
printf '%s\n' '{"format":"chthonios-evaluation-materials/1","cards":[],"runs":["run-control-1","run-control-2","run-control-3"],"priors":[]}' > control-materials.json
chth-ctx evaluation define evaluation-review.jsonl study control-design.json control-materials.json --out control-audit
```

To compare other cards, put their digests in `alternativeDigests` and their folders under `cards` in the materials. To
test judges, add two things.

- To each answer, a `rubricReferences` entry such as
  `{"measure":"judgement/…","observation":"completeness-control-1"}`, with the full hash and that answer's observation.
- To the design, a `rubrics` entry with the same `measure`, `"unit":"decision"` and
  `"judges":[{"actor":"judge-A"},{"actor":"judge-B"}]`.

The [full example](../test/evaluation/fixtures.js) has both.

## Prepare isolated presentations

From here the page uses the full worked design, `evaluation-design.json` and `materials.json`, which the setup wrote. Use
it in place of the smaller designs above.

```sh
chth-ctx evaluation define evaluation-review.jsonl study evaluation-design.json materials.json --out audit
chth-ctx evaluation review audit/review.jsonl study audit evidence.json
chth-ctx evaluation prepare audit/review.jsonl audit 1 --out packet-1
```

`define` prints `id`, `digest` and the number of `assignments`. It seals the design and the materials in
`audit/evaluation.json` and adds a finding on the benchmark to `audit/review.jsonl`.

List in the materials every alternative card, every run that made a controlled answer, and any earlier audit to check for
exposure. Keep the benchmark's [evidence index](benchmark.md#coordinate-one-attempt-at-a-time) separate, with scheduled
work only. All of them must agree on the hash of each reference. The benchmark's trial IDs stay reserved, even for slots
that have not started.

`prepare` makes the packet for one assignment and prints `number`, `id` and `digest`. Prepare each once, starting at 1.
Doing it again makes the same packet, not another vote.

### Hand over a packet

> **Give each participant only the packet's `work/` folder, in a fresh isolated session.** The receipt, aliases, labels,
> references and other answers stay with you.

Before the session starts, the harness checks the copy against `receipt.json`.

1. Reject missing or extra files, and links.
2. Hash each file.
3. Sort the `[relativePath,sha256]` pairs by path, in UTF-8 byte order.
4. Compare the whole list. The packet's digest is the SHA-256 of that compact JSON array and one newline.

The [example's verifier](../test/evaluation/example.js) does this for all nine packets. The CLI cannot look inside a remote
workspace, prove that two sessions were separate, or notice every pair of cases that mean the same.

## Record responses and close collection

The harness returns the assignment ID, the packet's digest and the answers. Check them against your receipt, then add one
observation for each expected response to the review.

| Field | Use |
|---|---|
| `id` | The matching ID from the receipt's `responses` |
| `actor`, `trial`, `goal`, `measure`, `unit`, `persona` | The values that were reserved |
| `source` | `aliases.sources.answer` |
| `supports`, `refutes` | Real observation IDs, translated with `aliases.citations` |
| `circumstances` | First line `evaluation/1/ASSIGNMENT_ID/PACKET_DIGEST`, with the digest the participant reported. Then a newline and an account of the session |
| `reason`, `denominator` | The reason, and what was exposed, where it applies |

A judge returns true or false and cites at least one supplied fact. A checker may owe several measurements. Each feeds
every card that uses that measure and unit. Resource tests use the recorded run.

This is Judge A's response to packet 4, laid out for reading. Write it on one line.

```json
{
  "kind":"observation", "pos":99, "at":"2026-12-15T03:00:00Z",
  "id":"eabdeea9d7bacaf0156b9690f069b506078a8b86f0791e89f45c85a8743e3841",
  "actor":"judge-A", "subject":"control-1", "trial":"control-1", "goal":"I1",
  "source":{"trial":"control-1","output":"answer"},
  "measure":"judgement/9329be768a97de18d75a2e47ec16b8c44ef82ef6e812dc2301e93b98f532df4c",
  "unit":"decision", "value":true, "supports":["mapping-control-1","list-control-1"],
  "reason":"The list includes Broker.",
  "circumstances":"evaluation/1/284e254e5950c488f8ae5fe83bc2fa811830f86f8f26b659d43ac499afacbdef/c7d9579a8333379f0be1027fac07fa7dd22436af1eadceebd3d2ca63fc96939d\nSynthetic session with one isolated packet."
}
```

### Rules for collection

- The first record under a reserved ID takes it, even if it is invalid. There is no second attempt.
- Keep substitutes, extra responses and late ones in the review.
- A response counts only after registration and before `closesAt`. `pos` breaks ties.
- Collection closes at the first entry at or after `closesAt`. Until then `ledger.state` is `provisional`. You can add an
  ordinary finding to mark the close.

The example has a set of [responses and a closing finding](../test/evaluation/returns.js). Save the extended review as
`checked.jsonl`.

## Read the report

```sh
chth-ctx evaluation review checked.jsonl study audit evidence.json > report.json
```

This changes nothing. The report, `chthonios-evaluation-report/1`, includes the whole benchmark report. Start with
`registration`, `cutoff` and `evidence` to see what was used, then `gaps` and `investigations` for what is missing.

### Coverage

Compare independent real incidents with the planned cases, their families and the families with resolved pairs. Disputed,
simulated, overlapping and unknown encounters do not count as independent real ones. With none, you cannot say whether
the benchmark is representative.

In the example, two incidents come from one family that the benchmark does not have. They do not show how common it is.

### Freshness

Check whether a set's material was used before. Reused or uncertain sets are exploratory. Only a fresh, attested,
held-out set can confirm a result. Evidence that arrives later can reveal an earlier use. After tuning, use a new family.

### Readings

Read each raw vote and citation under its exact rubric, actor and persona. Each card applies its own target. If a required
response is missing, invalid, disputed or late, the decision can stay unresolved even when the card has a summary. A
diagnostic criterion alone cannot cause that. Controlled answers make no new predictions.

### Contrasts

Read the totals, the resolved counts and the number of families before any rate. A zero denominator gives `null`. Keep
development and held-out apart.

| Measure | Counts |
|---|---|
| Accuracy | Correct decisions, out of those that could be judged |
| Discrimination | Sets where the original was accepted and the damaged answer rejected |
| Equivalence | Sets where both valid answers were accepted |
| Agreement | How often two judges voted the same, right or wrong |

Discrimination and equivalence need both decisions. When you compare two cards, the report uses the sets both could
resolve and lists regressions separately.

### Outcomes

Each prediction counts once: supported, contradicted, mixed or no qualifying result. "Never used" is part of the last
group. Each later piece of work also counts once, however many answers it used.

- Check the original prediction, the timing, the actual use, the authority, completion, the condition and the observer.
- If one piece of work used several configurations, it cannot tell them apart.
- Somebody who contributed to the answer cannot verify its result independently.
- An answer that failed the card can still turn out useful. It made no prediction.
- Controlled trials and uses of controlled material never count as outcomes. An input becomes controlled when the first
  controlled trial starts, and an answer when it is recorded. Earlier uses stay in `exposure` with `controlled: false`.

### Preferences

A preference exists only when one side passed locally and the other did not. To compare their use, there must be exactly
one direct use of each, in different trials after both findings. Both need the same commission and expectation, the same
inputs apart from the answer, and the same independently recorded kind of use. Anything else leaves it unresolved. The
result describes what happened. It does not say why.

## Issue, challenge and replay a finding

When collection has closed, or at once for a historical review, a declared agent can record a conclusion. Save this as
`finding.json`.

```json
{
  "format":"chthonios-evaluation-finding/1", "id":"F25", "actor":"applier", "at":"2026-12-15T04:05:00Z",
  "subject":{"kind":"handover","id":"change-plan"},
  "interpretation":"The change plan omitted Ledger after the analyst listed it.",
  "reason":"The plan named only Distributor.", "uncertainty":"One observer checked both answers.",
  "proposal":"Repeat the handover with an explicit check of each reader.",
  "supports":["missed-readers-change-plan"], "refutes":[]
}
```

Use a new ID, a time no earlier than the review's last entry, and earlier observations. The `subject` names what the
finding is about.

| Subject | Identify it by |
|---|---|
| A handover, benchmark, evaluation, goal, secretariat decision or panel instruction | Its ID |
| A card | Its full digest |
| A criterion | The card's digest and the criterion's key |
| A judgement | The judge's ID and the rubric's hash |

[The request schema](../src/evaluation/issue.js) has the exact names.

```sh
chth-ctx evaluation review checked.jsonl study audit evidence.json --issue finding.json --out result
# Append subsequent observations or challenges to a copy of result/review.jsonl.
chth-ctx evaluation review later.jsonl study audit evidence.json --from result
```

`--issue` writes two files. Keep them together. `evaluation-result.json` seals the report, the request and exactly which
evidence was used. `review.jsonl` adds the finding, which anyone can
[challenge](review-goal.md#authority-and-review).

`--from` rebuilds the original report from its own evidence and returns `issued`, `current` and `changes`. Include every
original run and assessment in the index. Paths and order may change, and you may add more. It stops if one is missing or
altered.

### How a challenge affects the result

In the example a judge challenges `F25`, because Ledger might migrate separately. That disputes the interpretation. The
observations stay.

| Disputed | Effect while open or upheld |
|---|---|
| A cited fact | Can suspend every vote and card that relied on it |
| A reference | Can suspend accuracy. Agreement between judges stays |
| The registration | Suspends independent conclusions |

Independent observations that remain can still support a result. Removing disputed evidence never turns a conflict into a
win. If the challenge is dismissed by an independent reviewer, the evidence can count again. A finding or a challenge
changes no goal or authority by itself.

## Measured cost

The [example script](../scripts/evaluation-example.js) times one review, including startup. The larger sample has 100 sets
in one made-up family and simulated responses.

| Host, Node v20.20.2 arm64 | Sets | Packets | Responses | Setup | Review | JSON bytes |
|---|---:|---:|---:|---:|---:|---:|
| macOS | 1 | 9 | 12 | 5,803 ms | 191 ms | 284,526 |
| macOS | 100 | 900 | 1,200 | 23,220 ms | 12,582 ms | 10,215,856 |
| Linux, Alpine container | 1 | 9 | 12 | 7,602 ms | 262 ms | 284,526 |
| Linux, Alpine container | 100 | 900 | 1,200 | 29,488 ms | 15,516 ms | 10,215,856 |

These are single runs. They show no limit beyond the sizes measured.

## Next

[Select a method](selection.md) to act on what you found.
