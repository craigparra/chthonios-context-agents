# Run a trial

A trial is one recorded attempt at a task. `chth-ctx trial` prepares the workspace, records what came back and compares
two attempts. You run the agent yourself, in whatever tool you normally use.

```text
chth-ctx trial prepare REVIEW REQUEST --files DIR --out PREP [--from RUN]
chth-ctx trial record REVIEW PREP RESULT --files DIR --out RUN
chth-ctx trial compare RUN_A RUN_B
```

- [How it works](#how-it-works)
- [Try two graph revisions](#try-two-graph-revisions)
- [Declarations](#declarations)
- [Private records and verification](#private-records-and-verification)
- [Reading a comparison](#reading-a-comparison)
- [Files and coordination](#files-and-coordination)

Read [Measure agent work offline](offline.md) first for the shared words, file rules and exit codes.

## How it works

1. You hold the latest accepted [review](review-goal.md). It already has a commission that permits the work.
2. `prepare` checks the authority and the input files, and writes a private record with a `work/` folder.
3. You give only `work/` to the agent.
4. The agent's harness reports what was used and returns the output files.
5. `record` checks the report against what was delivered, keeps copies and adds the start and finish to the review.
6. A checker adds observations about the answer.
7. `compare` sets two runs side by side.

Use the review from each run as the history for the next step.

## Try two graph revisions

The board wants to know which subscribers use the order number. One analyst answers twice, with a different graph each
time. The example plays every part itself, so it needs no real agent.

Use an empty folder, with Node.js 20 or later and `chth-ctx` [on your path](cli.md#run-it). Run the blocks in order in one
shell.

### 1. Prepare the first attempt

This writes two graphs, a review and two requests, then prepares attempt A.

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

`prep-A/work/` now holds `task.json` and `inputs/graph.txt`. That folder is all the performer should see.

### 2. Record what came back

Here a function stands in for the harness. It reads the delivered files, returns an answer and reports the hashes.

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

In a real session, take the hashes when the files are used. Reading the folder afterwards does not show what the agent
used.

### 3. Check, then vary one input

The checker adds an observation to the first run's review. The second request then changes the graph and keeps the first
run's instructions and reported settings.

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

The counts are 1 and 0: the first answer named one subscriber that ignores the field, and the second named none. The
table shows `inputSha256[0]` as `changed`, `model` as `equal` and `modelRevision` as `unknown`. These two attempts alone
do not show that the graph caused the difference.

## Declarations

You write two JSON files, a request and a result. The [rules for every file](offline.md#rules-for-every-file) apply. An
input reference is `{source}` for a source declared in the review, or `{trial, output}` for an earlier output.

### Request — `chthonios-trial-request/1`

| Field | Holds |
|---|---|
| `format`, `corpus` | The format above, and the review's corpus ID |
| `trial` | A new ID |
| `commission`, `actor` | The commission, and the performer it names |
| `at`, `reason` | The proposed start time, and why |
| `intent` | `initial`, `repeat` or `variant` |
| `inputs[]` | `{ref, path, sha256}`, one file for each reference and path. `path` is relative to `--files`, and is kept under `inputs/` |
| `instructions[]` | What the performer must do or avoid |
| `settings` | The intended [settings](#settings) |

The task, the requested output, the goal and the limits come from the review.

An `initial` request needs `inputs`, `instructions` and `settings`. They may be empty: `[]`, `[]` and `{}`.

For `repeat` or `variant`, give `--from RUN` and only what changes. Both words record your intent. The command treats
them alike.

| If you leave out | You get |
|---|---|
| `inputs` | The files the earlier run reported using, where they match what was delivered. If any use is unknown, mismatched or missing, you must list the inputs |
| `instructions` | The earlier instructions, if the run reported a matching task hash |
| A setting | The value the earlier run **reported**. Give `null` to make it unknown |

A list you give replaces the whole earlier list, even when it is empty. Supply every file you list under `--files`, even
one used before. A repeat still needs authority and an attempt left on the commission.

### Settings

| Setting | Type |
|---|---|
| `agent`, `agentVersion`, `provider`, `model`, `modelRevision`, `reasoningLevel`, `persona` | Text |
| `seed` | A whole number or text |
| `sampling` | Named numbers, such as `{"temperature": 0}` |
| `kit` | Exact kit version names, such as `["ingest-0123456789ab"]` |
| `tools`, `environment` | `{name, version}` objects with unique names |

- A missing setting or `null` means unknown.
- `{"applicable": false}` means the setting does not apply.
- An empty list means there were none.
- Order does not matter in lists, and `-0` equals `0`.

Record the platform and runtime versions that matter. Leave out credentials and full dumps of the environment.

### Result — `chthonios-trial-result/1`

| Field | Holds |
|---|---|
| `format`, `trial`, `actor` | The format above, the trial, and who really did the work |
| `startedAt`, `startReason` | The actual start, and why |
| `finish`, `finishedAt`, `finishReason` | A new ID for the finish, its time, and why |
| `result` | `success` or `failure` |
| `reporter` | The participant or harness that reports this |
| `taskSha256` | The hash of the `task.json` that was used, or `null` if unknown |
| `inputs` | What was used, in order, as `{ref, sha256, reporter?}`. `[]` means nothing. `null` means unknown |
| `settings` | The actual settings |
| `outputs[]` | `{name, path}` for each returned file, relative to `--files`. `[]` if none |
| `measurements?[]` | `{measure, value, unit, source}`, zero or more. `cost` uses a three-letter currency code. What you leave out stays unknown |

In `inputs`, a null `ref` means something was used and nobody knows what. A null `sha256` means its content is not known.

## Private records and verification

`prepare` and `record` print `corpus`, `trial`, `status`, `digest` and `gaps`. `record` adds `result`.

### What `prepare` writes

| Path | Holds |
|---|---|
| `receipt.json` | `chthonios-trial-preparation/1`: `format, request, baseline, prefix, check, taskSha256, index, gaps, digest` |
| `task.json`, `inputs/` | Your private copies |
| `work/` | The performer's separate copies of the same files |

`task.json` has `task`, `requested` and `instructions`. `check` records the proposed start's authority and the terms it
relies on. Only `within` can be prepared. `baseline` is null, or `{trial, digest, gaps, reselected}`.

Preparing reserves nothing and gives no permission. Budgets and prose limits still need a person.

### What `record` writes

| Path | Holds |
|---|---|
| `execution.json` | `chthonios-trial-execution/1`: `format, receipt, result, start, finish, prefix, authority, use, outputs, index, gaps, digest` |
| `task.json`, `inputs/`, `outputs/` | Copies that make the run complete on its own |
| `review.jsonl` | The review with this start and finish added |

A failed attempt counts and is recorded like any other. If the review already has exactly this start, it is reused.

### How use is checked

The recorder checks file contents. What the agent really used remains a claim by the reporter. `use` keeps each claim,
who made it and the result of the check.

The review's start gets `inputs: null` if an input is unidentified, its hashes conflict or it does not match what was
delivered. The separate claims stay in `execution.json`, and changed files earn no credit. A reference without a hash can
still be linked to the trial that produced it.

Each use that can be identified is also checked against the commission. If one was not permitted, the execution's
authority is `outside`. The review alone may show `indeterminate`, because it holds only the null list.

### How history and files are tied together

- `prefix` holds the last position, length and hash of the review that was used. You can add lines after it. Any change
  before it, even in spacing, breaks the link.
- `index` ties each reference to one set of bytes, as `{ref, sha256, origin}`. It carries forward every earlier entry. If
  a file's bytes change, give it a new reference. `origin` names the trial and whether the `coordinator` or the
  `recorder` supplied it.
- `gaps` lists what is unknown, with the field and the reason.

Any command that reuses a run checks its records and files again.

## Reading a comparison

`compare` needs two runs from one corpus, where one review continues the other. It returns `corpus`, `cutoff`, `left`,
`right` and `conditions`.

- **`conditions`** marks each condition `equal`, `changed` or `unknown`. It is `unknown` if either side lacks a value. A
  new reference shows as changed, even if the bytes are the same.
- **`left` and `right`** hold each run's times, outcome, measurements and observations. `deviations` lists where the
  reported use differs from the preparation. Later observations are linked through the outputs that were used.

Each trial keeps its own goal. The comparison gives no score and does not say what caused a difference. Two runs with
equal conditions can still give different answers.

If the two runs tie one reference to different bytes, the comparison stops and names the hash. Claims that were already
set aside when recorded do not cause this.

## Files and coordination

- `--files` must name an existing folder every time, even when you have no new files.
- Use relative paths with `/`. Avoid links, `..`, and names that differ only in case or Unicode form.
- When the review you pass sits beside an `execution.json`, that whole run folder is protected. Write the new run
  elsewhere.
- A lock beside the output keeps two of these commands apart. It does not stop other programs. A crash may leave the
  lock or a staging folder behind.
- Preparing two attempts at once reserves neither. Have one coordinator put them in order.

## Next

- [Use a scorecard](scorecard.md) to test the answer against requirements.
- [Run a benchmark](benchmark.md) to repeat the comparison fairly.
