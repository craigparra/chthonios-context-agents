# Prepare, record and compare offline trials

One coordinator supplies the latest accepted [review history](review-goal.md) and keeps the private records. An agent works in its usual harness. The CLI handles only explicit local files. It never launches the agent, runs supplied code, loads a profile or contacts a service.

To assess a captured run against versioned requirements and follow its predictions into later work, see [offline scorecards](scorecard.md). Use the latest accepted successor review when preparing another trial.

For [repeated benchmarks](benchmark.md), use `benchmark prepare` to select the next registered attempt. Capture the result with the same `trial record` command described here.

```text
chth-ctx trial prepare REVIEW REQUEST --files DIR --out PREP [--from RUN]
chth-ctx trial record REVIEW PREP RESULT --files DIR --out RUN
chth-ctx trial compare RUN_A RUN_B
```

## Try two graph revisions

Use an empty scratch directory with Node 20 and the installed `chth-ctx` on your path. Run the blocks in order in one shell. The example simulates two sessions and independent observations. It needs no checkout or real agent.

The board wants to know which subscribers use the order number. The coordinator can ask one analyst twice. Each request selects one permitted source at the same logical path.

```sh
mkdir A B
printf 'Billing subscribes\nMetrics subscribes\n' > A/graph.txt
printf 'Billing reads orderNumber\nMetrics ignores orderNumber\n' > B/graph.txt
node <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const sources = ['A', 'B'].map(id => ({ id, revision: 'graph/' + id, description: 'Subscription graph ' + id }))
const participants = ['board', 'coordinator', 'analyst', 'checker'].map(id =>
  ({ id, name: id, type: id === 'analyst' ? 'agent' : 'organisation', reviewer: null }))
const until = '2026-12-15T00:00:00Z'
const history = [
  { format: 'chthonios-review/1', corpus: 'orders', panel: 'board', participants, sources },
  { pos: 1, at: '2026-12-14T01:00:01Z', kind: 'directive', id: 'D1', actor: 'board',
    reason: 'Assess a field change', key: 'impact', effect: 'Protect readers', beneficiary: 'Consumers',
    scope: 'Order events', priorities: ['Accuracy'], constraints: [], budget: 'One day',
    guidance: 'Distinguish use from subscription' },
  { pos: 2, at: '2026-12-14T01:00:02Z', kind: 'grant', id: 'G1', actor: 'board',
    reason: 'Delegate the check', goal: 'D1', recipient: 'coordinator', actions: ['commission'],
    from: '2026-12-14T00:00:00Z', until, maxTrials: 2, mayDelegate: false },
  { pos: 3, at: '2026-12-14T01:00:03Z', kind: 'commission', id: 'PAIR', actor: 'coordinator',
    reason: 'Compare two graphs', goal: 'D1', grant: 'G1', recipient: 'analyst',
    task: 'Which subscribers read orderNumber?', permitted: [{ source: 'A' }, { source: 'B' }],
    requested: 'answer', maxTrials: 2, until }
]
fs.writeFileSync('review.jsonl', history.map(row => JSON.stringify(row)).join('\n') + '\n')
for (const source of ['A', 'B']) {
  const path = 'graph.txt'
  const sha256 = createHash('sha256').update(fs.readFileSync(source + '/' + path)).digest('hex')
  const request = {
    format: 'chthonios-trial-request/1', corpus: 'orders', commission: 'PAIR', actor: 'analyst',
    trial: source + '1', reason: 'Assess graph ' + source, inputs: [{ ref: { source }, path, sha256 }]
  }
  const selection = source === 'A'
    ? { intent: 'initial', at: '2026-12-14T01:00:04Z', instructions: ['List names.'], settings: { model: 'demo' } }
    : { intent: 'variant', at: '2026-12-14T01:00:07Z' }
  fs.writeFileSync(source + '.json', JSON.stringify({ ...request, ...selection }))
}
JS
chth-ctx trial prepare review.jsonl A.json --files A --out prep-A
```

**Transfer only `prep-A/work/` to an isolated session.** Check the text and files for hints first. The performer gets `task.json` and `inputs/graph.txt`. Keep receipts, previous results, expected answers and observer notes private. Directory layout alone cannot confine an agent with broader filesystem access.

Here the coordinator simulates the harness reading the delivered bytes and returning an answer. In a real session obtain the hashes at use time. Reading working files after the session cannot establish what the performer used.

```sh
simulate_session() {
  node - "$1" <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const source = process.argv[2]
const trial = source + '1'
const read = name => fs.readFileSync('prep-' + source + '/work/' + name)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const taskSha256 = hash(read('task.json'))
const graph = read('inputs/graph.txt')
const first = source === 'A'
const result = {
  format: 'chthonios-trial-result/1', trial, actor: 'analyst', reporter: 'demo-harness',
  startedAt: first ? '2026-12-14T01:00:04Z' : '2026-12-14T01:00:07Z', startReason: 'Read the graph',
  finish: 'F' + trial, finishedAt: first ? '2026-12-14T01:00:05Z' : '2026-12-14T01:00:08Z',
  finishReason: 'Returned names', result: 'success', taskSha256,
  inputs: [{ ref: { source }, sha256: hash(graph) }], settings: { model: 'demo' },
  outputs: [{ name: 'answer', path: 'names.txt' }],
  measurements: [{ measure: 'cost', value: 0, unit: 'USD', source: 'simulation' }]
}
fs.mkdirSync('returned-' + source)
fs.writeFileSync('returned-' + source + '/names.txt', first ? 'Billing, Metrics' : 'Billing')
fs.writeFileSync('result-' + source + '.json', JSON.stringify(result))
JS
}
simulate_session A
chth-ctx trial record review.jsonl prep-A result-A.json --files returned-A --out run-A
```

The checker appends one observation per answer. Use the first run's extended review as the next history. The second request replaces the graph and inherits the instructions and reported settings.

```sh
cat >> run-A/review.jsonl <<'JSON'
{"pos":6,"at":"2026-12-14T01:00:06Z","id":"OA","kind":"observation","actor":"checker","reason":"Check names","goal":"D1","subject":"A1","trial":"A1","source":{"trial":"A1","output":"answer"},"circumstances":"Checked against the consumer mapping","measure":"false-positives","value":1,"unit":"consumers","denominator":2}
JSON
chth-ctx trial prepare run-A/review.jsonl B.json --from run-A --files B --out prep-B
simulate_session B
chth-ctx trial record run-A/review.jsonl prep-B result-B.json --files returned-B --out run-B
cat >> run-B/review.jsonl <<'JSON'
{"pos":9,"at":"2026-12-14T01:00:09Z","id":"OB","kind":"observation","actor":"checker","reason":"Check names","goal":"D1","subject":"B1","trial":"B1","source":{"trial":"B1","output":"answer"},"circumstances":"Checked against the consumer mapping","measure":"false-positives","value":0,"unit":"consumers","denominator":2}
JSON
chth-ctx review-goal run-B/review.jsonl D1 > goal.json
chth-ctx trial compare run-A run-B > comparison.json
node -e 'const r = require("./comparison.json")
console.log(r.left.direct[0].value, r.right.direct[0].value)
console.table(r.conditions.filter(c => ["model", "modelRevision", "inputSha256[0]"].includes(c.field)))'
```

Expect counts of 1 and 0. The graph bytes changed. The model alias is equal and the exact revision remains unknown. These observations alone cannot explain the difference.

## Declarations

Use strict UTF-8 JSON objects, nonblank identifiers and text, explicit UTC instants ending in `Z` and full lowercase SHA-256 hex over raw file bytes. Unknown fields are errors. A reference is exactly `{source}` for a source ID in the header or `{trial,output}` for an earlier named output.

### Request — `chthonios-trial-request/1`

Supply `format, corpus, trial, commission, actor, at, reason, intent`. Choose a fresh trial ID, the intended performer and proposed start. The review determines the task, requested output, goal, guidance and limits. An `initial` request also requires all three fields below.

- `inputs` is an ordered array of `{ref,path,sha256}`, one file per distinct reference and path. The path under `--files` becomes its logical path under `inputs/`.
- `instructions` is an array of operational instructions and constraints for the performer.
- `settings` describes the intended runtime. Empty selections `[]`, `[]` and `{}` respectively are valid.

Use `--from RUN` for `repeat` or `variant`. Both record intent. Each **explicit** input or instruction list replaces the entire list, including when empty. Supply every explicitly selected file under `--files`, even when reselecting an earlier input. Omitting inputs reuses only reported uses matching verified retained offers, in first-use order. Unknown, mismatched or unavailable use requires an explicit selection. Omitting instructions requires a matching reported task hash. Settings inherit the baseline's **reported** values field by field. Override a field with a full replacement, including `null` for unknown. A repeat still needs valid authority and another available attempt.

### Settings

Text fields are `agent, agentVersion, provider, model, modelRevision, reasoningLevel, persona`. Use integer or text for `seed`, named finite numbers for `sampling`, unique exact version names such as `ingest-0123456789ab` for `kit`, and arrays of `{name,version}` with unique names for `tools` and `environment`. Include relevant platform and runtime versions explicitly. Unordered settings are normalized. Keep credentials and ambient environment dumps out.

After inheritance, missing or null fields mean unknown. Use `{"applicable":false}` for an inapplicable setting and an empty list for known absence. Numeric seeds and sampling parameters treat `-0` and `0` as the same value.

### Result — `chthonios-trial-result/1`

Supply `format, trial, actor, startedAt, startReason, finish, finishedAt, finishReason, result, reporter, taskSha256, inputs, settings, outputs`. Use the actual performer for `actor` and the reporting participant or harness for `reporter`. The persona is a setting. Choose a fresh finish ID and report `success` or `failure`.

- Report actual settings and the delivered task hash, or `null` for an unknown hash. Supply `inputs: null` for unknown use, `[]` for no use or ordered `{ref,sha256,reporter?}` claims. A null reference means unidentified use. A null digest leaves content unknown. The optional reporter overrides the overall reporter for that claim.
- List distinct `{name,path}` outputs relative to the returned `--files` root. Use `[]` when nothing was returned.
- Optional `measurements` holds raw `{measure,value,unit,source}` entries. Use finite nonnegative values and a three-letter uppercase currency unit for `cost`. Zero is known. Omitted measurements stay unknown.

## Private records and verification

The CLI writes a single newline-terminated JSON object on success. Preparation and recording summarize `corpus, trial, status, digest, gaps`. Recording also returns `result`. Help and successful commands exit 0, including valid failures and out-of-scope captures. Usage errors exit 2. Invalid data and I/O errors exit 1 with a diagnostic on stderr.

- `receipt.json` (`chthonios-trial-preparation/1`) contains `format, request, baseline, prefix, check, taskSha256, index, gaps, digest`. It retains the resolved request and proposed authority check with governing terms. Only `within` permits preparation. Budgets and prose constraints still need judgement. The baseline is null or `{trial,digest,gaps,reselected}`. Private `task.json` contains `task, requested, instructions`. It and selected `inputs/` have independent copies under `work/`.
- `execution.json` (`chthonios-trial-execution/1`) contains `format, receipt, result, start, finish, prefix, authority, use, outputs, index, gaps, digest`. It embeds the receipt body and declaration. The standalone run includes its own private task, selected inputs, returned `outputs/` and successor `review.jsonl`. Each output binds `{ref,sha256}`. The actual authority check records status and reasons. Gaps identify a field, reason and relevant reference where available.
- `use` retains task and input claims, reporters and checks. The recorder verifies private bytes. Reports of actual use remain assertions. A reference without a digest can still link to a producer. An unidentified input, contradictory digests or a known mismatch makes the review start's entire input list null. Individual claims survive in the execution without assigning credit for changed bytes.
- When the list is incomplete, the recorder checks each identifiable use against the commission at the original start. A prohibited use makes the execution's authority status `outside`. The reasons preserve both the violation and the uncertainty. The review alone may show `indeterminate` because it contains only the null list.
- Each `prefix` binds the last position, byte length and SHA-256 through preparation or finish. Append at a record boundary. Even reformatting earlier lines breaks the binding. Recording accepts extensions, reuses an exactly matching start if present and appends missing entries in order. A recipient's failed attempt counts. Preparation reserves nothing and grants no permissions.
- Each `index` holds `{ref,sha256,origin}` in first-binding order. Origin names the trial and kind (`coordinator` for asserted inputs or `recorder` for captured outputs). Inherit the entire index, including unused bindings. Reintroducing a file requires matching bytes. Changed bytes require a new reference. Separate chains can know different bindings until compared.
- The outer `digest` covers compact UTF-8 JSON with keys ordered by UTF-8 bytes, a final newline and the outer digest omitted. Keep a trusted copy. Hashes detect changes relative to that record and cannot authenticate a reporter. Both commands that reuse runs verify the records and retained files.

## Reading a comparison

`compare` requires the same corpus, compatible indexes and one supplied review that is a byte prefix of the other. It returns `corpus, cutoff, left, right, conditions`. Rows compare each field as `equal`, `changed` or `unknown` if either side lacks a value. A changed reference remains visible even with identical bytes. Each side's `deviations` compares preparation with reported use. Times, outcomes and measurements stay separate from conditions.

Comparison checks both runs' reported input digests against the combined index. If a binding from the other run contradicts a previously identifiable use, comparison stops with a SHA-256 diagnostic and leaves both histories intact. Claims already excluded at capture for mismatched or conflicting digests stay excluded and do not block comparison.

The longer review supplies direct observations about each trial and downstream observations linked through consumed outputs. Each trial keeps its own goal. Child outcomes cannot establish a parent goal. The report makes no scoring, causal or promotion decision. Identical conditions still permit different answers.

## Filesystem and coordination limits

Use an existing directory for `--files` on every preparation and recording, even with no new files. Select regular files by relative slash-separated paths. Avoid links, traversal, case or Unicode collisions and overlapping destinations. Files remain opaque. Choose a fresh `--out` under an existing parent, outside all supplied trees. When recording, a sibling `execution.json` beside the supplied review protects that entire containing directory from receiving the new run.

Keep inputs, ancestors and the output parent stable during each command. A sibling lock coordinates cooperating writers only. Unrelated processes can race path checks or publication. A crash may leave a staging directory or lock. One coordinator must sequence the latest history. Parallel preparations do not reserve attempts and the CLI cannot decide which divergent history to accept.
