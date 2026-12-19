# Use a scorecard

A scorecard turns a goal into tests. `chth-ctx scorecard` applies it to a finished trial and records a finding that
anyone can challenge. When you improve the tests, you can judge the same work again without running it again.

```text
chth-ctx scorecard define REVIEW DEFINITION --out CARD [--from CARD]
chth-ctx scorecard assess REVIEW CARD REQUEST --out ASSESSMENT [--run RUN]
chth-ctx scorecard review REVIEW ASSESSMENT... [--run RUN]...
```

- [How it works](#how-it-works)
- [Try two readings of one answer](#try-two-readings-of-one-answer)
- [Write declarations](#write-declarations)
- [How a result is reached](#how-a-result-is-reached)
- [Keep portable records](#keep-portable-records)
- [Review several assessments](#review-several-assessments)
- [Follow a recorded expectation](#follow-a-recorded-expectation)

Read [Measure agent work offline](offline.md) first for the shared words, file rules and exit codes. You also need a
[review](review-goal.md) and, normally, a recorded [trial](trial.md).

## How it works

- `define` seals a card for one exact goal revision. Improve it by defining the next revision with `--from`.
- `assess` applies a card to one trial, using the evidence up to a position you choose. It adds a finding to the review.
- `review` verifies several assessments and shows what changed between them.

Keep the cards, assessments and reference answers away from the performer.

## Try two readings of one answer

Billing reads `orderNumber`. Volume Metrics subscribes to the event and ignores the field. The analyst's recorded answer
names Billing. The first card checks only for false alarms. The second also checks for readers the answer missed.

Use an empty folder, with Node.js 20 or later and `chth-ctx` [on your path](cli.md#run-it). Run the blocks in order in one
shell. All the participants and data are made up.

### 1. Record the trial

This sets up the review, records trial `B1` and adds the checker's count of false alarms.

```sh
mkdir material returned
printf 'Billing reads orderNumber\nVolume Metrics ignores orderNumber\n' > material/graph.txt
printf 'Billing reads orderNumber. See the Billing row in graph.txt.\n' > returned/answer.txt
cat > review.jsonl <<'JSON'
{"format":"chthonios-review/1","corpus":"orders","panel":"board","participants":[{"id":"board","type":"organisation","name":"Board","reviewer":null},{"id":"coordinator","type":"organisation","name":"Coordinator","reviewer":null},{"id":"integration","type":"agent","name":"Card Author","reviewer":null},{"id":"analyst-a","type":"agent","name":"Performer","reviewer":null},{"id":"analyst-b","type":"agent","name":"Assessor","reviewer":null},{"id":"checker","type":"agent","name":"Evidence Checker","reviewer":null}],"sources":[{"id":"graph-b","revision":"graph/2","description":"Synthetic field-use mapping for Billing and Volume Metrics."}]}
{"pos":1,"at":"2026-12-14T01:00:01Z","id":"D1","actor":"board","kind":"directive","reason":"Set the outcome for field changes at the order façade.","key":"change-failures","effect":"Reduce integration failures caused by field changes","beneficiary":"Integration consumers","scope":"Order-number changes at the order façade","priorities":["Avoid avoidable integration failures"],"constraints":["Work within the agreed change window"],"budget":"Use the agreed change window","guidance":"Flag likely field dependencies for review within the change window."}
{"pos":2,"at":"2026-12-14T01:00:02Z","id":"G1","actor":"board","kind":"grant","reason":"Delegate goal management and commissioning for the change review.","goal":"D1","recipient":"coordinator","actions":["manage-goals","commission"],"from":"2026-12-14T00:00:00Z","until":"2026-12-15T00:00:00Z","maxTrials":2,"mayDelegate":false}
{"pos":3,"at":"2026-12-14T01:00:03Z","id":"I1","actor":"coordinator","kind":"goal","reason":"Give architects an evidence-based consumer impact assessment.","scope":"Order-number changes at the order façade","constraints":["Cite evidence from the supplied mapping"],"grant":"G1","key":"impact","parent":"D1","effect":"Identify consumers affected by an orderNumber change","beneficiary":"Architects","owner":"coordinator","signal":"An analyst identifies affected and unaffected consumers and explains uncertainty."}
{"pos":30,"at":"2026-12-14T01:00:30Z","id":"PAIR","actor":"coordinator","kind":"commission","reason":"Assess impact using the graph.","goal":"I1","grant":"G1","recipient":"analyst-a","task":"Identify consumers that would break if orderNumber changed.","permitted":[{"source":"graph-b"}],"requested":"answer","maxTrials":1,"until":"2026-12-15T00:00:00Z"}
JSON
node <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const sha256 = createHash('sha256').update(fs.readFileSync('material/graph.txt')).digest('hex')
fs.writeFileSync('trial-request.json', JSON.stringify({
  format: 'chthonios-trial-request/1', corpus: 'orders', trial: 'B1', commission: 'PAIR',
  actor: 'analyst-a', at: '2026-12-14T01:00:31Z', reason: 'Assess impact using graph B.',
  intent: 'initial', inputs: [{ ref: { source: 'graph-b' }, path: 'graph.txt', sha256 }],
  instructions: ['Cite the evidence.'], settings: { model: 'example' }
}))
JS
chth-ctx trial prepare review.jsonl trial-request.json --files material --out prep
node <<'JS'
const fs = require('node:fs')
const request = JSON.parse(fs.readFileSync('trial-request.json'))
const { taskSha256 } = JSON.parse(fs.readFileSync('prep/receipt.json'))
fs.writeFileSync('result.json', JSON.stringify({
  format: 'chthonios-trial-result/1', trial: request.trial, actor: request.actor,
  startedAt: request.at, startReason: 'Read the graph.', finish: 'FB1-run',
  finishedAt: '2026-12-14T01:00:32Z', finishReason: 'Returned the impact assessment.',
  result: 'success', reporter: 'harness', taskSha256, settings: request.settings,
  inputs: request.inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
  outputs: [{ name: 'answer', path: 'answer.txt' }]
}))
JS
chth-ctx trial record review.jsonl prep result.json --files returned --out run-b
cp run-b/review.jsonl through-33.jsonl
cat >> through-33.jsonl <<'JSON'
{"kind":"observation","id":"obs-B1","pos":33,"at":"2026-12-14T01:00:33Z","actor":"checker","goal":"I1","trial":"B1","subject":"B1","source":{"trial":"B1","output":"answer"},"reason":"Review the impact assessment.","circumstances":"Compare the answer with the supplied mapping.","measure":"false-positives","value":0,"unit":"consumers","denominator":2}
JSON
chth-ctx review-goal through-33.jsonl I1 --through 33 > original-report.json
```

### 2. Apply two cards to the same evidence

```sh
node <<'JS'
const fs = require('node:fs')
const write = (path, data) => fs.writeFileSync(path, JSON.stringify(data))
const definition = {
  format: 'chthonios-scorecard-definition/1', family: 'consumer-impact', corpus: 'orders',
  goal: 'I1', author: 'integration', at: '2026-12-14T01:00:33Z',
  reason: 'Check the impact assessment against the mapping.',
  criteria: [{
    key: 'false-positives', question: 'Does the answer flag consumers that ignore the field?',
    guidance: 'Identify the affected consumers.', reason: 'Avoid overstating the impact.', required: true,
    test: { kind: 'value', measure: 'false-positives', unit: 'consumers', op: 'eq', target: 0, exposure: true }
  }]
}
write('coverage.json', definition)
write('completeness.json', {
  ...definition, at: '2026-12-14T01:00:34Z', reason: 'Check for missed readers as well as false positives.',
  criteria: [...definition.criteria, {
    key: 'missed-readers', question: 'Does the answer miss any actual readers?',
    guidance: 'Identify the affected consumers.', reason: 'Check for omissions, including empty answers.',
    required: true,
    test: { kind: 'value', measure: 'missed-readers', unit: 'consumers', op: 'eq', target: 0, exposure: true }
  }]
})
const request = {
  format: 'chthonios-scorecard-request/1', trial: 'B1', through: 33, id: 'first-impact-finding',
  actor: 'analyst-b', at: '2026-12-14T01:00:34Z', reason: 'Assess the answer against the impact requirements.',
  uncertainty: 'The mapping covers two consumers.', proposal: 'Check actual readers independently.'
}
write('first.json', request)
write('second.json', { ...request, id: 'second-impact-finding', at: '2026-12-14T01:00:35Z' })
write('third.json', { ...request, id: 'third-impact-finding', through: 37, at: '2026-12-14T01:00:38Z' })
JS
chth-ctx scorecard define through-33.jsonl coverage.json --out card-1
chth-ctx scorecard assess through-33.jsonl card-1 first.json --run run-b --out first
chth-ctx scorecard define first/review.jsonl completeness.json --from card-1 --out card-2
chth-ctx scorecard assess first/review.jsonl card-2 second.json --run run-b --out second
chth-ctx scorecard review second/review.jsonl first second --run run-b > same-evidence.json
```

The first assessment is `met`. The second is `unknown`, because nobody has counted missed readers yet. In
`same-evidence.json` the change has `sameEvidence: true`: only the test changed.

The second test matters. An empty answer raises no false alarms, so it would pass the first card. It would also miss
Billing.

### 3. Add the missing evidence

A checker challenges the first finding and then counts the missed readers. The second card is applied again, up to the new
evidence.

```sh
cp second/review.jsonl accepted.jsonl
cat >> accepted.jsonl <<'JSON'
{"pos":36,"at":"2026-12-14T01:00:36Z","id":"empty-answer","kind":"challenge","actor":"checker","target":"first-impact-finding","reason":"Check whether the answer identifies actual readers.","grounds":"An empty answer can have zero false positives.","requested":"Count missed readers.","example":"An empty answer would miss Billing."}
{"pos":37,"at":"2026-12-14T01:00:37Z","id":"reader-count","kind":"observation","actor":"checker","goal":"I1","trial":"B1","subject":"B1","source":{"trial":"B1","output":"answer"},"reason":"Compare the named consumers to the mapping.","circumstances":"Billing is the only reader.","measure":"missed-readers","value":0,"unit":"consumers","denominator":1}
JSON
chth-ctx scorecard assess accepted.jsonl card-2 third.json --run run-b --out third
chth-ctx scorecard review third/review.jsonl first second third --run run-b > reassessment.json
chth-ctx review-goal third/review.jsonl I1 > challenged-report.json
chth-ctx review-goal third/review.jsonl I1 --through 33 > later-report-at-33.json
cmp original-report.json later-report-at-33.json
```

The third assessment is `met`. In `reassessment.json` the three results are `met`, `unknown` and `met`, and the second
change has `sameEvidence: false`.

The challenge `empty-answer` is still open. The new count answers its question, but only a resolution closes it. The last
command, `cmp`, prints nothing: the report at position 33 is byte for byte what it was before.

## Write declarations

### Definition — `chthonios-scorecard-definition/1`

| Field | Holds |
|---|---|
| `format`, `family`, `corpus` | The format above, a name for this line of cards, and the review's corpus ID |
| `goal` | The exact goal revision, which must be in force |
| `author` | A declared agent |
| `at` | A time no earlier than the review's last entry or the parent card |
| `reason` | What the tests cover, and what they leave to judgement |
| `criteria[]` | The tests, in order. At least one must be required |
| `expectation?` | A [prediction](#follow-a-recorded-expectation) about later use |

A new family starts at revision 1. `--from` adds a revision with the same family, corpus and goal. If the goal changes,
start a new family. Two people can each make a revision 2, so identify a card by its digest.

### Criteria

Each criterion has `key`, `question`, `guidance`, `reason`, `required` and `test`. Keys are unique. A criterion that is
not required is diagnostic. It can guide you, and it does not affect the summary.

| Test `kind` | Other fields | Passes when |
|---|---|---|
| `value` | `measure, unit, op, target, exposure?` | The value equals the target (`eq`), or is at least (`min`) or at most (`max`) a numeric target. With `exposure: true` the denominator must be above zero |
| `proportion` | `measure, unit, op, target` | The value divided by its denominator is within a `min` or `max` from 0 to 1. The denominator must be above zero |
| `judgement` | `rubric, unit, target` | A judge's true or false matches the boolean target |
| `resource` | `measure, unit, op, target` | A measurement reported by a verified run is within a numeric `min` or `max` |

### Request — `chthonios-scorecard-request/1`

| Field | Holds |
|---|---|
| `format`, `trial` | The format above, and a finished trial under the card's goal |
| `through` | The last position of evidence to use. It must exist |
| `id` | A new ID for the finding |
| `actor` | The assessor, a declared agent who did not do the work |
| `at` | A time no earlier than the card and the review's last entry |
| `reason`, `uncertainty`, `proposal` | Why, what is still unsure, and what to do next |

## How a result is reached

### Which evidence counts

- `value` and `proportion` tests use direct observations of the trial, under its exact goal revision. Observations by the
  panel or the performer do not count.
- `judgement` tests also need a declared agent other than the assessor. The judge gives a reason and cites at least one
  earlier direct observation of the same trial.
- `resource` tests need a verified run.

A judge's observation uses the measure `judgement/` followed by the SHA-256 of the rubric's exact text. `define` prints
that name under `rubrics`. Any change to the rubric, even a space, makes a new measure.

### Results

| Result | One criterion | The summary of required criteria |
|---|---|---|
| `missed` | Some evidence fails and none passes | Any criterion is `missed` |
| `contested` | Some passes and some fails | None is `missed`, and one is `contested` |
| `unknown` | Evidence is missing or has gaps | None of the above, and one is `unknown` |
| `met` | Evidence passes with no gaps | All are `met` |

The report keeps every measurement, conflict, exclusion and gap. It also shows when one participant had two roles. The
summary says nothing about whether the trial succeeded or was authorised.

## Keep portable records

| Command | Writes | Format |
|---|---|---|
| `define` | `card.json` | `chthonios-scorecard/1`: `format, definition, revision, parent, prefix, terms, rubrics, digest` |
| `assess` | `assessment.json` | `chthonios-assessment/1`: `format, card, request, evidence, issue, retrospective, trial, execution, overlaps, criteria, summary, supports, refutes, prediction, digest` |
| `assess` | `review.jsonl` | The review with the finding added |

`terms` keeps the goal, its parents and the directive as they were, with their guidance and limits.

The card's `prefix`, and the assessment's `evidence` and `issue`, each tie the record to exact review bytes with
`{pos, length, sha256}`. `evidence` ends at your cutoff. `issue` ends just before the finding, so it can be later.

`define` prints `family, revision, digest, rubrics`. `assess` prints `trial, id, digest, summary, prediction`.

## Review several assessments

With `--run`, an assessment is tied to that verified run. Without it, the assessment uses the review alone.

- Give `review` each tied run once. A missing, extra or conflicting run is an error.
- The assessments must share one trial or one card.
- For one trial, the report lists the changes between assessments. For one card, it lists the results across trials.
- `unverified` lists matching findings in the review whose assessments you did not supply.

`review` prints `corpus, cutoff, view, applications, changes, unverified`.

## Follow a recorded expectation

A card can predict what happens when someone uses the answer. Add this to the definition.

| Field | Holds |
|---|---|
| `output` | The output that will be used |
| `goal` | The goal revision of the work that uses it |
| `test` | A `value` or `proportion` test on that later work |
| `when?` | `{measure, unit}`: a different true or false observation that must be true for the test to apply |

An assessment makes the prediction only if its summary is `met` and the output exists.

`review` then follows recorded use of that exact output, including through other work. A later use supports or contradicts
the prediction when all of these are true.

- It started after the finding, and finished.
- Any `when` condition is true.
- The test is met or missed.
- The observer is independent of the panel, both performers, the author and the assessor.

If the condition is false, the use is out of scope. If evidence is missing or disputed, the result is unresolved. If the
use came before the finding, it stays `prior`, even when it is observed later. Use without a measured outcome shows
nothing either way.

A prediction gives no permission and proves no cause.

## Next

- [Run a benchmark](benchmark.md) to apply one card across many trials.
- [Evaluate the evaluators](evaluation.md) to find out whether a card catches the defects you care about.
