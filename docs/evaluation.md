# Evaluate benchmarks, scorecards and judges offline

An analyst listed Distributor and Ledger. An architect used that answer but left Ledger out of the change plan. The scorecard correctly assessed the analyst's answer. Its prediction about the plan failed. To investigate, test what the card can detect on controlled examples and check what happened to the beneficiary in actual use.

The panel sets goals, constraints and priorities. Agents prepare material, observe, judge, interpret and challenge. Use one [accepted review](review-goal.md), one verified [benchmark](benchmark.md) and explicit local paths. The CLI never runs supplied content, launches models, reads answer keys, loads a profile or contacts a service. No command grants authority, changes the graph, scores Statement evidence or promotes a method.

## Run the example

From the repository root with Node 20, installed dependencies and a populated offline npm cache, run the [synthetic example](../test/evaluation/example.js) against a temporary installation. It creates and removes its own corpora.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  archive=$(npm pack --offline --ignore-scripts --silent --pack-destination "$tmp")
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$tmp/install" "$tmp/$archive"
  node scripts/evaluation-example.js "$tmp/install/node_modules/.bin/chth-ctx"
)
```

The example keeps all 12 scheduled attempts in `B24`, including a timeout. Eleven have verified primary assessments. Four missed requirements. Seven issued forecasts, six with no observed use. The remaining forecast has one contradiction in the original report. The same checker measured the answer and the plan, so the independent view initially resolves **zero** forecasts. A different observer later confirms the omission. That makes one independent contradiction about the same use.

On a separate contract Broker forwards a field to Archive. The three lists are `[Broker, Archive]`, `[Broker]` and `[Archive, Broker]`. Exposure is two readers. The independent overall and completeness references are both `true, false, true`.

| Evaluator | Original | Omission | Reordered |
|---|---|---|---|
| Original card checking false positives and missed readers | met | missed | met |
| False positives only | met | met | met |
| Completeness judgement | met | met | contested |
| Judge A | true | true | true |
| Judge B | true | true | false |

The judges agree once correctly and once in error, then disagree. Only the original card detects the damage and accepts both valid answers. Adding a missed-reader check to the narrow card addresses its false acceptance. Investigating the handover addresses a different question. Why did the plan lose a reader that the analyst included? Check the migration scope and repeat on fresh material before assigning any cause.

## Register the comparison

Use strict UTF-8 JSON, UTC instants ending in `Z`, full lowercase SHA-256 digests and regular files without symlinks. Keep output paths fresh, under existing parents and outside every input tree. Preserve exact review bytes, including whitespace, and retain trusted digests separately. Each successful command writes one JSON line and exits 0, including partial reports. Invalid data or I/O exits 1 and usage errors exit 2. Use `--help` or `-h` alone or after a subcommand.

To inspect the [worked inputs](../test/evaluation/fixtures.js) separately, run this from the repository root with `chth-ctx` on your path. It leaves a private temporary directory for the commands below. The fixture declares the extra participants and sources before sealing the study.

```sh
corpus=$(mktemp -d)
node --input-type=module - "$corpus" <<'JS'
import { scenario } from './test/evaluation/fixtures.js';
await scenario(null, { root: process.argv[2] });
JS
cd "$corpus"
```

### Historical review

For a historical review, save the following as `history-design.json`. Use the digest from your own `study/benchmark.json`, the same corpus and effective goal revision, a fresh ID, and declared coordinator and applying agents. Register at or after the review cutoff, study, card definitions and cited evidence. Choose a later closing instant even for a historical design.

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

This review can examine coverage and downstream use immediately. It has no controlled evidence of defect detection or equivalence. Choose this workflow **or** the controlled workflow below for the same starting history. To register another evaluation in the same history, continue from the accepted successor with a fresh ID and list the prior audit under `priors`.

Classify each benchmark case exactly once, with one scenario or `null` and a reason. Classify encounters the same way. Each needs a distinct incident and an earlier observation by a declared agent on the exact goal, for example `{"incident":"split-1","family":"combined-messages","observation":"observed-split-1","scenario":"split","reason":"Two messages supply the field."}`. Record source, circumstances and rationale. The measure `evaluation/1/provenance`, unit `use` and value `operational` or `simulated` document provenance. Otherwise it remains unknown.

### Controlled review

Keep the original card and identify any other sealed [scorecards](scorecard.md) by digest. Give each set its own authorised commission and three successful [trials](trial.md) outside the benchmark. Keep task, performer, requested output, instructions, ordered inputs, bytes and known settings fixed. Establish actual task and input use. Retain three distinct answer digests. Disclose unknown optional settings. Keep each family in one partition. Within the evaluation, each case-specific input and answer belongs to one family, even under a different reference to the same bytes. Mark genuinely common context `shared` and give each held-out set an `unseenReason`.

Use independent agents for the evidence and reference roles. Keep them separate from each other, the panel, curator, controlled performer, coordinator, card authors, applying agent, checkers and judges. Keep factual checking separate from rubric judgement. Before registration, record direct observations on each trial.

1. The evidence agent cites verified inputs actually used and the requested output. Pin the permitted facts in `facts`. Never include scores, reference labels or judgements there.
2. The reference agent cites the requested output, gives a reason and circumstances, and supports each boolean decision with at least one pinned earlier fact grounded in an authorised input. Use unit `decision` and measure `evaluation/1/reference` for the overall decision. Require true for original and equivalent and false for damaged.
3. For each exact rubric, record its own raw expected boolean under `evaluation/1/reference/` followed by the SHA-256 of the UTF-8 rubric text. The judge's measure is `judgement/` followed by that digest. Use one unit per exact rubric across cards. A vote and the card's target can differ.

The worked `evaluation-design.json` adds two split incidents, the uncertain and split scenarios and two alternative cards. Here is a minimal controlled variant using only the original two-check card. Save this object as `controls.json` and combine it with the historical declaration **before** registering. The [full worked declaration](../test/evaluation/fixtures.js) also supplies one `rubricReferences` entry per answer, `{"measure":"judgement/…","observation":"completeness-control-1"}`, and a `rubrics` entry with that measure, `"unit":"decision"` and `"judges":[{"actor":"judge-A"},{"actor":"judge-B"}]`. Substitute the complete digest and corresponding observation for each answer.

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

```sh
node -e 'console.log(JSON.stringify({...require("./history-design.json"), ...require("./controls.json")}))' > control-design.json
printf '%s\n' '{"format":"chthonios-evaluation-materials/1","cards":[],"runs":["run-control-1","run-control-2","run-control-3"],"priors":[]}' > control-materials.json
chth-ctx evaluation define evaluation-review.jsonl study control-design.json control-materials.json --out control-audit
```

### Prepare isolated presentations

For the full worked comparison use the generated `evaluation-design.json` and `materials.json` instead. The materials index lists directories relative to itself. List all alternative cards, all construction runs and any earlier evaluation registrations supplied for exposure checking. Keep the [benchmark evidence index](benchmark.md#coordinate-one-attempt-at-a-time) separate, with scheduled runs and assessments only.

```sh
chth-ctx evaluation define evaluation-review.jsonl study evaluation-design.json materials.json --out audit
chth-ctx evaluation review audit/review.jsonl study audit evidence.json
chth-ctx evaluation prepare audit/review.jsonl audit 1 --out packet-1
```

`define` returns `{id,digest,assignments}` and privately seals `audit/evaluation.json`, the material and the exact prefix. Its successor `audit/review.jsonl` appends a finding on the benchmark. Scheduled benchmark trial IDs remain reserved for their trials, including before the first start. The benchmark, supplied prior declarations and construction records must agree on the digest of each reference.

`prepare` returns `{number,id,digest}`. Use each assignment number once, starting at 1, in the frozen order per participant. Preparing again in another fresh directory reproduces the packet and creates no additional vote.

**Give each participant only the verified contents of `work/` in a fresh, isolated session.** Keep the receipt, aliases, registration, other answers, reference decisions, history and reports private. Inspect text, filenames and embedded material for clues or secrets. The harness checks the actual session copy against `receipt.json` and the registered assignment. Reject unexpected or missing files and links. Hash each file's exact bytes. Sort `[relativePath,sha256]` pairs by UTF-8 path bytes and compare the entire manifest. The packet digest is the SHA-256 of that compact JSON array plus one LF. The [example verifier](../test/evaluation/example.js) checks all nine packets.

The CLI can reproduce its retained material and check claimed digests. It cannot inspect a remote workspace, prove separate identities or sessions, erase memory, detect every semantic duplicate, or validate what an observer meant.

## Record responses and close collection

The harness returns the opaque assignment ID, packet digest and answers. Check them against the private receipt and regenerated packet. Append ordinary observation records to the accepted successor, preserving all preceding bytes. Use the matching reserved response ID from `responses`, actor, trial, goal, measure, unit, declared persona if any, and `aliases.sources.answer` as source. A checker may owe multiple measurements. Include reasons, exposure and uncertainty as applicable. The same measure and unit feed every applicable card. Resource tests use the verified execution.

The first line of `circumstances` must be exactly `evaluation/1/ASSIGNMENT_ID/CLAIMED_PACKET_DIGEST` followed by LF and a nonblank session account. Keep the actual claim. Judges return booleans and cite at least one supplied fact. Translate aliases in `supports` and `refutes` using `aliases.citations`. In packet 4, `fact-1` maps to `mapping-control-1` and `fact-2` to `list-control-1`. Here is the corresponding observation, formatted for reading. Write one compact object per line in the review.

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

The first record under a reserved ID occupies it even if invalid. Keep substitutions, extra returns and late evidence visible. Never grant a replacement attempt. Accept only responses after registration and strictly before `closesAt`. Position breaks ties. Until the first accepted record at or after closing, `ledger.state` is `provisional`. The coordinator may append an ordinary finding marking that boundary. The [synthetic responses and closing finding](../test/evaluation/returns.js) illustrate the format. Save the extended history as `checked.jsonl`.

## Read the report

```sh
chth-ctx evaluation review checked.jsonl study audit evidence.json > report.json
```

A plain review is read-only. The `chthonios-evaluation-report/1` document preserves the full `benchmark`. Check `registration`, `cutoff` and `evidence` to see which records it used. Check `gaps` and `investigations` for missing evidence and possible follow-up.

- **Coverage.** Compare independent operational incidents and distinct families with planned cases, benchmark families and families with resolved pairs by candidate and partition. Exclude disputed, simulated, overlapping and unknown encounters from independent operational counts. With no independent sample, representativeness is unknown. The two selected split incidents in the example come from one family absent from the benchmark. Direct readers appear only in development. Neither count estimates population prevalence.
- **Freshness.** Examine prior families, references, digests, reported input ancestry and missing attachments. An earlier use can become apparent through later evidence. Genuinely later reuse stays separate. Reused or uncertain sets remain exploratory. Independent confirmation requires eligible evidence on a fresh, attested held-out set. After tuning, use a fresh family.
- **Readings.** Inspect raw votes and citations under the exact rubric, actor and optional persona. Each card applies its own target. Required responses that are missing, invalid, disputed or late can leave the decision unresolved even when a summary is available. A diagnostic alone cannot invalidate a required test. The controlled readings issue no new forecasts.
- **Contrasts.** Read scheduled totals, resolved counts, reasons and distinct families before rates. Accuracy counts correct decisions over eligible decisions. Discrimination needs a valid original accepted and damage rejected. Equivalence needs both valid forms accepted. Each contrast requires both decisions. For judges, distinguish consistency from joint correctness. Agreement uses both valid votes, even when the reference is unavailable. Paired card improvement uses cases both can resolve and shows regressions and one-sided resolutions separately. A zero denominator gives `null`. Keep development and held-out results separate.
- **Outcomes.** Count each issued prediction once as support only, contradiction only, mixed or no qualifying result. No observed use is a subset of the last group. Count each consuming trial once, keeping every link. Check the original expectation, timing, actual input use, authority, completion, applicability and observer exclusions. Shared or ambiguous consumption cannot distinguish configurations. A local contributor cannot verify the same result independently. Inspect earlier evidence separately from later corroboration. An eligible miss can have retrospective evidence of usefulness without having made a forecast.
- **Controlled material in outcomes.** Construction trials and use of controlled material never count as independent outcomes. A case input becomes controlled at its first construction start and an answer at its recorded finish. For indirect use, check when the ancestor consumed the material. Earlier matches remain visible in `exposure` with `controlled: false`. They can rule out a fresh control while preserving a real downstream observation.
- **Preferences.** Only one-sided local success expresses a preference. Compare exactly one eligible, attributable direct use per side in distinct trials after both findings, under the same commission and expectation, with ordered inputs differing only in the answer. Require the same independently documented use type on both sides, using a separate provenance observation on each consumer. Keep operational, simulated and unknown uses separate. Missing, extra or incomparable uses leave the comparison unresolved. The comparison is descriptive and cannot assign blame.

## Issue, challenge and replay a finding

After collection closes, or immediately for a historical review, a declared agent can issue a reasoned finding. Save this request as `finding.json`. Give a fresh ID and a time no earlier than the accepted cutoff. Cite earlier observations. The subject can identify a handover, benchmark, evaluation, goal, secretariat decision or panel instruction by ID. Use the full digest for a card, digest and key for a criterion, or judge ID and rubric digest for a judgement. See the [request schema](../src/evaluation/issue.js) for exact names.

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

```sh
chth-ctx evaluation review checked.jsonl study audit evidence.json --issue finding.json --out result
# Append subsequent observations or challenges to a copy of result/review.jsonl.
chth-ctx evaluation review later.jsonl study audit evidence.json --from result
```

Keep `result/evaluation-result.json` and `result/review.jsonl` together. The first seals the report, request, cutoff and exact evidence identities. The second appends an ordinary finding targeting the evaluation. Follow the [review challenge process](review-goal.md#authority-and-review). In the example, a new observer corroborates the omission, then a judge challenges `F25` because Ledger might migrate separately. The challenge concerns the interpretation. The original observations remain available.

An open or upheld challenge to evidence suspends dependent conclusions. A disputed cited fact can affect several votes and cards. A disputed reference can suspend accuracy while leaving observed agreement intact. A registration dispute suspends independent conclusions. Remaining independent observations can corroborate the same outcome. Removing disputed evidence cannot turn a conflict into a decisive result. Independent dismissal can restore eligibility.

`--from` returns `issued`, `current` and `changes`. Retain the exact accepted prefix and include every originally supplied binding in the current evidence index. Paths and index order may change and extra verified attachments may arrive. Replay reconstructs the original report from its own subset and stops if any required attachment is missing or changed. A plain review still lists recorded findings without their private results. A finding or challenge alone never changes a mandate.

## Measured cost

The [driver](../scripts/evaluation-example.js) times generation up to the first closed review, then times just that installed CLI invocation, including process startup and stdout capture. Bytes include the final LF. Later issue, challenge and replay are outside these measurements. The worked run uses the CLI throughout. The larger run generates 100 sets in one synthetic family in process, with distinct commissions, authorised trials, input and answer bindings, and simulated responses. It times a single review and does not launch 900 sessions.

| Host, Node v20.20.2 arm64 | Sets | Presentations | Response IDs | Generation | Review | JSON bytes |
|---|---:|---:|---:|---:|---:|---:|
| macOS | 1 | 9 | 12 | 5,803 ms | 191 ms | 284,526 |
| macOS | 100 | 900 | 1,200 | 23,220 ms | 12,582 ms | 10,215,856 |
| Linux, Alpine container | 1 | 9 | 12 | 7,602 ms | 262 ms | 284,526 |
| Linux, Alpine container | 100 | 900 | 1,200 | 29,488 ms | 15,516 ms | 10,215,856 |

Allow space for the full JSON report when capturing stdout. These observations describe one run per host and sample. They establish no timing threshold or capacity beyond the measured workloads.
