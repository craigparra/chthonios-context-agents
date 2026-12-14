# Define and review scorecards offline

A scorecard records how an agent turned historical goal guidance into testable requirements. Apply it to a finished trial at a chosen evidence cutoff. Each assessment issues a finding that any participant can challenge. Keep the private review, cards, assessments, runs and reference answers outside the performer's workspace. Use only local paths. See [the review format](review-goal.md) and [offline trials](trial.md).

Use [repeated benchmarks](benchmark.md) to apply one fixed card across development and held-out cases. The first finding with that card on each scheduled trial remains primary across later assessments.

```text
chth-ctx scorecard define REVIEW DEFINITION --out CARD [--from CARD]
chth-ctx scorecard assess REVIEW CARD REQUEST --out ASSESSMENT [--run RUN]
chth-ctx scorecard review REVIEW ASSESSMENT... [--run RUN]...
```

## Try two readings of B1

Use an empty scratch directory with Node 20 and the installed `chth-ctx` on your path. Run the blocks in order in the same shell. The example simulates trial B1 and its checker using a synthetic mapping. Billing reads `orderNumber` and Volume Metrics subscribes to the event but ignores the field. The recorded answer identifies Billing. The author `integration`, assessor `analyst-b` and checker `checker` are declared agents distinct from the performer `analyst-a`.

Set up the review and capture the synthetic run.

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

Define two revisions of the same family under `I1`. The first checks for false positives. The second also checks for missed readers. Both requests use the same B1 evidence cutoff and the same captured run. Citation quality remains outside the tests.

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

The first assessment is `met` and the second is `unknown`. In `same-evidence.json` the change has `sameEvidence: true`. The false-positive criterion stays `met` with 0 of 2. The missed-reader criterion changes from `absent` to `unknown` because revision 2 requires a count. An empty answer would also have zero false positives and would miss Billing. With both counts measured, that answer would meet revision 1 and miss revision 2.

Keep the first finding open to challenge. Append the challenge and the checker's later count to a copy of the latest review. Reassess B1 with the same second card at the new evidence cutoff.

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

The third assessment is `met`. In `reassessment.json` the applications remain `met`, `unknown` and `met` in finding order. The second change has `sameEvidence: false`. The first finding still has an open `empty-answer` challenge in both full reports. The later count addresses the missing check and a separate resolution would be needed to close the challenge. The report at position 33 is byte-for-byte identical.

## Write declarations

Definitions and requests are strict UTF-8 JSON objects. Text must be nonblank, timestamps use UTC ending in `Z`, and cutoffs select existing positive safe integer positions. Only declared agents can author or apply a card. The assessor must be a different participant from the trial performer. A persona is descriptive. Author and assessor overlap and any observations by the assessor remain visible.

| Format | Fields |
|---|---|
| `chthonios-scorecard-definition/1` | `format, family, corpus, goal, author, at, reason, criteria, expectation?`. Use the exact effective goal revision. A definition time must be at or after the supplied history and any parent definition. |
| `chthonios-scorecard-request/1` | `format, trial, through, id, actor, at, reason, uncertainty, proposal`. Supply a finished trial under the card's goal, a fresh finding ID and an issue time at or after the card definition and latest history entry. |

Each criterion has `key, question, guidance, reason, required, test`. Keys must be unique and the author supplies them in order. At least one criterion must set `required` to `true`. Use the rationale to explain what the checks cover and what remains for judgement. A new family starts at revision 1. `--from` keeps the family, corpus and exact goal revision fixed and records the parent digest. A changed goal requires a new family. Keep prior cards. Forks can share a revision number, so use the full digest as identity.

| Test | Fields and behavior |
|---|---|
| `value` | `kind, measure, unit, op, target, exposure?`. Use `eq` for a number, boolean or string. Numeric `min` and `max` bounds are inclusive. `exposure: true` on a numeric test requires a positive denominator. |
| `proportion` | `kind, measure, unit, op, target`. Divide the numerator by a positive denominator. Use `min` or `max` and a target in [0, 1]. |
| `judgement` | `kind, rubric, unit, target` with a boolean target. |
| `resource` | `kind, measure, unit, op, target` with numeric `min` or `max`. Uses reported measurements from a verified run. |

Quality tests use direct observations under the trial's exact goal revision. The panel and performer are excluded as observers. A rubric judgement also requires a declared agent distinct from the assessor. Use `judgement/` followed by the full lowercase SHA-256 of the exact UTF-8 rubric text as the observation's measure. `define` returns this name in `rubrics`. A whitespace change in the rubric creates a different measure. The judge gives a reason and uses `supports` or `refutes` to cite at least one earlier direct observation about the same trial. Unsupported or unrelated citations leave gaps.

The reports retain measurements, conflicting observations, exclusions and gaps. A criterion is `contested` when valid evidence both passes and fails, `missed` when evidence fails and none passes, `met` when it passes without gaps, and otherwise `unknown`. Overall summary gives precedence to `missed`, then `contested`, then `unknown` among the required criteria. Diagnostic criteria can inform follow-up. The summary stays separate from execution result and authority.

## Keep portable records

- `define` writes `CARD/card.json` in format `chthonios-scorecard/1`. It contains `format, definition, revision, parent, prefix, terms, rubrics, digest`. Terms preserve the historical goal, ancestors and directive including their guidance and constraints.
- `assess` writes `ASSESSMENT/assessment.json` in format `chthonios-assessment/1` and `ASSESSMENT/review.jsonl` with the new finding appended. The assessment contains `format, card, request, evidence, issue, retrospective, trial, execution, overlaps, criteria, summary, supports, refutes, prediction, digest`. It embeds the sealed card. The finding links both digests and cites supporting and refuting observation IDs.
- The card's `prefix`, the assessment's `evidence` through the requested cutoff and its `issue` immediately before appending the finding each store `{pos, length, sha256}` over exact history bytes. The issue history can be newer than the selected evidence. Pass the latest accepted successor review into subsequent work.
- Accepted histories and the referenced files must be regular files under real directories. Supply a fresh output directory under an existing parent outside supplied record trees. The CLI publishes it atomically and keeps inputs intact. Relocation preserves identities.
- Keep trusted digests separately from the records. The digest seals the UTF-8 JSON body with UTF-8-sorted object keys and a trailing newline. Replay checks contents and history bindings. Authenticating a participant or selecting between competing histories requires outside information.

When an assessment uses `--run`, the command verifies the captured run and binds its execution digest. Omit it to assess from review records alone. Supply each distinct bound run exactly once when reviewing. Review rejects missing, extra or contradictory run bindings. It verifies the assessments and their attached findings against the accepted history. Supplied applications must share either one trial or one card digest. The report lists comparisons for a single trial or applications across trials for one card. It also lists matching finding IDs without supplied assessments in `unverified`. Those findings are outside the verified set.

## Follow a recorded expectation

A definition may carry `expectation: {output, goal, test, when?}`. Name an output of the assessed trial, an effective consuming goal revision and a `value` or `proportion` test for later use. Optional `when: {measure, unit}` names a distinct boolean observation that must be true for the test to apply. The assessment issues a prediction when the summary is `met` and the named output exists.

The report follows recorded consumption of the exact output, including through intermediaries, and retains uncertain attribution. Recorded use alone supplies no test result. Only a consuming trial that started after the finding can support or contradict it. A late observation on an earlier use stays prior. For a subsequent test the observer must be independent of the panel, both performers, the author and the assessor. A finished use with an applicable condition and a met or missed test supports or contradicts the prediction. A false condition puts it outside scope. Missing or disputed conditions and outcomes remain unresolved. Scores and predictions confer no permission, promotion or causal conclusion.

Each successful command writes one newline-terminated JSON object and exits 0, including missed or contested requirements. `define` prints `family, revision, digest, rubrics`. `assess` prints `trial, id, digest, summary, prediction` using the trial and finding IDs. `review` prints `corpus, cutoff, view, applications, changes, unverified`. Help prints usage and exits 0. Invalid arguments exit 2. Invalid records and file errors exit 1 with a bounded diagnostic on stderr and no partial report.
