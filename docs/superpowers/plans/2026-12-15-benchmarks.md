# Phase 2.4 — Repeated Benchmarks Implementation Plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Let a secretariat agent register repeated trials, compare alternatives on development and held-out cases, and check whether a passing answer helped the next agent.

**Architecture** — Seal a deterministic schedule and pin it in the portable history with a finding. Prepare each slot through the trial engine, then reuse trial capture and scorecard assessment. Reconstruct the comparison from the entire schedule and verified local records each time someone reviews it.

**Tech stack** — Node 20, ECMAScript modules, Node built-ins, Zod 4 and `node:test`.

**Spec** — [Approved Phase 2.4 design](../specs/2026-12-15-benchmarks-design.md). Read the [history](../../review-goal.md), [trial](../../trial.md) and [scorecard](../../scorecard.md) contracts alongside it.

## Global constraints

- Work only in `chthonios-context-agents`. Use Node 20 on macOS and Linux. No new dependencies, live writes, release, service or profile access, model execution, scheduler or graph changes.
- Work offline from any directory with one explicit accepted history. A corpus may live anywhere. Never require `chthonios-context-bench`, fetch references, run supplied content, read answer keys or score Statement evidence.
- The panel sets the goal. Agents register, assess and challenge. Preserve existing review, trial and scorecard formats, fixtures and command behaviour. Registration grants no authority and reserves no attempt.
- Use strict versioned JSON, UTC instants, exact byte prefixes, full lowercase SHA-256 and `jsonBytes` for canonical documents. Use safe local paths, regular files and disjoint fresh outputs. Keep private records outside `work/`.
- Every scheduled comparison counts. Separate development from held-out results, execution from quality, local assessment from subsequent use. No pooled score, ranking, confidence claim or automatic promotion.
- Use an isolated implementation worktree. Run each command with Node 20 on PATH. Stage only the paths named in each task.

## Review focus

1. Omitting the earliest assessment while attaching a better one must leave the original finding ID and an unresolved pair. Test in Task 6.
2. A later consumer may read both an assigned answer and the reserved input through a different path. Stop at the answer on that path alone. Test in Task 2.
3. A valid receipt made before a required finish can accompany a later, correctly ordered start. Check the receipt cutoff independently. Test in Task 6.
4. The accepted history may add a newline to a non-ASCII final record with a sparse position. Rebuild registration from the exact original length. Test in Task 3.
5. A failed, unassessed execution can contradict a binding known only to another run. Check the full evidence index before making pairs. Test in Task 5.

---

## File map

| Task | Modules under `src/benchmark/` | Responsibility |
|---|---|---|
| 1 | `protocol.js`, `schedule.js` | Validate declarations and resolve every initial request |
| 2 | `sequence.js`, `exposure.js` | Recover actual order and identify reserved material in use |
| 3 | `study.js` | Verify authority, seal the study and replay registration |
| 4 | `prepare.js` | Prepare the next allowed attempt |
| 5 | `evidence.js` | Verify indexed records once through shared scorecard replay |
| 6 | `controls.js`, `slots.js` | Compare actual use and identify the primary assessment |
| 7 | `report.js`, `review.js` | Count pairs and executions, follow outcomes and assemble JSON |
| 8 | `src/commands/benchmark.js` and `bin/cli.js` | Expose and document the installed workflow |

## Shared test and data contracts

Use `Snapshot` from `historyOf(bytes)`, `Run` from `openRun(dir)` and `Application` from scorecard `replay`. Use maps keyed by exact IDs or `refKey(ref)`. Never join user IDs with a delimiter. Order public arrays by the schedule, declaration or history position as applicable.

Create a temporary synthetic `impact` review for study `B24`. Adapt `impactDefinition(changes, true)` from `test/scorecard/fixtures.js` to goal `I1`. Give the analyst three fresh commissions of four attempts each, one per case. Use separate coordinator, analyst, assessor, checker and downstream architect agents. Use exact settings including a model revision. Switch only `kit` from `["research-0123456789ab"]` to `["research-abcdef012345"]`. The configuration IDs are `base` and `new`.

Use the case ID as its family ID. Development has `billing` (Billing reads the field, Volume Metrics ignores it). Held out has `indirect` and `uncertain`. Each supplies a distinct graph and may share common context. Only the checker sees expected answers. Use `dec-15` as the schedule seed and two repetitions. Test snippets show required assertions. Set up the named inputs in each test using this fixture and the specified variations.

### Task 1 — Freeze requests and schedule

**Files** — Create `src/benchmark/protocol.js`, `src/benchmark/schedule.js`, `test/benchmark/fixtures.js` and `test/benchmark/schedule.test.js`. Modify `src/trial/protocol.js`.

**Interfaces** — Export `designSchema.parse(value) → Design` and `schedule(design, history) → {conditions, slots}`. A condition records `{caseId, configuration, inputs, instructions, settings, differences}` before runtime seeds. A slot records `{number, caseId, family, partition, repetition, configuration, request}`. The request is a resolved initial trial request without `at`. Export `fixture() → {bytes, design, definition, files}` with case file bytes keyed by case and logical path.

- [ ] **1. Pin the order, trial ID and effective changes.**

```js
test('two balanced repetitions, development first', () => {
  const { slots } = schedule(design, history)
  assert.deepEqual(slots.map(s => [s.caseId, s.configuration].join('/')), [
    'billing/base', 'billing/new', 'billing/new', 'billing/base',
    'indirect/new', 'indirect/base', 'uncertain/base', 'uncertain/new',
    'uncertain/new', 'uncertain/base', 'indirect/base', 'indirect/new'
  ])
  assert.equal(slots[0].request.trial, 'benchmark-5ef4394a621154dc1a4a807181f4654ccd16d759df2c8a7dccfd6d4ddd11944a')
  assert.deepEqual(slots.map(s => s.number), Array.from({length: 12}, (_, i) => i + 1))
})
test('reject ambiguous or ineffective designs', () => {
  for (const bad of [oneRepeat, splitFamily, noHoldout, sharedAlias, copiedBytes,
    duplicateCommission, conflictingRef, replacementLeak, noOpOnOneCase,
    unknownChange, missingPath, competingSeeds, wrongSeedCount, collidingNames]) {
    assert.throws(() => schedule(designSchema.parse(bad), history))
  }
})
```

- [ ] **2. Run** `node --test test/benchmark/schedule.test.js`. Expect missing schedule exports.
- [ ] **3. Define `Design` in `protocol.js`.** Use `chthonios-benchmark-design/1` with `id, corpus, goal, author, at, hypothesis, beneficiary, circumstances, counterexample, assessor, cases, baseline, candidates, repetitions, scheduleSeed` and optional `runtimeSeeds`. Require nonblank well-formed text, unique IDs, a positive safe integer repetition count of at least two, one or more candidates, distinct commissions and at least one family in each partition. Reject split families. The schedule seed is text.
- [ ] **4. Reuse trial validators.** Extract and export `inputSchema` and `seedSchema` for the existing input object and known seed values from `src/trial/protocol.js`. A case has `id, family, partition, reason, commission, inputs`. Add `scope` (`case` or `shared`) to each binding. Require case material. Baseline has `id, instructions, settings`. Candidates have `id` and optional `instructions, settings, replacements`. Each replacement has `caseId, path, ref, sha256` and inherits scope. Forbid duplicate targets. Require one runtime seed per repetition if provided, with no candidate seed override.
- [ ] **5. Resolve conditions in `schedule.js`.** Replace whole named settings and selected bindings, preserving input order. Validate each result with trial rules and `checkNames`. Enforce one hash per reference. Check both references and hashes across all variants. Each must be either shared everywhere or specific to one family. Reject null declared controls and changes from unknown values. Count effective instructions, settings and changed bytes per path. Renaming identical bytes alone cannot create a variant. Test a successful graph change, a combined change, exact empty settings and runtime seed parity.
- [ ] **6. Expand `schedule`.** Define `H(array) = sha256(jsonBytes(array))` including the LF. For each partition (`development` then `held-out`), sort cases by `H([scheduleSeed,"case",id])` with UTF-8 ID tie-break. Rotate left by `repetition - 1` each round. Rotate baseline then declared candidates left by the unsigned first 32 bits, big endian, of `H([scheduleSeed,"start",id])` plus `repetition - 1` modulo configuration count. Use one-based repetitions and numbers. Set the trial ID to `"benchmark-" + H([design.corpus,design.id,number])`. Reject collisions with existing identities, the registration and other slots. Check counts before allocating. Use the commission recipient, hypothesis as private reason and explicit inputs stripped of scope. Apply the repetition's runtime seed last.
- [ ] **7. Run** `node --test test/benchmark/schedule.test.js test/trial/protocol.test.js`. Expect all passing.
- [ ] **8. Commit** `git add -- src/benchmark/{protocol,schedule}.js src/trial/protocol.js test/benchmark/{fixtures.js,schedule.test.js} && git commit -m "Freeze benchmark conditions and deterministic paired slots"`.

### Task 2 — Detect displaced work and exposed families

**Files** — Create `src/benchmark/sequence.js`, `src/benchmark/exposure.js` and `test/benchmark/history.test.js`.

**Interfaces** — Given a `Snapshot` and Task 1 slots, `sequence(snapshot, slots) → {next, open, extra, byNumber}` returns the next number or null, start IDs and a map to `{start, finish, premature, displaced, blocked, reasons}`. Given `plan = {design, conditions, slots}`, `exposure(snapshot, plan, order, runs = new Map()) → {events, unknown, compromised}` returns unplanned uses, unknown origins and a set of affected slot numbers. Key verified runs by trial ID.

- [ ] **1. Pin the history boundaries.**

```js
test('finish 3 before starting 2, then resume at 4', () => {
  const order = sequence(afterThree, slots)
  assert.equal(order.next, 2)
  assert.equal(order.byNumber.get(3).premature, true)
  assert.equal(order.byNumber.get(2).displaced, true)
  assert.equal(sequence(afterTwo, slots).next, 4)
})
test('stop only on the assigned answer path', () => {
  assert.deepEqual(exposure(answerAlone, plan, orderA).events, [])
  const result = exposure(answerAndGraph, plan, orderB)
  assert.deepEqual([...result.compromised], [6, 11, 12])
  assert.equal(result.events[0].family, 'indirect')
})
```

- [ ] **2. Run** `node --test test/benchmark/history.test.js`. Expect missing history modules.
- [ ] **3. Implement `sequence` in `sequence.js`.** Walk entries in position order. Match starts by reserved ID alone. Track all starts on dedicated commissions, outstanding assigned attempts and the first missing start. For each premature start mark every earlier unfinished slot displaced. Record overlaps, wrong commission, reserved IDs used by other entry kinds and extra starts. Test tied times, multiple displaced slots, a failed finish, an unrelated open trial, a rehearsal and an early held-out start.
- [ ] **4. Implement `exposure` in `exposure.js`.** Index held-out case material by reference and digest across conditions. Trace actual input paths through earlier outputs, including source references, with visited sets. Supplement with verified reported claims when available. Preserve uncertainty for missing attribution. Permission alone is unused. Stop at assigned answers. Exempt only the in-turn assigned performer's own planned material on its commission, including a failure. Record each unexpected use with position, trial, family and evidence. Compromise strictly later starts in that family.
- [ ] **5. Test temporal scope.** Use a separate consumer after slot 5 with an answer plus an indirect path to the reserved graph. Also cover pre-registration use, unknown inputs, repeated references, a new name with identical reported bytes, a legitimate failed attempt, a same-commission rehearsal and a post-study use. Verify other families and earlier attempts remain unaffected. Test early access to a different held-out family even when the attempt runs in its own turn.
- [ ] **6. Run** `node --test test/benchmark/history.test.js`. Expect all passing.
- [ ] **7. Commit** `git add -- src/benchmark/{sequence,exposure}.js test/benchmark/history.test.js && git commit -m "Trace benchmark order and reserved case exposure"`.

### Task 3 — Register and reconstruct the comparison

**Files** — Create `src/benchmark/study.js` and `test/benchmark/study.test.js`. Modify `src/scorecard/history.js` and `test/benchmark/fixtures.js`.

**Interfaces** — `define({review, card, design, out}) → Promise<Study>` takes file paths and directories. `openStudy(snapshot, dir) → Promise<Study>` verifies the same sealed `{format, design, card, conditions, slots, prefix, digest}`. Use Tasks 1–2 and `verifyCard(card, snapshot)`. Add `registered(t, changes = {})` to fixtures, returning paths, sealed study and successor snapshot in a temporary tree cleaned by `t.after`.

- [ ] **1. Test historical reconstruction.**

```js
test('a sparse UTF-8 review without a final LF can grow', async () => {
  const study = await define(paths)
  assert.equal(study.prefix.length, original.length)
  assert.equal(study.slots.length, 12)
  const finding = extended.history.byId.get('B24')
  assert.equal(finding.method, 'benchmark/1/' + study.digest)
  assert.equal(finding.target, 'I1')
  assert.deepEqual(await openStudy(extended, paths.out), study)
})
test('reject a registration with insufficient or expired authority', async () => {
  for (const invalid of [threeAttemptsLeft, withdrawn, expiredAtRegistration,
    unpermittedVariant, wrongGoal, priorUse, panelAuthor, performerAssessor, earlyInstant]) {
    await assert.rejects(define(invalid))
  }
})
```

- [ ] **2. Run** `node --test test/benchmark/study.test.js`. Expect missing `define`.
- [ ] **3. Build the study in `study.js`.** Require the same corpus and effective goal revision as the verified card. Require declared agents for author and assessor, with the assessor distinct from every performer. Use `timeKey` against the history and definition. Reject prior recorded consumption of reserved material. Bind the declaration, card including terms, conditions, slots and original prefix with `seal` under `chthonios-benchmark/1`.
- [ ] **4. Derive the successor in `study.js`.** Append one canonical finding at the next safe position, inserting LF only if needed. Use the study ID, author, instant and goal, hypothesis as interpretation, beneficiary and circumstances as reason, counterexample and limits as uncertainty, proposed paired test as proposal, empty supports and refutes. Set method to `benchmark/1/` plus the sealed digest. Parse with `historyOf` to enforce freshness.
- [ ] **5. Validate before publication.** On the successor call `mandates.checkCommission(id, finding.pos)` for each case. Require `within`, the exact goal and permission for all resolved references. Subtract every previous recipient start per commission from `maxTrials` including failures. Require capacity for all configurations and repetitions. Test that a later withdrawal leaves the original registration verifiable.
- [ ] **6. Publish and reopen.** Extend `publish` to protect a containing `benchmark.json` record. Write `benchmark.json` and `review.jsonl` together. In `openStudy` use `bound`, rebuild the study and require canonical equality plus the exact successor prefix in both attached and accepted histories. Reject a resealed reordered schedule, a different card, a changed history byte, a substituted finding and an overlapping destination.
- [ ] **7. Run** `node --test test/benchmark/study.test.js test/scorecard/*.test.js`. Expect all passing.
- [ ] **8. Commit** `git add -- src/benchmark/study.js src/scorecard/history.js test/benchmark/{fixtures.js,study.test.js} && git commit -m "Seal benchmarks and bind registration to the accepted review"`.

### Task 4 — Prepare one isolated attempt

**Files** — Create `src/benchmark/prepare.js` and `test/benchmark/prepare.test.js`. Modify `src/trial/prepare.js` and `test/benchmark/fixtures.js`.

**Interfaces** — `prepare({review, study, number, at, files, out}) → Promise<Receipt>` uses `openStudy` and `sequence`. In `src/trial/prepare.js` export `prepareRequest({snapshot, declared, files, out, baseline, protectedPaths}) → Promise<Receipt>`. Both callers supply a parsed request and protect original input paths.

- [ ] **1. Test the coordinator boundary.**

```js
test('repreparing before capture consumes nothing', async () => {
  const first = await prepare(options)
  assert.deepEqual(await prepare({...options, out: secondDir}), first)
  assert.equal(first.request.intent, 'initial')
  assert.deepEqual(first.request, {...study.slots[0].request, at: options.at})
  assert.deepEqual(Object.keys(task).sort(), ['instructions', 'requested', 'task'])
  assert.deepEqual(workFiles, ['inputs/graph.json', 'task.json'])
})
test('only the next permissible start is offered', async () => {
  for (const bad of [skip, earlyTime, openExtra, alreadyStarted, heldOutTooSoon,
    withdrawn, exhausted, finishedStudy, wrongBytes, nestedDestination]) {
    await assert.rejects(prepare(bad))
  }
})
```

- [ ] **2. Run** `node --test test/benchmark/prepare.test.js`. Expect missing benchmark preparation.
- [ ] **3. Extract `prepareRequest`.** Keep the public trial wrapper, baseline resolution, `propose`, retained materials, private receipt and publication checks unchanged. Benchmark preparation supplies the frozen initial request plus `at` without a temporary request file.
- [ ] **4. Gate preparation in `src/benchmark/prepare.js`.** Reverify the study against the latest history. Require the lowest unstarted number, no outstanding study work and completed development before held-out work. Protect the review, study, case root and containing record. Recheck proposed time and individual authority through the shared engine. Preparation cannot replace an unassessed or failed attempt.
- [ ] **5. Exercise ordinary `record`.** Add fixture support for advancing one attempt through `trial record`. Verify that a captured failure unlocks the next slot, a withdrawal after preparation appears at capture, and after completing 1, 3 and 2 the next request is precisely 4 with no inherited drift. Inspect the entire performer tree for private data.
- [ ] **6. Run** `node --test test/benchmark/prepare.test.js test/trial/*.test.js`. Expect all passing.
- [ ] **7. Commit** `git add -- src/{benchmark,trial}/prepare.js test/benchmark/{fixtures.js,prepare.test.js} && git commit -m "Prepare the next registered attempt through the trial engine"`.

### Task 5 — Verify the evidence index as one batch

**Files** — Create `src/benchmark/evidence.js` and `test/benchmark/evidence.test.js`. Modify `src/scorecard/replay.js`, `test/scorecard/replay.test.js` and `test/benchmark/fixtures.js`.

**Interfaces** — Export `replayBatch(accepted, assessmentDirs, runDirs, allowedTrials) → Promise<{runs, applications, hashes}>` from scorecard replay. A null allowance requires exactly the runs referenced by assessments. A set allows additional runs for those trials only. `evidence(accepted, study, file)` returns the same verified batch, with `runs` keyed by trial ID, `applications` in finding order and `hashes` keyed by `refKey`.

- [ ] **1. Test incomplete evidence separately from invalid evidence.**

```js
test('a failed unassessed run is still verified', async () => {
  const batch = await evidence(accepted, study, failedOnly)
  assert.equal(batch.runs.size, 1)
  assert.deepEqual(batch.applications, [])
  await assert.rejects(evidence(accepted, study, conflictAcrossRuns), /SHA-256/)
  await assert.rejects(replay(accepted, [], [failedDir]), /Unexpected supplied run/)
})
test('empty is valid, a broken reference is an error', async () => {
  assert.equal((await evidence(accepted, study, empty)).runs.size, 0)
  for (const file of [absentDir, traversal, absolute, symlink, duplicate, foreign,
    conflictingExecutions, missingLinkedRun, corruptOutput, changedFinding]) {
    await assert.rejects(evidence(accepted, study, file))
  }
})
```

- [ ] **2. Run** `node --test test/benchmark/evidence.test.js test/scorecard/replay.test.js`. Expect missing batch API.
- [ ] **3. Extract `replayBatch`.** Preserve the existing `replay(accepted, assessmentDirs, runDirs)` signature, rejection of extra runs and application array result. Open each supplied run once. Keep digest and trial uniqueness, prefix verification, bound issue reconstruction and exact finding checks. Validate all `checkedInputs` against the union of execution indexes, including orphaned failures. Test a conflict visible only through that union.
- [ ] **4. Implement `evidence`.** Parse a strict `chthonios-benchmark-evidence/1` object with `runs` and `assessments` arrays of relative directory names. Use `checkNames` and `checkDirectory` under the index parent. Reject path collisions, missing directories, duplicate finding IDs and records outside the study. Permit later assessments and alternate cards for assigned trials. Check supplied run-backed assessments against their exact run digest. Leave omissions for Task 6.
- [ ] **5. Run** `node --test test/benchmark/evidence.test.js test/scorecard/*.test.js`. Expect all passing including original replay cases.
- [ ] **6. Commit** `git add -- src/benchmark/evidence.js src/scorecard/replay.js test/scorecard/replay.test.js test/benchmark/{fixtures.js,evidence.test.js} && git commit -m "Verify indexed benchmark records in a single replay batch"`.

### Task 6 — Establish which attempts can support a comparison

**Files** — Create `src/benchmark/controls.js`, `src/benchmark/slots.js` and `test/benchmark/slots.test.js`. Modify `src/trial/compare.js` and `test/benchmark/fixtures.js`.

**Interfaces** — Export `controls(slot, commission, run, hashes) → {expected, prepared, reported, differences, gaps, reasons}` and `compareSettings(left, right) → {differences, gaps, reasons}` for two slot reports. `inventory(accepted, study, batch) → {slots, extra, exposure, challenges}` combines Tasks 2 and 5. Each slot report includes its scheduled fields, start, finish, `state` (`unstarted`, `unfinished`, `failed` or `completed`), authority, availability, controls, measurements, primary, other findings, challenges, eligibility and reasons. Preserve trial, commission, card, execution, output and finding identities. Absent records use null.

- [ ] **1. Test selection and conformance.**

```js
test('a later assessment cannot replace the omitted primary', () => {
  const [slot] = inventory(accepted, study, laterOnly).slots
  assert.equal(slot.primary.id, 'first')
  assert.equal(slot.primary.verified, false)
  assert.equal(slot.otherFindings[0].id, 'second')
  assert.equal(slot.eligible, false)
})
test('correct start order cannot cure a premature preparation', () => {
  const slot = inventory(inOrder, study, staleReceipt).slots[1]
  assert.ok(slot.reasons.includes('preparation-before-required-finish'))
  assert.equal(slot.eligible, false)
})
test('unknown optional conditions remain visible', () => {
  assert.deepEqual(compareSettings(left, absentPersona).gaps, ['persona'])
  assert.deepEqual(compareSettings(left, absentPersona).reasons, [])
  assert.ok(compareSettings(inapplicablePersona, namedPersona).reasons.length)
})
```

- [ ] **2. Run** `node --test test/benchmark/slots.test.js`. Expect missing `inventory`.
- [ ] **3. Implement `controls`.** Export and reuse `prepared(execution)`, `reported(execution, hashes)` and `compareUse(left, right)` from `src/trial/compare.js`. For a missing run show expected values and an availability gap. Compare the receipt request excluding proposed time to the frozen request. Derive task SHA-256 from commission task, requested output and instructions. Check actual actor, task, ordered references, reported bytes and all declared settings against preparation. Preserve reported start time drift. Test a wrong planned request followed exactly, unused, unknown or reordered inputs, task drift, a changed model build and an unchanged alias with an unknown required build.
- [ ] **4. Implement `compareSettings`.** For omitted controls compare reported values by trial rules. Unknown on either side produces a gap. A known unplanned difference blocks that pair. Preserve empty lists, inapplicability and all planned changes. Test matching empty lists, missing versus null, explicit inapplicability and differing tools.
- [ ] **5. Implement `inventory`.** Use `sequence` and `exposure` with verified runs. Verify the receipt prefix includes registration and all required finishes and precedes its own start. Check overlapping extra work. Show current mandate separately from actual start authority, withdrawals and consumed capacity. Preserve unstarted, unfinished, failed and successful states independently of missing files or findings. Require verified, successful, conforming work within authority and uncompromised order and material. Test commissioning errors, an expired grant, a direct trial bypass and a failed attempt with a passing assessment.
- [ ] **6. Identify the primary by position.** Index accepted findings targeting each start with `methodDigests`. Take the first matching full card digest regardless of attachments. Match verified applications by finding ID and digest. Preserve criteria, overlaps, issue and evidence cutoffs, summary, prediction and later findings. Reject eligibility for an omitted primary, different assessor, retrospective evidence, absent or different execution, contested or unknown summary. Test malformed method suffixes, an earlier alternate revision and a later favourable reassessment after each of a wrong assessor, retrospective assessment and run-free primary.
- [ ] **7. Apply `challenges(history, mandates, trials)`.** Keep direct open or upheld challenges disqualifying. Test multiple challenges, an ineffective resolution and independent dismissal restoring eligibility. Report challenges to registration, goals, grants and observations separately without rewriting prior decisions.
- [ ] **8. Run** `node --test test/benchmark/slots.test.js test/trial/compare.test.js test/review/challenges.test.js`. Expect all passing.
- [ ] **9. Commit** `git add -- src/benchmark/{controls,slots}.js src/trial/compare.js test/benchmark/{fixtures.js,slots.test.js} && git commit -m "Check benchmark controls and retain the first assessment"`.

### Task 7 — Report all pairs and follow the downstream goal

**Files** — Create `src/benchmark/report.js`, `src/benchmark/review.js`, `test/benchmark/review.test.js` and `test/benchmark/example.js`.

**Interfaces** — `review({review, study, evidence}) → Promise<Report>` accepts three paths. `report(accepted, study, batch, inventory) → Report` returns `chthonios-benchmark-report/1` with registration, terms, cutoff, slots, extra, exposure, challenges, pairs, partitions, executions and consumers. `example(root, invoke) → Promise<{initial, afterOne, afterFailure, complete, downstream}>` drives synthetic attempts using an async `invoke(args)` function returning parsed command JSON. Use an in-process adapter in this task and installed commands in Task 8.

- [ ] **1. Pin the five counts and downstream contradiction.**

```js
test('development success does not erase a held-out loss', async () => {
  const result = await review(paths)
  assert.equal(result.slots.length, 12)
  assert.equal(result.pairs.length, 6)
  const [dev, held] = result.partitions
  assert.deepEqual(dev.counts, {bothMet: 0, baselineOnly: 0, candidateOnly: 2, bothMissed: 0, unresolved: 0})
  assert.deepEqual(held.counts, {bothMet: 1, baselineOnly: 1, candidateOnly: 1, bothMissed: 0, unresolved: 1})
  assert.deepEqual([held.families.length, held.planned, held.resolved], [2, 4, 3])
  assert.equal(result.executions.find(e => e.configuration === 'new').failures, 1)
  assert.equal(result.consumers[0].uses[0].verdict, 'contradicts')
})
test('a second candidate shares six baseline runs', () => {
  assert.equal(multiple.slots.length, 18)
  assert.equal(multiple.pairs.length, 12)
  assert.equal(multiple.executions.find(e => e.configuration === 'base').planned, 6)
})
```

- [ ] **2. Run** `node --test test/benchmark/review.test.js`. Expect missing `review`.
- [ ] **3. Implement `example`.** Define the card and study, then prepare, record and assess in order. Carry each successor forward. Append independent checker observations for `false-positives` and `missed-readers`, both in consumers, each requiring zero with positive exposure. Include an empty answer that misses a reader. For billing both repetitions favour the candidate. For indirect use candidate-only then both met. For uncertain use baseline-only then a failed candidate at slot 9 with no answer. Capture reports before work, after slot 1, after the failure and after completion. Add a later architect trial consuming one passing answer and an independent observation of one missed reader against a predicted zero.
- [ ] **4. Build pairs in `report.js`.** Join by case and repetition for each candidate. Record planned differences, slot numbers, statuses, gaps and reasons. Only eligible pairs with compatible settings enter the four met/missed combinations. Everything else is unresolved. Test both missed, a missing or repeated baseline, one invalid candidate alongside a valid one and no work at all.
- [ ] **5. Aggregate by partition and candidate.** Include every planned family and case, represented counts, planned and resolved pairs and the same five counts at each level. Show per-case variation and required criterion distributions across repetitions with missing coverage. Separate diagnostic observations. Assert counts sum to planned pairs for every group, including eleven unstarted slots after one attempt.
- [ ] **6. Count executions once per configuration.** Include failures, missing work, availability, controls and raw measurements. Group measured costs and durations by measure, unit and source with distinct run coverage. Test zero cost, absent cost, AUD versus USD and separate timing sources. Never duplicate baseline resources.
- [ ] **7. Follow verified primaries.** Call `follow(accepted, application)` even when a pair is unresolved. Preserve prediction, prior timing, unknown attribution, evidence rows and support, contradiction, outside and unresolved outcomes. Group observed downstream work by consumer trial with finding links and a shared flag. Test two linked answers, no prediction, no observed use and a later contradiction leaving the local result unchanged. Make no production inference.
- [ ] **8. Compose `review` in `review.js`.** Read the accepted snapshot once and call `openStudy`, `evidence`, `inventory` and `report` in order. Omit local directory paths and replay timings. Retain logical input paths and trial duration measurements. Test identical JSON after relocation and index permutation, including assessments issued before later history extensions.
- [ ] **9. Run** `node --test test/benchmark/*.test.js`. Expect all passing.
- [ ] **10. Commit** `git add -- src/benchmark/{report,review}.js test/benchmark/{example.js,review.test.js} && git commit -m "Count every planned benchmark pair and trace downstream outcomes"`.

### Task 8 — Ship the local CLI in the package and verify portability

**Files** — Create `src/commands/benchmark.js`, `test/commands/benchmark.test.js`, `scripts/benchmark-example.js` and `docs/benchmark.md`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`, `README.md`, `AGENTS.md`, `docs/review-goal.md`, `docs/trial.md` and `docs/scorecard.md`.

**Interfaces** — `run(argv) → Promise<0 | 1 | 2>` dispatches Tasks 3, 4 and 7. Use `node:util` `parseArgs` and the existing scorecard CLI conventions. The example script takes an installed CLI path, creates a temporary corpus outside the checkout and cleans it up.

- [ ] **1. Test the installed commands and diagnostics.**

```js
test('portable package runs the entire example', async () => {
  assert.equal(initial.slots.filter(s => !s.start).length, 12)
  assert.equal(afterFailure.slots[8].state, 'failed')
  assert.equal(complete.partitions[1].counts.unresolved, 1)
  assert.equal(downstream.consumers[0].uses[0].verdict, 'contradicts')
  assert.equal(relocated.stdout, original.stdout)
})
test('invalid evidence and usage are distinct', () => {
  assert.equal(help.status, 0)
  assert.equal(partial.status, 0)
  assert.equal(badFlag.status, 2)
  assert.equal(changedByte.status, 1)
  assert.equal(changedByte.stdout, '')
  assert.doesNotMatch(changedByte.stderr, /PRIVATE|Error:|node_modules/)
  assert.ok(changedByte.stderr.length < 800)
})
```

- [ ] **2. Run** `node --test test/commands/benchmark.test.js test/cli.test.js test/pack.test.js`. Expect missing command and package entries.
- [ ] **3. Register `benchmark` in `bin/cli.js` and implement `run`.** Require the exact forms below. Validate positive safe slot numbers and reject duplicate, missing or misplaced options. Emit one JSON line for successful operations, including partial reports. Return `{id, digest, slots: count}` from define, `{number, trial}` from prepare and the complete report from review. Use bounded diagnostics that omit paths and supplied text. Help needs no files.

```text
chth-ctx benchmark define REVIEW CARD DESIGN --out STUDY
chth-ctx benchmark prepare REVIEW STUDY NUMBER --at UTC --files ROOT --out PREPARATION
chth-ctx benchmark review REVIEW STUDY EVIDENCE
```

- [ ] **4. Exercise `npm pack` offline.** Install the tarball into a temporary prefix with scripts disabled. Invoke the actual binary from an unrelated directory with a broken private profile. Run Task 7's example, verify exact counts and order, relocate the whole experiment, reverse index arrays, compare stdout byte for byte and tamper separately with bound history and retained output. Check every new runtime module ships and no docs, scripts, tests or private artifacts ship.
- [ ] **5. Measure report cost.** Have `scripts/benchmark-example.js` run the same installed example and a larger empty-index study using 200 repetitions and 400 permitted attempts per case with matching grants. Verify 1,200 slots and 600 unresolved pairs. Allow enough child-process output for the complete report. Print Node version, platform, elapsed review time and JSON byte size separately for the 12 recorded runs and the 1,200 planned slots. Use no timing threshold. Document that replay of thousands of full records remains unmeasured.
- [ ] **6. Write `docs/benchmark.md`.** Include runnable example commands below, a complete declaration and index, the coordinator sequence, output interpretation, challenge handling and measured limits. Explain the seed algorithm, evidence custody, blind task inspection, fresh sessions, unobservable prior exposure and replacing revealed families after tuning. Cross-link existing guides and AGENTS.md. Use the repository URL for the packaged README.
- [ ] **7. Run the example from the repository root with Node 20.** Expect the two specified partitions, a later contradiction and the separate scale measurement.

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

- [ ] **8. Run** `node --test test/commands/benchmark.test.js test/cli.test.js test/pack.test.js`, `npm test` and `git diff --check`. Expect all passing and no whitespace errors. Record platform coverage and any unavailable checks.
- [ ] **9. Commit** `git add -- src/commands/benchmark.js bin/cli.js test/commands/benchmark.test.js test/{cli,pack}.test.js scripts/benchmark-example.js docs/{benchmark,review-goal,trial,scorecard}.md README.md AGENTS.md && git commit -m "Expose and document offline benchmark coordination"`.

## Whole-branch acceptance

Review the complete diff against the approved design. Reproduce the installed example on Node 20, check every denominator, and report measured limits and any gaps. Leave evaluator assessment to Phase 2.5 and selection and promotion to Phase 2.6. No release or service changes belong to this plan.
