# Phase 2.2 — Execution Records Implementation Plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Let a coordinator prepare a verified trial for an ordinary agent session, capture the work and compare it with another attempt, including what remains unknown.

**Architecture** — Add `chth-ctx trial prepare`, `record` and `compare` to the agents CLI. Reuse the Phase 2.1 reader and authority rules, preserving the exact source history. Bind separate portable records to the history and retained files with SHA-256.

**Tech stack** — Node 20, ECMAScript modules, Node built-ins, the existing Zod 4 dependency and `node:test`.

**Spec** — [Approved execution records design](../specs/2026-12-14-execution-records-design.md), [review format](../../review-goal.md) and [vision](../../chthonios-vision.md).

## Global constraints

- Work entirely in `chthonios-context-agents` on macOS and Linux. Run offline from any directory. No new dependencies, service, profile, model execution, installation into the corpus, graph changes or publishing.
- Use explicit caller paths. Never discover `chthonios-context-bench`, load a live kit, run supplied code or inspect credentials. Never copy a whole directory. A regular file is opaque bytes.
- Preserve `chthonios-review/1`, original bytes, stable references and position order. Keep the original orders fixture unchanged. A proposed check reserves no attempt and confers no permission.
- Keep private records and answers outside the performer workspace. Never infer actual use from preparation. Separate verified bytes, reported facts and unknown values. Keep raw measurements and failures. Make no score, promotion or causal judgement.
- No absolute paths, host clock, locale, Git metadata or implicit settings in persistent output. Use explicit UTC times and full lowercase SHA-256 digests. Verify every supplied package before reuse. Only write to a fresh destination.
- Use Node 20 for every test command. Where it is not the default, prefix commands with `npm exec --offline --yes --package=node@20 --`. Commit only named paths at each step.

## Review focus

1. A valid JSONL prefix without a final newline can also be the first bytes of a rewritten last record. Require a record boundary, the original length and digest. Task 3.
2. A nested link or case-equivalent destination can expose unlisted files or overwrite supplied material. Check actual directory components and logical names. Task 2.
3. A working copy can change after handoff. Keep reported mismatches visible and prevent false producer credit, including mixed known and unknown inputs. Tasks 1 and 5.
4. A variant can skip X, use Y, then reintroduce X under different bytes after the original directory is gone. Carry forward even unused bindings. Tasks 1 and 5.
5. Equal aliases or two absent digests can make different runs look identical. Separate known differences from unknowns and identify the exact consuming trials. Task 6.

---

## File map and shared decisions

| Task | Files under `src/trial/` | Responsibility |
|---|---|---|
| 1 | `protocol.js`, `bindings.js` | Strict declarations, reference identity, evidence of use and inherited bindings |
| 2 | `storage.js` | Safe local file access, integrity checks and fresh destinations |
| 3 | `history.js` | Byte-preserving extensions, authority and actual attempts |
| 4 | `prepare.js` | Selection, private receipt and performer files |
| 5 | `record.js`, `run.js` | Successor history, retained results and standalone verification |
| 6 | `compare.js` | Reported conditions, measurements and observations |
| 7 | `src/commands/trial.js`, `bin/cli.js`, docs and packaging tests | Public commands and a runnable workflow |

Use corresponding tests under `test/trial/` and `test/commands/`. No top-level fixture writes in helper modules. The shared decisions below define the interfaces for all tasks.

### Versioned declarations

Strict UTF-8 JSON objects. Reject unknown fields, blank IDs, invalid timestamps and invalid hashes. Use the Phase 2.1 `ref` shapes `{source}` or `{trial,output}` exactly. The following names are literal. A question mark means optional.

- **Request** — `{format:"chthonios-trial-request/1",corpus,trial,commission,actor,at,reason,intent,inputs?,instructions?,settings?}`. Intent is `initial`, `repeat` or `variant`. Reason explains purpose. Inputs are an ordered list of `{ref,path,sha256}` with one file per distinct reference. Path is both the material's relative path and its logical name in the workspace. Instructions are an array of operational instructions and constraints. Initial requests require inputs, instructions and settings, allowing `[]`, `[]` and `{}` respectively. Omission is reserved for inheritance with `--from`. An explicit list replaces the whole list.
- **Settings** — Fields `agent,agentVersion,provider,model,modelRevision,reasoningLevel,persona,seed,sampling,kit,tools,environment`. Text for identifiers and versions. Use integer or text for seed, named finite numeric parameters for sampling, an array of exact kit version names validated by `versionItem` from `src/kit/version.js`, and arrays of unique `{name,version}` for tools and environment. Explicitly list the platform and runtime here when relevant. Omitted or null fields are unknown. A literal object `{"applicable":false}` on a setting means inapplicable. Known empty lists are distinct from all of these. Use stable ordering for unordered settings. Never capture an ambient environment.
- **Result** — `{format:"chthonios-trial-result/1",trial,actor,startedAt,startReason,finish,finishedAt,finishReason,result,reporter,taskSha256,inputs,settings,outputs,measurements?}`. Finish is the finish ID. Result is `success` or `failure`. Reporter identifies the harness or participant supplying the declaration. Task hash may be null. Inputs are null or an ordered list of `{ref,sha256,reporter?}`, with null hash for unobserved bytes. Permit a null ref for unidentified use. Explicit input reporter overrides the declaration's reporter. Outputs are distinct `{name,path}` entries relative to returned files. Measurements are an array of `{measure,value,unit,source}`, finite nonnegative value including zero. For `measure:"cost"` use a three-letter uppercase currency code as the unit. No implicit measurement defaults.
- **Index** — An array of `{ref,sha256,origin}` in first-binding order. Origin identifies `coordinator` or `recorder` and the trial that established the binding. Distinct references may have identical hashes. An unverified use report alone cannot establish a binding.
- **Receipt** — `{format:"chthonios-trial-preparation/1",request,baseline,prefix,check,taskSha256,index,gaps}`. Store the resolved request. Baseline is null or the previous trial and execution digest plus any inherited gaps and explicit reselections. Check includes the proposed status and the governing terms from Task 3.
- **Execution** — `{format:"chthonios-trial-execution/1",receipt,result,start,finish,prefix,authority,use,outputs,index,gaps}`. Start and finish are the exact history entries. Authority includes the actual status and reasons. Outputs bind `{ref,sha256}`. Use holds the result of Task 1. Gaps and deviations identify the relevant field or reference and reason. All original claims survive.
- **On disk** — Store `receipt.json` or `execution.json` as the above document plus `digest` computed over deterministic UTF-8 JSON excluding the outer digest. Retain `task.json` and `inputs/<path>` privately in both, and `outputs/<path>` plus `review.jsonl` in a run. Only the preparation has `work/task.json` and `work/inputs/<path>`. Use independent copies. A run never needs a link back to a preparation or parent run. Hash verification assumes a trusted record, with no signature or authentication claim.

### Worked test case

Use `lines()` from `test/review/helpers.js` through position 26, then append a commission `PAIR` at 27 under `G1` on `I1` to `analyst-a`. Copy the task, requested output and deadline from `CA1`. Permit both `TA/graph` and `TB/graph`, with `maxTrials:2`. Use increasing instants within the grant. A1 consumes only A, B1 only B. Both use `graph.json`. The new graph bytes are synthetic and independent of expected results. Later add a fresh equivalent commission `AGAIN` and a B2 repeat. Keep observation IDs separate from trial IDs. Never edit the source fixture.

### Task 1 — Parse trial declarations and distinguish supplied from consumed

**Files** — Create `src/trial/protocol.js`, `src/trial/bindings.js`, `test/trial/protocol.test.js` and `test/trial/bindings.test.js`.

**Interfaces** — Export Zod schemas `requestSchema`, `resultSchema`, `settingsSchema` and `indexSchema`. Export `refKey(ref) -> string`, `mergeIndex(prior, additions) -> Index` and `assessUse(receipt, result) -> {inputs,claims,task,gaps}` from bindings. Inputs are the projected Phase 2.1 references or null. Each claim carries its original facts, effective reporter, whether offered and the digest check `match`, `mismatch` or `unknown`. Use the same digest check for the task.

- [ ] **1. Write failing tests** for the shared shapes. Test unknown, inapplicable and empty settings, a model alias without a revision, invalid kit names, traversal candidates kept out of filesystem operations, missing currency, zero cost, failures with no files, duplicate output names and contradictory refs.

```js
test('a changed file cannot credit its old producer', () => {
  const use = assessUse(receipt, mixedResult)
  assert.equal(use.inputs, null)
  assert.equal(use.claims[0].check, 'match')
  assert.equal(use.claims[1].check, 'mismatch')
  assert.deepEqual(assessUse(receipt, noDigest).inputs, [{trial:'TA', output:'graph'}])
  assert.throws(() => mergeIndex(indexXY, substitutedX), /conflict/i)
})
```

- [ ] **2. Run** `node --test test/trial/protocol.test.js test/trial/bindings.test.js`. Expect missing modules.
- [ ] **3. Implement the schemas** with strict nested objects and cross-field checks. Defaults must never convert null to empty. Use safe compound keys that distinguish source IDs, trial IDs and output names even with delimiters or reserved object names.
- [ ] **4. Implement index and use checks.** Preserve first origins. Identify unoffered, unused, unknown and mismatched inputs separately. Null list, null ref or conflicting digest yields a null projection for the entire start. Missing digest alone preserves a known link. Keep reported digests separate from retained ones.
- [ ] **5. Rerun** the focused tests. Expect all green.
- [ ] **6. Commit** `git add src/trial/{protocol,bindings}.js test/trial/{protocol,bindings}.test.js && git commit -m "feat(trial): describe requested and reported conditions and bind revisions"`.

### Task 2 — Read and retain verified local files

**Files** — Create `src/trial/storage.js` and `test/trial/storage.test.js`.

**Interfaces** — Export `readFile(file) -> Buffer`, `readUnder(root, relative, expectedHash?) -> Buffer`, `readJson(file) -> object`, `checkNames(paths)`, `jsonBytes(value) -> Buffer`, `seal(document) -> object`, `unseal(document, format) -> object` and `writeFresh(out, inputPaths, files)`. Files is a Map of logical paths to buffers. Seal returns a document with a digest. Unseal verifies and returns the document without that digest. Reuse `sha256` from `src/kit/version.js`.

- [ ] **1. Write failing tests** in isolated temporary directories for binary bytes, changes of one byte, malformed UTF-8 in JSON, nested symlinks, symlink roots, special files, escaping paths, NULs, absolute paths, case and Unicode collisions, file/directory collisions, overlapping roots and pre-existing destinations including an empty directory. Include a failed write and two competing writers.

```js
test('the only copy of a caller file cannot be replaced', () => {
  assert.throws(() => readUnder(root, 'linked/answer'))
  assert.throws(() => checkNames(['A/report', 'a/REPORT']))
  assert.throws(() => writeFresh(existing, [root], files))
  assert.deepEqual(readFile(original), before)
  assert.throws(() => unseal({...sealed, trial:'changed'}, format), /digest/i)
})
```

- [ ] **2. Run** `node --test test/trial/storage.test.js`. Expect missing module.
- [ ] **3. Implement reads and deterministic encoding.** Check supplied paths and every child component before use. Reject links, non-regular files and unsafe logical names. Use no-follow opens and descriptor checks. Account for macOS system aliases when resolving temporary directories. Sort JSON object keys by UTF-8 bytes and preserve array order. Use compact JSON plus a single LF. Never re-encode raw history or submitted file bytes.
- [ ] **4. Implement fresh writes.** Preflight destinations against canonical inputs and validate the entire file map before writing. Use private staging and publish a complete result without replacing an existing destination. Clean up only this invocation's staging on error. Use independent files even when digests match.
- [ ] **5. Rerun** `node --test test/trial/storage.test.js`. Expect all green and no temporary debris.
- [ ] **6. Commit** `git add src/trial/storage.js test/trial/storage.test.js && git commit -m "feat(trial): verify files and protect fresh trial destinations"`.

### Task 3 — Bind the history and recheck each start

**Files** — Create `src/trial/history.js`, `test/trial/history.test.js` and `test/trial/fixtures.js`.

**Interfaces** — Reuse `readReview`, `authority`, `work` from `src/review/`. Export async `historyOf(bytes) -> Snapshot` with `{bytes,history,mandates,trials,prefix}`. Prefix is `{pos,length,sha256}`. Export `verifyPrefix(snapshot,prefix)`, async `propose(snapshot,request) -> Check` and async `advance(snapshot,request,result,use) -> {snapshot,start,finish,authority}`. Check includes `status,reasons,goal,directive,commission,chain` with the exact governing entries, constraint flags and grant IDs.

- [ ] **1. Build the worked test data** in helpers `pairHistory() -> Buffer`, `exampleRequest() -> Request` and `exampleResult() -> Result`. Write tests for checks at 26 and 28, a reused ID, exhausted allowance, withdrawn ancestors, an existing open start followed by withdrawal, a stale proposal, an invalid known ref in a mixed list and a finish at expiry. Check the existing review reader can replay every resulting history.
- [ ] **2. Add byte boundary tests** with multibyte text, CRLF, no final LF, revised header and an appended observation. Cover position overflow and invalid timestamps.

```js
test('only complete original records are a valid prefix', async () => {
  const old = await historyOf(noFinalLF)
  const next = await historyOf(extended)
  verifyPrefix(next, old.prefix)
  assert.deepEqual(next.bytes.subarray(0, old.prefix.length), noFinalLF)
  assert.throws(() => verifyPrefix(rewritten, old.prefix))
  assert.throws(() => verifyPrefix(extraSpaceOnSameLine, old.prefix))
})
```

- [ ] **3. Run** `node --test test/trial/history.test.js`. Expect missing module.
- [ ] **4. Implement snapshots and prefix checks.** Strictly decode UTF-8 and validate the complete history, including work. Check byte length, digest, record boundary and last position. Append one LF only where needed, never rewrite a previous line. Reject unsafe position increments.
- [ ] **5. Implement proposed starts.** Use a temporary successor with the ordered requested refs and the caller's proposed time. Reuse the existing permission and attempt logic. Refuse any status except `within`. Return the task, requested output, governing guidance, limits and reasons without changing the input.
- [ ] **6. Implement actual capture.** Verify trial and commission identity. Use the actual actor, persona if supplied as text, times, reasons, projected inputs and named outputs. Validate even individually known refs suppressed by a null projection against the history before the start. Reuse an open start only if its fields exactly match the projected entry at its own position. Append the finish after the last entry. Otherwise append both. Preserve structurally valid outside or indeterminate attempts, including actor deviations. Never consume a place merely by proposing.
- [ ] **7. Rerun** `node --test test/trial/history.test.js test/review/*.test.js`. Expect all green.
- [ ] **8. Commit** `git add src/trial/history.js test/trial/{history.test,fixtures}.js && git commit -m "feat(trial): preserve review prefixes and check proposed and actual authority"`.

### Task 4 — Prepare a private receipt and a blind workspace

**Files** — Create `src/trial/prepare.js`, `test/trial/prepare.test.js`. Extend `test/trial/fixtures.js` with `setupTrial(t)` returning temporary paths, materials and declarations for the worked case.

**Interfaces** — Export async `prepare({review,request,files,out,baseline}) -> Receipt`. The first four are paths. Baseline is absent or an already verified Run from Task 5 with `{dir,execution,snapshot,digest}`. For tests provide a local object with this interface. Export async `verifyPreparation(dir,snapshot) -> {receipt,retained}` with retained a Map of private task and input paths to verified buffers. Consume Tasks 1–3.

- [ ] **1. Write failing tests** for a clean A1 workspace, empty selection, mismatched and missing files, invalid authority and the original header's revealing source description. Check that no trial ID, answer hint, baseline metadata or historical observation appears in generated text. Check byte stability under different roots.

```js
test('two private preparations can describe the same public task', async () => {
  const receipt = await prepare(a)
  assert.equal(receipt.check.status, 'within')
  assert.deepEqual(taskBytes(a), taskBytes(b))
  assert.deepEqual(workFiles(a), ['inputs/graph.json','task.json'])
  assert.doesNotMatch(taskBytes(a).toString(), /Volume Metrics|Billing|A1|OA1/)
  assert.deepEqual(readFile(a.review), original)
})
```

- [ ] **2. Test inheritance.** Reject divergent history, unreported task or input bytes without explicit replacements, newly supplied X conflicting with inherited X, and missing instructions after a changed task. Reuse only matching actual inputs. Test that known empty selection is inherited and that changing a single setting preserves other reported fields.
- [ ] **3. Run** `node --test test/trial/prepare.test.js`. Expect missing module.
- [ ] **4. Resolve the request.** Require initial intent without a baseline and repeat or variant with one. Verify the baseline's bound prefix in the supplied history. Inherit only verified retained actual uses and matching instructions. Merge explicit settings by field over the reported values, including explicit nulls. Carry all earlier index entries, recording gaps and explicit reselections. Require an explicit ordered replacement list if any used material cannot be inherited. Keep the task file independent of repeat intent.
- [ ] **5. Stage and verify.** Check authority and all inputs before publishing. Materialise the exact JSON fields `task,requested,instructions` and verified files only. Retain the separate private files and sealed receipt. Verification rechecks the sealed request, prefix, original proposed check, task calculation and each private binding using the original prefix. Export that verification as `verifyReceipt(receipt,dir,snapshot) -> Promise<Map>` so Task 5 can reuse it on the receipt embedded in a run. Never read `work/` to infer use. Editing or removing the working copy must leave verification of the preparation intact.
- [ ] **6. Rerun** `node --test test/trial/*.test.js`. Expect all green.
- [ ] **7. Commit** `git add src/trial/prepare.js test/trial/{prepare.test,fixtures}.js && git commit -m "feat(trial): prepare a verified task and selected inputs for an agent"`.

### Task 5 — Record outcomes and verify a moved run

**Files** — Create `src/trial/record.js`, `src/trial/run.js`, `test/trial/record.test.js` and `test/trial/run.test.js`. Extend `test/trial/fixtures.js` for the completed pair and repeat.

**Interfaces** — Async `record({review,preparation,result,files,out}) -> Execution` takes explicit paths. Async `openRun(dir) -> {dir,execution,snapshot,digest}` verifies a run. Use the shared shapes, Tasks 1–4, and the actual history's start and finish. Run loading must work with no original input directories.

- [ ] **1. Write failing tests** for fresh and pre-existing starts, amended receipt, changed returned bytes, missing output, failed execution, zero cost, an unoffered input, mismatched digest, unknown use, a later withdrawal, assessor-only suffix, and a second capture against the accepted successor. Compare the direct, downstream and parent findings with `reviewGoal`. Exercise the full A1 to B1 to B2 chain including removal of the first run directory.

```js
test('a mismatch survives capture without assigning exposure', async () => {
  const execution = await record(changed)
  assert.equal(execution.use.claims[0].check, 'mismatch')
  assert.equal(execution.start.inputs, null)
  const {snapshot} = await openRun(changed.out)
  assert.equal(snapshot.trials.get('A1').status, 'indeterminate')
  assert.ok(!reviewGoal(snapshot.history,'S1').downstream.some(o => o.trial === 'A1'))
})
```

- [ ] **2. Run** `node --test test/trial/record.test.js test/trial/run.test.js`. Expect missing modules.
- [ ] **3. Implement recording.** Verify the preparation against current history. Parse the result, assess uses, read only listed outputs and retain their raw bytes. Extend the index with recorder bindings, recheck the actual mandate, preserve unknowns, raw measurements and reasons. Publish the sealed execution, private task, prepared files, outputs and complete successor together. No writes into an earlier run.
- [ ] **4. Implement independent verification.** Validate both the execution and embedded receipt shapes. Use `verifyReceipt` on the embedded unsealed receipt after verifying the outer document. Verify retained files, original and finished prefixes, exact start and finish, index consistency, use projection and authority against the bound history. Recompute from the prefix ending at finish so later observations or withdrawals cannot rewrite the trial. Validate the entire current review, including appended records. Reuse validation logic without requiring a baseline directory.
- [ ] **5. Run** `node --test test/trial/*.test.js test/review/*.test.js`. Expect all green including the moved run, reintroduced X and a failed trial consuming an attempt.
- [ ] **6. Commit** `git add src/trial/{record,run}.js test/trial/{record.test,run.test,fixtures}.js && git commit -m "feat(trial): capture actual outcomes in portable verifiable runs"`.

### Task 6 — Compare conditions and evidence without scoring

**Files** — Create `src/trial/compare.js` and `test/trial/compare.test.js`.

**Interfaces** — Export async `compare(leftDir,rightDir) -> {corpus,cutoff,left,right,conditions}`. Load both with `openRun`. Use `observationTrial(entry,byId)` from `src/review/corpus.js` and `producers(trials,trialId)` from `src/review/work.js`. Each side has `trial,commission,intent,reason,authority,start,finish,outputs,measurements,gaps,deviations,direct,downstream`. Conditions and deviations are ordered rows `{field,left,right,status}` with status `equal`, `changed` or `unknown`. In deviations the two sides are requested and reported.

- [ ] **1. Write failing tests** using the two graphs, a same-byte different revision, changed task, changed analyst, a hidden model change, two missing hashes, unknown actual inputs and a physically relocated run. Test two incomparable histories, a differing index for an unused ref and later observations of both trials. Include a third trial consuming only one of two outputs sharing a name across producers and a multi-hop consumer.

```js
test('the same alias cannot establish equality of unknown builds', async () => {
  const report = await compare(a, b)
  const status = key => report.conditions.find(row => row.field === key).status
  assert.equal(status('modelRevision'), 'unknown')
  assert.equal(status('inputRefs'), 'changed')
  assert.equal(status('actor'), 'equal')
  assert.deepEqual(report.left.direct.map(o => o.value), [1])
  assert.deepEqual(report.right.direct.map(o => o.value), [0])
})
```

- [ ] **2. Run** `node --test test/trial/compare.test.js`. Expect missing module.
- [ ] **3. Validate common history.** Reject conflicting indexes, different corpora or divergence anywhere in the two supplied histories. Use the longer history for both sides' evidence. Preserve caller order, including when the left history is longer.
- [ ] **4. Compare conditions.** Include role and actor, goal, directive and guidance, prepared task and inputs, delivered task hash, ordered used references (`inputRefs`), their reported hashes, and each setting. Compare known values by canonical value. Either side unknown makes that comparison unknown. Compare content per input when some digests are missing. Explicit inapplicability is a known state. Show request versus actual differences even for an intended repeat. Keep outcomes, attempt IDs, wall times and resources outside the list of experimental conditions.
- [ ] **5. Select observations.** Direct evidence names the trial via `observationTrial`. Downstream evidence requires a different trial whose transitive producer references include this exact trial. Preserve IDs, goal, original observations and traced links in source order. Do not copy sibling trials' evidence or infer exposure from a commission.
- [ ] **6. Rerun** `node --test test/trial/*.test.js`. Expect all green with no invented score or verdict.
- [ ] **7. Commit** `git add src/trial/compare.js test/trial/compare.test.js && git commit -m "feat(trial): compare reported conditions and exact downstream use"`.

### Task 7 — Ship the offline workflow in the existing CLI

**Files** — Create `src/commands/trial.js`, `test/commands/trial.test.js` and `docs/trial.md`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`, `README.md`, `AGENTS.md` and `docs/review-goal.md`.

**Interfaces** — `run(argv) -> Promise<number>` following `src/commands/review-goal.js`. Use these exact commands. Require `--files` and `--out` once each for prepare and record. Only prepare accepts `--from`.

```sh
chth-ctx trial prepare REVIEW REQUEST --files DIR --out PREP [--from RUN]
chth-ctx trial record REVIEW PREP RESULT --files DIR --out RUN
chth-ctx trial compare RUN_A RUN_B
```

- [ ] **1. Write failing tests** for registration, help, bad arguments, repeated options, missing files, refused preparation, a valid failed trial, invalid capture, an A1/B1 comparison, new B2 commission and unchanged earlier reports. Invoke a real CLI in a temporary home with an invalid MCP profile. Use spaces and non-ASCII names. Test the installed archive outside the checkout using the offline pattern in `test/commands/review-goal.test.js`.

```js
test('a corpus and the packed CLI suffice', () => {
  assert.equal(prep.status, 0, prep.stderr)
  assert.equal(capture.status, 0, capture.stderr)
  assert.equal(comparePacked.stdout, compareSource.stdout)
  assert.equal(JSON.parse(comparePacked.stdout).right.trial, 'B1')
  assert.equal(rejected.status, 1)
  assert.equal(rejected.stdout, '')
})
```

- [ ] **2. Run** `node --test test/cli.test.js test/commands/trial.test.js test/pack.test.js`. Expect missing help, command and package entries.
- [ ] **3. Implement the dispatcher.** Use `node:util` argument parsing, explicit path arguments and `openRun` for the optional baseline. Reject option ambiguity and unknown settings. Help returns 0 before any reads, usage errors 2 and invalid data or I/O 1. No partial JSON or raw inputs in errors. Emit one newline-terminated JSON document on success. Prepare and record return a concise summary of identity, status, digest and gaps. Compare returns the Task 6 report.
- [ ] **4. Document a complete, runnable example** from a scratch directory with a small synthetic review, two requests, material hashes, result declarations, observation entries, the handoff boundary and commands. Explain all versioned shapes, missing values, bind and reuse rules, actor versus reporter, comparison status, exit codes and the limits of a single coordinator. Include a brief packaged README example and update the offline rule and command inventory. Cross-link the review guide.
- [ ] **5. Verify** `node --test test/commands/trial.test.js test/cli.test.js test/pack.test.js`, `npm test` on Node 20, `npm pack --offline --dry-run --json --ignore-scripts` and `git diff --check`. Run the documented example against a temporary offline installation. Expect all tests green, all runtime modules present, no fixtures or private files in the archive and matching results after moving both runs. Confirm no change in the original 28-entry case.
- [ ] **6. Commit** `git add src/commands/trial.js bin/cli.js test/commands/trial.test.js test/cli.test.js test/pack.test.js docs/trial.md docs/review-goal.md README.md AGENTS.md && git commit -m "feat(cli): prepare, record and compare portable agent trials"`. Review the whole branch against the approved design before integration. Leave deployment, publication and actual agent trials separate.
