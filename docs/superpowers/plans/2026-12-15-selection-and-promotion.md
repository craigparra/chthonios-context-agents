# Phase 2.6 — Selection and Promotion Implementation Plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Let authorised agents use a prospective comparison and observed benefit to choose, challenge and reverse a preference for a specific goal and circumstance.

**Architecture** — Add an offline selection command over one accepted review. Rebuild existing studies, audits and executions, then apply a panel policy to two separate samples. Reconstruct every selection event from its own prefix and exact evidence before computing the current preference.

**Tech stack** — Node 20, ECMAScript modules, Zod 4, Node built-ins and `node:test`.

**Spec** — [Approved Phase 2.6 design](../specs/2026-12-15-selection-and-promotion-design.md). Read it with [review histories](../../review-goal.md), [trials](../../trial.md), [scorecards](../../scorecard.md), [benchmarks](../../benchmark.md) and [evaluation](../../evaluation.md).

## Global constraints

- Work in an isolated implementation worktree of `chthonios-context-agents`. Use Node 20 on macOS and Linux. No Python or new dependencies. Preserve earlier formats, example results and command behaviour.
- One accepted JSONL history, explicit local paths, no corpus discovery or repository requirement. Never consult a profile, service or answer key, run supplied code, launch models, spend resources on live trials or publish anything.
- Only a verified panel policy delegates selection. Leave ordinary authority, challenge resolution and commissioning intact. A preference cannot deploy a method, publish or release a kit, grant access, start work or change a shared evaluator.
- Use strict versioned JSON, UTC via `timeKey`, UTF-8, exact prefix bytes, canonical `jsonBytes`, full lowercase SHA-256 and existing safe file checks. Fresh disjoint private outputs only. Give participants only prepared work.
- Keep every scheduled item and all counterevidence. One win at most per family. No pooling across goals, circumstances, partitions or stages. No rate with a zero denominator. No inference of causation or statistical confidence.
- Return exit 0 and one JSON line for successful operations including partial reviews, 1 for invalid data, I/O or forbidden writes and 2 for usage. Keep diagnostics bounded and private.
- Every task starts with the named red test. Check the reason for failure. End each task with green tests and a commit scoped to its listed files. The snippets show required assertions. Build their inputs in the tests from the shared fixtures below.

## Review focus

1. A different ID or path can disguise reuse of the same held-out bytes in another round. Detect it through hashes and ancestry. Task 4.
2. An exhausted round can disappear from the apparent budget after `retain`. Count its actual starts and its comparison place in later decisions. Task 3.
3. An identical handover can yield different plans. Withhold adoption even after other families supply enough wins. Task 8.
4. Someone can discover an earlier second use after the sample closed. Check the start position and distinguish a genuinely later reuse. Task 8.
5. A later adoption can depend on a newly disputed predecessor. Suspend reliance through the chain without undoing a rollback on dismissal. Task 10.

---

## File map

Production modules below live under `src/selection/` unless the path says otherwise. Each task names its test files under `test/selection/`. Keep existing evaluation and authority semantics in their original modules.

| Task | Files | Responsibility |
|---|---|---|
| 1 | `policy.js`, `protocol.js` | Scoped identity, policy and action rights |
| 2 | `evidence.js`, `event.js`, `src/scorecard/history.js` | Verify private material, write and check event envelopes |
| 3 | `comparison.js`, `budget.js` | Register before results and charge all rounds |
| 4 | `freshness.js`, `dependencies.js` | Prior exposure, challenge dependencies and independence |
| 5 | `qualification.js`, `families.js` | Apply the closed benchmark and control rules |
| 6 | `schedule.js`, `execution.js` | Freeze the operational trial and verify each attempt |
| 7 | `contribution.js`, `advice.js` | Verify the delivered work, card recommendation or vote |
| 8 | `benefit.js`, `uses.js` | Match uses and measure benefit |
| 9 | `incidents.js` | Follow later work and investigate adverse reports |
| 10 | `state.js`, `reliance.js` | Decide, suspend, reverse and retire |
| 11 | `replay.js`, `review.js` | Rebuild historical events and expose the application API |
| 12 | `src/commands/selection.js`, `bin/cli.js` | Route and package the CLI |
| 13 | `scripts/selection-example.js`, guides and installed example | Demonstrate the complete workflow and measure replay |

## Shared contracts and running example

Use plain JSON for persisted values. In assertions, `a`, `b` and `c` are the canonical identity digests of the starting configuration and two successive challengers. Keep the full descriptors beside those keys in the report. Keep Maps, Buffers, filesystem paths and caches private. `Snapshot` comes from `historyOf(bytes)`. `Prefix` is its `{pos,length,sha256}`. `Batch` is `{runs,applications,hashes}` from `replayBatch`. `View` holds `{snapshot,events,studies,audits,batch,bindings,paths}` with verified maps keyed by logical ID, a sorted list of `{kind,id,digest}` bindings and protected paths. Order lists by history, declaration or schedule, with `compareText` for unordered IDs. Encode compound keys as canonical arrays. Never key a plain object by an untrusted ID.

Use `Gate = {status,reasons,rows,counts,dependencies}`. Status is `pending`, `blocked` or `passed`. Reasons are stable codes with record IDs available on rows. Counts include scheduled, resolved, distinct families, wins, ties, losses, mixed and unresolved families, plus thresholds. Dependencies are ordered review IDs. A missing return contributes a row. An unreadable named attachment fails verification. `Event` means a verified envelope with its ordinary finding. Only Task 11 can promote a structurally verified envelope to a trusted decision by replay.

Use a new fixture based on `fixture()` in `test/benchmark/fixtures.js`. Keep old fixtures unchanged by default. Use corpus `impact`, directive `D1`, both goals `I1`, scope `indirect`, policy `P26`, round `R26`, study `B26`, audit `E26`, trial decision `T26` and adoption `A26`. Give every actor and source a unique ID in the initial header. Give the secretariat agent `selector` selection rights and leave commissioning with `coordinator`. Use separate authors, checkers, judges, performers, observer and independent reviewer. Include neutral advice sources and four operational graph sources.

Use 15 December 2026 UTC. Define the card and policy at 01:00, benchmark at 02:00, construct controls at 02:30, register the audit at 03:00 and selection at 03:01. Record responses and benchmark work after registration, close the audit at 04:00 and qualification at 05:00. Open the trial at 05:01, close it at 10:00 and adopt at 10:01. Review is due at 18:00, policy ends at 20:00. Keep grants valid through the work.

Change only the kit from `research-0123456789ab` to `research-abcdef012345`. Give both held-out cases distinct indirect mappings, retain Billing for development and two repetitions. Set the card's expectation explicitly to output `answer`, goal `I1` and its missed-readers test with exposure. Use one independent control family for omitted indirect readers, two qualifying families with one family win required, four operational families with two wins required, two comparisons and 40 starts allowed. For evaluator comparisons use one qualifying family and one required win. These are fixture values, never policy defaults.

### Task 1 — Validate policy identity and delegated rights

**Files** — Create `src/selection/protocol.js`, `src/selection/policy.js`, `test/selection/fixtures.js`, `test/selection/policy.test.js`.

**Interfaces** — Export `policySchema`, `identitySchema`, `commonFields` for Zod object shapes, `scopeKey(scope) → string`, `identityKey(identity) → string`, `policyFor(snapshot, declaration) → Policy` and `authority(snapshot, policy, {actor,action,at}) → {status,reasons}`. Policy contains the parsed fields plus `key` and `terms` for both goals. Status uses `within` or `outside`.

- [ ] **1. Write the failing mandate tests.**

```js
test('the panel appoints the selector for one role and time window', () => {
  assert.equal(right('selector', 'adopt', '10:01').status, 'within')
  assert.equal(right('coordinator', 'adopt', '10:01').status, 'outside')
  assert.equal(right('selector', 'adopt', '20:00').status, 'outside')
  assert.notEqual(scopeKey(work), scopeKey(card))
  assert.notEqual(scopeKey(work), scopeKey({ ...work, goal: 'I2' }))
  for (const bad of [selfAppointment, unknownPower, onwardDelegation, zeroWins, badWindow, impossibleLimit]) {
    assert.throws(() => policyFor(snapshot, bad))
  }
})
```

- [ ] **2. Run** `node --test test/selection/policy.test.js`. Expect missing selection exports.
- [ ] **3. Define strict declarations** in `protocol.js`. Use `chthonios-selection-policy/1` and common fields `id, actor, at, reason, prefix, previous` with previous event digest or null. Include approval reference, scope, starting identity and rationale, circumstances with inclusions and exclusions, beneficiary, consumer goal/task/requested output, outcome, condition, safeguards, permissible changes, protected settings, fixed work card digest or evaluator question, defect classes with consequences, resource ceilings, prose constraints, appointments, minima, maxima, validity and review limit. Reuse the trial input, settings and scorecard expectation schemas. Require distinct IDs, nonblank well-formed strings, safe integer limits, consistent ranges, finite values and valid UTC. Take `definitionSchema.shape.expectation.unwrap()` from `src/scorecard/protocol.js` for the original expectation and its test shape for safeguards. Never coerce unknown settings to absence.
- [ ] **4. Implement identity and mandate checks** in `policy.js`. Hash `[corpus,goal,circumstance,role,rubricDigestOrNull]`. Identity is a tagged work descriptor with instructions, settings, shared inputs and seed schedule, a full card digest, or a judge with actor, persona or null, rubric digest and unit. Exclude case data and display names. Verify the exact prefix, panel actor, earlier directive or declared source revision, current producer and consumer branches, goals and agent appointments. Use `register, trial, adopt, close, rollback, retire` as distinct permissions. Only the panel can withdraw. Check the policy and appointment at the event instant, inclusive start and exclusive end.
- [ ] **5. Run** `node --test test/selection/policy.test.js test/review/*.test.js`. Expect both suites green, including boundary precision and a stranded ancestor.
- [ ] **6. Commit** `git add -- src/selection/protocol.js src/selection/policy.js test/selection/fixtures.js test/selection/policy.test.js && git commit -m "Check scope and panel appointments for offline selection"`.

### Task 2 — Verify the local index and preserve exact event prefixes

**Files** — Create `src/selection/evidence.js`, `src/selection/event.js`, `test/selection/evidence.test.js`. Modify `src/scorecard/history.js`.

**Interfaces** — Export `loadView(snapshot, indexPath) → Promise<View>`, `subset(view, prefix, bindings) → Promise<View>`, `makeEvent(snapshot, {scope,action,target,request,bindings,result}) → Promise<Event>`, `publishEvent(event, {review,index,input,out,paths}) → void`. Event has `record, finding, next`. The record contains its pre-event prefix and seal. `next` is the successor snapshot.

- [ ] **1. Write failing record checks.**

```js
test('one exact successor and one evidence identity survive relocation', async () => {
  assert.deepEqual(moved.bindings, original.bindings)
  assert.deepEqual(moved.events.get('P26').record, policyEvent.record)
  assert.deepEqual(policyEvent.next.bytes.subarray(0, originalLength), bytesWithoutLF)
  for (const bad of [alias, missingPath, alteredPrefix, forgedFinding, symlink, conflictingRef]) {
    await assert.rejects(loadView(bad.snapshot, bad.index))
  }
})
```

- [ ] **2. Run** `node --test test/selection/evidence.test.js`. Expect missing reader.
- [ ] **3. Implement the index** in `evidence.js`. Use `chthonios-selection-index/1` with relative directory arrays `events, studies, audits, runs, assessments`. Resolve from index parent using `checkNames, checkDirectory, readUnder`. Reopen with `openStudy, openAudit` and `replayBatch(snapshot, assessmentDirs, runDirs, allowedTrials)`. Derive allowed IDs from recorded starts and scheduled identities, later checking relevance to a comparison, incident or exposure. Verify seals, logical uniqueness, registration findings, exact successors and bindings including retained construction runs. Merge all input and output identities via `mergeIndex` and recheck reports via `checkedInputs`. Reject conflicting aliases. A study retained inside its audit must match the named study.
- [ ] **4. Implement subset** in `evidence.js` following `src/evaluation/issue.js`. Use `bound` on the exact prefix and rebuild the maps and hash index only from requested bindings. Require every selected registration, event, complete assessment finding and execution to fit that prefix. Allow a verified run directory to carry a later history. Test a missing original digest and a new binding that must stay out of the older view.
- [ ] **5. Implement the envelope** in `event.js`. Seal `chthonios-selection-event/1` over scope digest, action, target, prefix, parsed request, sorted bindings and computed result. Append one ordinary finding with method `selection/1/ACTION/SCOPE_DIGEST/RECORD_DIGEST`, request ID, time, actor, reason, citations and concise interpretation, uncertainty and proposal. Preserve bytes, add a separator only if needed, validate via `historyOf`. Avoid disclosing assignments or private answers. Require canonical record and successor bytes on reopening. Publish `selection.json` and `review.jsonl` together with `publish`. Add `selection.json` to the containing-record protection list in `src/scorecard/history.js`.
- [ ] **6. Run** `node --test test/selection/evidence.test.js test/scorecard/*.test.js`. Expect green including existing destination, nested output, altered bytes, missing LF and non-contiguous original positions.
- [ ] **7. Commit** `git add -- src/selection/evidence.js src/selection/event.js src/scorecard/history.js test/selection/evidence.test.js && git commit -m "Bind selection events to verified local evidence and exact histories"`.

### Task 3 — Freeze the challenger and account for the whole mandate

**Files** — Create `src/selection/comparison.js`, `src/selection/budget.js`, `test/selection/study.js`, `test/selection/comparison.test.js`. Modify `test/evaluation/fixtures.js` to allow a different starting history before control construction.

**Interfaces** — Export `registerRound(view, policy, incumbent, request) → Round`, `budget(snapshot, policy, rounds, proposed) → {used,remaining,comparisons,planned,reasons}`. Round is the parsed request plus `studyId, auditId, incumbent, challenger, cases, controls, commissions, reservations, registeredPos`. `proposed` is a new round, a pilot schedule or null. Rounds passed as history include closed rounds and any attached `pilot`.

- [ ] **1. Write the failing tests including Review focus 2.**

```js
test('decisions must precede results and retaining a baseline refunds no work', () => {
  assert.equal(round.cases.length, 2)
  assert.equal(before.planned, 12)
  assert.equal(before.used, 3)
  assert.equal(afterRetain.used, 15)
  assert.equal(afterRetain.remaining, 25)
  assert.equal(afterRetain.comparisons, 1)
  assert.equal(afterFailedExtra.used, 16)
  assert.ok(short.reasons.includes('attempt-limit'))
  for (const invalid of [oldExample, earlyStart, earlyVote, lateRegistration, changedKitAndModel, revisedCase]) {
    assert.throws(() => registerRound(...invalid))
  }
})
```

- [ ] **2. Run** `node --test test/selection/comparison.test.js`. Expect missing comparison API.
- [ ] **3. Build a prospective fixture** in `test/selection/study.js`. Allow `scenario(t, options)` in `test/evaluation/fixtures.js` to use an optional `options.begin(root, invoke, data) → Promise<string>` returning the current relative history instead of running the completed benchmark example. Keep the default untouched. Use the hook to declare all sources, define the work card, append a policy event via Task 2 and register the unstarted study. Reuse construction and the alternate cards. Replace the uncertain mapping with a second indirect case, updating the source bytes, digests and rationale. Set its scenario to `indirect` in the returned evaluation design and rewrite that input file before defining the audit. Define the audit before any returns. Use `inProcess(root)` for the existing commands it supports and call the evaluation API directly for audit operations. Keep the original completed example as a negative test. For the positive fixture set the expectation before defining the card. Reserve operational sources and participants before the first seal in each run.
- [ ] **4. Implement registerRound** in `comparison.js` with strict `chthonios-selection-comparison/1` containing common fields, policy ID, study and audit ID/digest pairs, incumbent, challenger, explored alternatives, nomination, hypothesis, counterexample, attestations, scenario mapping, limitations and `qualifiesAt, trialClosesAt, reviewAt`. Require a new matching prefix chain in order policy, study, audit, round. Reject pre-existing starts on benchmark commissions, responses, assessments, closed audits and reserved ID collisions across all record namespaces. Require audit close no later than qualification, then trial close, then review within policy. Reserve every scheduled identity. Require `previous` to match the latest event digest and `prefix` to match the accepted bytes for every request. Recheck preparation prefixes and reserved response positions on later review.
- [ ] **5. Resolve the exact comparison** against `study.conditions` and `audit.materials`. For work require two configurations, matching fixed card and expectation, same reusable change across cases and only permitted differences. Bind the ordered shared inputs and runtime seed schedule. For evaluator roles pin registered cards or both assigned judges on one rubric. Record all reserved cases and sets mapped to the circumstance. Block unclassified relevant material or a family split between circumstances or partitions. Keep development and other scenarios visible. Retain the rationale, operational encounters, uncovered risks and known gaps.
- [ ] **6. Implement budget** in `budget.js`. Count the union of starts per dedicated commission across all rounds, including construction, development, held-out, failed, extra, unauthorised and late attempts. Reject commission reuse. Check remaining scheduled capacity before registration and pilot approval without double charging construction. Evaluator roles reserve no parent benchmark executions. Actual starts still count. Count one place per registration. Test exact exhaustion, overrun, replacement policy reset, a vote without a start and a closed commission receiving another start.
- [ ] **7. Run** `node --test test/selection/comparison.test.js test/evaluation/*.test.js`. Expect green with unchanged historical examples.
- [ ] **8. Commit** `git add -- src/selection/comparison.js src/selection/budget.js test/selection/study.js test/selection/comparison.test.js test/evaluation/fixtures.js && git commit -m "Register prospective challengers and account for every dedicated start"`.

### Task 4 — Check exposure, disputes and independence across rounds

**Files** — Create `src/selection/freshness.js`, `src/selection/dependencies.js`, `test/selection/freshness.test.js`.

**Interfaces** — Export `freshness(view, round, pilot = null) → {rows,reasons}`, `dependencies(snapshot, ids) → {ids,actors,disputes}` and `independence(snapshot, actor, excluded, ids) → string[]`. Rows identify phase, partition, family, status, matching identity, original exposure position, path and reason. Status is `fresh`, `reused` or `unknown`.

- [ ] **1. Write the failing exposure tests including Review focus 1.**

```js
test('a renamed earlier input reached through an intermediate is still exposed', () => {
  assert.equal(renamed.status, 'reused')
  assert.equal(renamed.origin, 'earlier-reader')
  assert.equal(renamed.path.length, 2)
  assert.equal(absentDeclaration.status, 'unknown')
  assert.equal(sharedContext.status, 'fresh')
  assert.equal(laterOnly.status, 'fresh')
  assert.ok(conflict.includes('dependent-actor'))
  assert.deepEqual(afterDismissal.disputes, [])
})
```

- [ ] **2. Run** `node --test test/selection/freshness.test.js`. Expect missing helpers.
- [ ] **3. Implement freshness** in `freshness.js`. Use Phase 2.4 exposure and Phase 2.5 freshness as minimum checks. Index earlier selection, benchmark and evaluation findings in the accepted history, including closed rounds. Detect missing prior declarations, family matches, case input and control answer matches by reference or digest, shared material relabelled as a case and unknown actual ancestry. Trace reported inputs with a visited set, preserving the original position when bindings arrive later. Exempt the planned uses of a given case, its own construction and genuinely common context. Require attestations. Test an omitted registration, a late attachment and one reused family across two distinct round IDs.
- [ ] **4. Implement dependencies** in `dependencies.js`. Reuse `disputes(snapshot)` from `src/evaluation/disputes.js` and traverse cited supports and refutations once, retaining actors. Combine explicit exclusions across both sides with those actors for each independence check. Keep authority disputes visible separately from effective withdrawals. Test same participant under another persona, contested citations, unrelated diagnostics and a challenger attempting to settle their own challenge.
- [ ] **5. Run** `node --test test/selection/freshness.test.js test/evaluation/coverage.test.js`. Expect green.
- [ ] **6. Commit** `git add -- src/selection/freshness.js src/selection/dependencies.js test/selection/freshness.test.js && git commit -m "Trace reserved material and decision dependencies across comparisons"`.

### Task 5 — Determine whether the challenger earned a trial

**Files** — Create `src/selection/qualification.js`, `src/selection/families.js`, `test/selection/qualification.test.js`. Extend `test/selection/study.js`.

**Interfaces** — Export `qualify(view, policy, round) → Gate` with additional `coverage, controls, forecasts, preferences, actors` and `familyGate(rows, {minimum,wins,closed,reasons}) → Gate`. Each comparison row contains identity, family, dependencies, reasons and `result` of `win, tie, loss, both-missed, unresolved`.

- [ ] **1. Write failing checks for each role.**

```js
test('only complete fresh families under a trustworthy instrument qualify', () => {
  assert.equal(open.status, 'pending')
  assert.deepEqual([work.counts.scheduled, work.counts.families, work.counts.wins], [4, 2, 1])
  assert.equal(work.status, 'passed')
  assert.equal(fullCard.status, 'passed')
  assert.equal(betterJudge.status, 'passed')
  assert.equal(repeated.counts.wins, 1)
  for (const gate of [repeated, timeout, falseAcceptance, conflictingReference, regression, wrongVote, badCost]) {
    assert.equal(gate.status, 'blocked')
  }
})
```

- [ ] **2. Run** `node --test test/selection/qualification.test.js`. Expect failure before gate implementation.
- [ ] **3. Populate the prospective sample** in `test/selection/study.js`. Use actual benchmark preparations, records and first assessments after the selection registration, with a single baseline miss in one held-out family and all candidate requirements met. Use `observations` from `test/evaluation/returns.js` with times after selection and the later boundary entries. Keep original `true,false,true` reference labels, an always-accepting judge and one correct challenger in the judge fixture. Use separate fresh rounds for the false-positive-only versus complete card and judge examples.
- [ ] **4. Implement the closed cohort** in `qualification.js`. Use the first already accepted entry at or beyond each close. Locate it by `timeKey` and retain its position. Apply position checks to receipts, starts, finishes, evidence, findings and responses. Restrict scheduled returns to records strictly before the relevant close. Recompute `buildReport(snapshot,audit,study,batch)` from `src/evaluation/review.js` using only the study's runs, assessments and bindings. Keep challenges and late discoveries in a separate current check so late responses never complete a slot. Preserve the original schedule and reasons including the first finding, authority, controls, preparation prefix, reported settings, exposures and disputes. Test equal times by position, partial results, unresolved primary followed by a pass and a closed audit with an open benchmark.
- [ ] **5. Apply qualification rules** in `qualification.js`. For work match every relevant Phase 2.4 pair and every required criterion to the declared policy. Require complete protected conditions, ceiling evidence by exact unit and source, relevant correct independent card and required judge controls for each defect class. Propagate registration, required evidence and observation challenges, keeping an unaffected diagnostic separate. For each fixture use `judge-A` as the always-accepting judge and `judge-B` as the correct challenger only in the judge selection test. Preserve contrary operational evidence and block a confirmed protected breach. For evaluator changes use `contrasts.decisions` by set, variant, exact evaluator and reference. Require independent resolvable readings on both sides, correct challenger, both truth values for a judge and at least the required independent control families. Compare raw rubric answers. Ignore parent configuration outcomes in these counts.
- [ ] **6. Implement familyGate** in `families.js`. Retain every row. One strict improvement without any regression earns at most one win per family. Any loss, both-missed or unresolved row prevents passage. Show mixed families separately. Check distinct families and winning families independently. Test 100 repetitions of one family, missing units, expired authority at start, disputed evidence and incorrect earlier preparation. Preserve reports of ties, uncovered circumstances and zero denominators.
- [ ] **7. Run** `node --test test/selection/*.test.js test/benchmark/*.test.js`. Expect green with one win from four reserved pairs.
- [ ] **8. Commit** `git add -- src/selection/qualification.js src/selection/families.js test/selection/qualification.test.js test/selection/study.js && git commit -m "Require fresh family improvements and independently verified evaluator controls"`.

### Task 6 — Bind the limited trial to a fixed schedule

**Files** — Create `src/selection/schedule.js`, `src/selection/execution.js`, `test/selection/pilot.js`, `test/selection/schedule.test.js`.

**Interfaces** — Export `schedulePilot(view, policy, round, request) → Pilot` with `id, pos, closesAt, cases, reservations, commissions, starts`. Export `executionFor(view, slot, window, ceilings) → {run,start,finish,outputs,measurements,reasons,dependencies}`. Window is `{afterPos, closesAt}`. Slots hold the reserved trial and commission, exact terms, performer, input bindings, settings, instructions, output and order.

- [ ] **1. Write failing schedule tests.**

```js
test('planned capacity covers every producer and consumer, even before an output exists', () => {
  assert.equal(work.starts.length, 16)
  assert.equal(advice.starts.length, 12)
  assert.deepEqual(work.cases.map(c => c.first), ['incumbent','challenger','incumbent','challenger'])
  assert.equal(total.used + total.planned, 31)
  for (const bad of [reusedFamily, reusedID, duplicateCommission, tooMany, lateClose]) {
    assert.throws(() => schedulePilot(...bad))
  }
  assert.ok(wrongBytes.reasons.length && outsideAuthority.reasons.length)
})
```

- [ ] **2. Run** `node --test test/selection/schedule.test.js`. Expect missing schedule and execution checks.
- [ ] **3. Implement schedulePilot** in `schedule.js`. Parse the trial decision's strict schedule with case family, rationale, circumstance, freshness attestation, fixed source inputs, actor and commission terms, contribution and use slots, reserved assessment, vote, fact, outcome and provenance IDs. Reserve future outputs by trial and name. Check disjoint IDs across header, events, history, scheduled trials, assignments and responses. Use one pair per fresh family, alternating the first side in declaration order from a specified initial side. For each work pair reserve a producer commission for two starts. For each advice pair reserve one common work commission for one start. Reserve a separate two-start consuming commission per pair in both cases. Apply the same order to producers or recommendations and consumers. Reject a pilot when remaining windows, operational minimum families or reserved capacity cannot fit its schedule. Pin exact runtime conditions, including any registered seed rotation. Recheck freshness, closing time and budget before any work.
- [ ] **4. Implement executionFor** in `execution.js`. Verify every dedicated commission against actual terms and permitted inputs. Require the ordinary consuming commission to be issued only after all its required outputs exist. Match the receipt and actual run with `prepared, reported, compareUse`, the authority at start and the expected task digest. Require success, correct ordering and exactly the planned inputs and output bindings. Resolve future input hashes from verified producers. Check all applicable ceilings with one unambiguous measurement per measure, unit and source. Return explicit gaps for failure, no use, wrong conditions or missing evidence.
- [ ] **5. Build the pilot fixture** in `test/selection/pilot.js` using the real trial and scorecard APIs. Preserve authorisation for 16 attempts across separate commissions, new mappings and two isolated plans per family. Test a declined side, preparation before approval, a late finish, an extra start, wrong output path, altered producer order, missing resource, currency mismatch and overrun. Confirm neither a retry nor an extra attempt repairs a missing slot.
- [ ] **6. Run** `node --test test/selection/schedule.test.js test/trial/*.test.js`. Expect green.
- [ ] **7. Commit** `git add -- src/selection/schedule.js src/selection/execution.js test/selection/pilot.js test/selection/schedule.test.js && git commit -m "Freeze bounded operational comparisons and verify actual executions"`.

### Task 7 — Prove which answer or recommendation was delivered

**Files** — Create `src/selection/contribution.js`, `src/selection/advice.js`, `test/selection/contribution.test.js`. Extend `test/selection/pilot.js`.

**Interfaces** — Export `contributions(view, policy, round, pilot, item) → Pair` and `adviceFor(view, policy, item, common, side) → Contribution`. Pair contains `family, incumbent, challenger, dependencies, actors, reasons`. Each Contribution includes the source trial, decision ID and position, ordered handover bindings, the varying input digest, participants and evidence dependencies. Use explicit unresolved rows when the contribution is absent.

- [ ] **1. Write the failing handover checks.**

```js
test('the second assessment can share the evidence prefix without rewriting its issue time', () => {
  assert.equal(cardPair.challenger.retrospective, true)
  assert.equal(cardPair.incumbent.recommendation, 'accept')
  assert.equal(cardPair.challenger.recommendation, 'investigate')
  assert.equal(judgePair.challenger.recommendation, 'investigate')
  assert.equal(workPair.incumbent.summary, 'met')
  for (const row of [unrelatedFacts, disputedVote, selfMark, laterEvidence, localMiss, substitute]) {
    assert.ok(row.reasons.length)
  }
})
```

- [ ] **2. Run** `node --test test/selection/contribution.test.js`. Expect missing contribution checks.
- [ ] **3. Verify work** in `contribution.js`. Require two verified fresh producers using their respective pinned configurations, same commission and case, exact role differences and protected settings. Select the first finding with the policy card using `methodDigests` even if its attachment is missing. Require scheduled IDs, exact execution and evidence binding, independent assessor, current prefix at issue, each required check met and both expectations issued. Return the exact output reference and digest for each handover. Carry all required contributors and cited facts into later independence checks.
- [ ] **4. Verify comparative advice** in `advice.js`. Require one common work trial. Take the first pinned assessment per card with the same run, assessor and evidence prefix. Retain each original `retrospective` flag. Require the first to use its current prefix, the second to follow it immediately using that same evidence. Require determinate summaries. For judges use reserved direct votes on that common output by the registered actors, matching persona, unit and rubric. Check session accounts, factual citations, first return, dependencies and independence. Compare the raw vote to the fixed target. Keep controlled and operational votes separate.
- [ ] **5. Bind neutral recommendations** in `advice.js`. Use exact UTF-8 bytes `accept\n` or `investigate\n` at `advice.txt` with dedicated declared sources and hashes fixed in the schedule. A met card or matching vote maps to accept. Supply the common answer and only the applicable recommendation. Test swapped labels, wrong persona, omitted decision, both advice files offered, opposite targets, a conflicting vote, changed evidence between cards and assessor self-review.
- [ ] **6. Run** `node --test test/selection/contribution.test.js test/scorecard/*.test.js`. Expect green and unchanged original forecasts.
- [ ] **7. Commit** `git add -- src/selection/contribution.js src/selection/advice.js test/selection/contribution.test.js test/selection/pilot.js && git commit -m "Verify the exact work or advice supplied to each recipient"`.

### Task 8 — Measure operational benefit on every scheduled family

**Files** — Create `src/selection/uses.js`, `src/selection/benefit.js`, `test/selection/benefit.test.js`. Extend `test/selection/pilot.js`.

**Interfaces** — Export `matchUses(view, policy, pilot, item, pair) → {incumbent,challenger,actors,dependencies,reasons}`, `observeUse(view, policy, consumer, excluded, window) → Use` and `benefit(view, policy, round, pilot) → Gate`. Use carries trial ID, provenance, applicability, outcome, safeguards, measurements, actors, evidence and reasons. Gate also returns `actors, laterUses`.

- [ ] **1. Write failing outcome checks including Review focus 3 and 4.**

```js
test('four independent uses per side yield two improvements and two ties', () => {
  assert.equal(result.status, 'passed')
  assert.deepEqual(result.rows.map(r => r.result), ['win','win','tie','tie'])
  assert.equal(result.counts.families, 4)
  assert.equal(sameBytes.rows[3].result, 'unresolved')
  assert.equal(sameBytes.status, 'blocked')
  assert.equal(lateDiscovery.status, 'blocked')
  assert.equal(laterReuse.status, 'passed')
  assert.equal(laterReuse.laterUses.length, 1)
  for (const bad of [simulated, contested, allTies, unknownType, extraUse, regression, failedSafeguard]) {
    assert.equal(bad.status, 'blocked')
  }
})
```

- [ ] **2. Run** `node --test test/selection/benefit.test.js`. Expect missing outcome logic.
- [ ] **3. Implement matchUses** in `uses.js`. Inspect all starts and ancestry via `producers`, reported inputs and cross-run byte bindings, including omitted or failed runs. Require two successful distinct sessions under the same consuming commission after both decisions, fixed order and one eligible direct use per side. Check task, recipient, goal, requested output, settings, instructions, input ordering, paths and all common bytes. Allow only the registered substitution. For advice require both scheduled uses of the common answer with the correct recommendation. Do not attribute use from the advice digest alone. Reject uncontrolled extra applicable uses, indeterminate inputs, control exposure and any additional shared answer.
- [ ] **4. Fix the time boundary** in `uses.js`. A second applicable use started before close compromises matching even when its evidence arrives later. Use the full current bindings to detect it. Starts at or beyond close belong to `laterUses`. A scheduled start before close with its only outcome at close remains unresolved. Test prior use before both findings, unknown ancestry, a transitive second answer without an assessment, reuse at the exact boundary and a second session concealed by an alias.
- [ ] **5. Implement observeUse** using `check` in `src/scorecard/criteria.js`, `useType` in `src/evaluation/preferences.js` and Task 4. Require direct independent observations after completion with the right source and exposure. Require each reserved return and retain other applicable evidence, including contradictions. Exclude the panel, deciding agents and contributors on either side. Require a separate operational provenance observation per recipient. Apply the optional condition and every safeguard. Compare all independent evidence with the undisputed subset. Removing disputed evidence cannot resolve an earlier conflict or reverse a verdict. Test corroboration, disputed citations, wrong units, overlapping provenance, unknown applicability and an absent observer.
- [ ] **6. Implement benefit** in `benefit.js`. Use one pair per scheduled family. A challenger-only beneficiary success earns one win only for different contribution bytes. Different results on identical bytes remain unresolved. Both successes tie. A challenger miss, unresolved case, failed safeguard on either side, budget or ceiling violation blocks adoption. Call `familyGate` with operational minima after actual closure. Exercise work, card and judge comparisons with benefit and with none. Confirm local parity can coexist with a real difference downstream.
- [ ] **7. Run** `node --test test/selection/benefit.test.js test/evaluation/*.test.js`. Expect green including unchanged `no-preference` semantics in Phase 2.5.
- [ ] **8. Commit** `git add -- src/selection/uses.js src/selection/benefit.js test/selection/benefit.test.js test/selection/pilot.js && git commit -m "Require observed independent benefit before scoped adoption"`.

### Task 9 — Follow adverse incidents without changing the original sample

**Files** — Create `src/selection/incidents.js`, `test/selection/incidents.test.js`.

**Interfaces** — Export `incidents(view, policy, adoption) → {uses,holds,dependencies}`. Adoption is an Event with `record.result` identifying the chosen alternative, monitoring terms and review date. Each use includes linked report IDs, measured outcome, attribution, challenges and reasons.

- [ ] **1. Write failing incident tests.**

```js
test('disproving one attribution cannot erase another established breach', () => {
  assert.equal(unknown.holds.length, 1)
  assert.equal(dismissedChallenge.holds.length, 1)
  assert.equal(wrongVersion.holds.length, 0)
  assert.equal(corroborated.uses.length, 1)
  assert.equal(corroborated.holds.length, 1)
  assert.equal(labelledFavourable.holds.length, 1)
  assert.equal(differentLaterSuccess.holds.length, 1)
})
```

- [ ] **2. Run** `node --test test/selection/incidents.test.js`. Expect missing follow-up.
- [ ] **3. Parse reports** in `incidents.js`. Match ordinary observations on the adoption with later consumer trial, exact consumer goal and source output, `selection/1/incident`, unit `use`, `adverse` or `favourable`. Use first line `selection/1/` followed by compact JSON `{producer,decision,circumstance}` with null decision for work, then LF and a nonblank account. Require a named or other independent agent and direct evidence links. Group by consuming trial. Preserve malformed and excluded accounts with reasons. Missing proof for an otherwise applicable adverse claim warrants a hold.
- [ ] **4. Reconstruct each incident** using verified producer, advice and actual use bindings and `observeUse` with the adoption position as lower bound and no sample close. Recheck configuration, scope, unit, resource limits, outcome and safeguards. A confirmed breach suspends reliance regardless of label. Resolve a hold only for evidence establishing wrong scope, wrong method, uncontested compliance on that use or an upheld challenge discrediting the only attribution. Recheck all remaining claims and independent breaches. Test challenge versus dismissal, annotation alone, remedial success elsewhere, a false favourable label and a claimed observation from the deciding agent.
- [ ] **5. Run** `node --test test/selection/incidents.test.js`. Expect green, one use for multiple reports and unchanged closed trial counts.
- [ ] **6. Commit** `git add -- src/selection/incidents.js test/selection/incidents.test.js && git commit -m "Track later incidents and resolve disputed adoption links"`.

### Task 10 — Apply decisions and reconstruct current reliance

**Files** — Create `src/selection/state.js`, `src/selection/reliance.js`, `test/selection/state.test.js`.

**Interfaces** — Export `stateOf(events, key) → State`, `reliance(view, state, checks, at) → Reliance`, `allowed(view, state, checks, actor, at) → Action[]` and `transition(view, state, checks, request) → Result`. State holds latest policy, head digest, rounds, open round, incumbent, adoption chain, retirements and withdrawal. Checks holds current qualification, budget, pilot benefit, dependencies and incidents per round. Reliance contains `recorded, preferred, fallback, holds, reviewAt`. Action is `{action,eligible,reasons}`. Result contains `before, after, authority, checks, rationale, monitoring` with identities and record IDs, never nested event copies.

- [ ] **1. Write failing transition checks including Review focus 5.**

```js
test('a disputed predecessor suspends its successors and dismissal cannot undo a reversal', () => {
  assert.equal(duringTrial.preferred, a)
  assert.equal(adopted.preferred, b)
  assert.equal(nextAdoption.preferred, c)
  assert.equal(disputedAncestor.preferred, null)
  assert.equal(disputedAncestor.recorded, c)
  assert.equal(afterRollbackAndDismissal.preferred, b)
  assert.equal(noFallback.preferred, null)
  assert.equal(atReviewDeadline.preferred, null)
  assert.throws(() => transition(...commissionOnly), /authority/)
})
```

- [ ] **2. Run** `node --test test/selection/state.test.js`. Expect missing state logic.
- [ ] **3. Implement the reducer** in `state.js`. Read ordered verified events of exactly one scope. A policy begins with an explicit assumption. Require predecessor, closing state and rationale for replacement after withdrawal or expiry. A new policy starts a fresh count and cannot inherit an earned win. Only one active policy and one open round per scope. Require authoritative latest incumbent for registration. Never revive a retired choice in the same policy. Retain and revise close without adopting. Trial leaves the incumbent unchanged. Adopt pushes a choice with its direct fallback. Rollback ends the latest standing adoption and aborts any comparison against it. Retire closes affected work and requires rollback or explicit stop for the incumbent. Withdrawal ends all reliance.
- [ ] **4. Implement reliance** in `reliance.js`. Recheck active policy and branches, necessary evidence and disputes through the entire adoption chain, deadlines and incident holds. Preserve historical authority separately from present rights. A lapsed appointment cannot undo an earlier valid act. A dispute alone cannot revoke commissioning authority. On suspension show the recorded choice and last eligible fallback, return null preference and require an explicit protective act. An explicit rollback restores only its still eligible predecessor. Dismissal restores reliance only when every condition holds and no later reversal intervened. Test replacement, self-resolution, held fallback, unrecoverable starting point, disputed unrelated evidence, changed ancestor and two independent scopes.
- [ ] **5. Implement the write guard** in `state.js`. Use strict `chthonios-selection-decision/1` with common fields, policy, round or target, action, uncertainty, alternative, proposal, support and refutation IDs, optional resolution, required statements on prose constraints and action-specific terms. Use `close` for retain or revise. Pin a pilot only on trial and require independent monitor, instructions and deadline on adoption. Match actor, predecessor, prefix and decision timestamp. Recheck both gates and actor independence at adoption. A requested timestamp cannot close the sample on its own. Evaluate both current goal branches, deadlines and appointment windows at that timestamp. For a read, use the latest accepted history instant. A valid protective decision can proceed despite exhausted limits, evidence holds or a failed comparison. Use the same guard for reported eligibility and writes.
- [ ] **6. Run** `node --test test/selection/state.test.js test/review/*.test.js`. Expect green including every action, a declined winner, duplicate trial, expired agent, withdrawn policy, stale request, over-delegation and prohibited self-approval.
- [ ] **7. Commit** `git add -- src/selection/state.js src/selection/reliance.js test/selection/state.test.js && git commit -m "Apply delegated choices and maintain reversible scoped preferences"`.

### Task 11 — Rebuild every event before reporting or writing a choice

**Files** — Create `src/selection/replay.js`, `src/selection/review.js`, `test/selection/replay.test.js`, `test/selection/workflow.js`.

**Interfaces** — Export `replay(view, key) → Promise<{events,state,checks,current}>` from `replay.js`. Export `define({review,index,input,out})`, `register({review,index,input,out})`, `decide({review,index,input,out})` returning promises of `{id,action,digest,policy}`, and `review({review,index,policy,from?}) → Promise<Report | {issued,current,changes}>` from `review.js`. Paths are strings. Policy and from are event IDs.

- [ ] **1. Write the failing end-to-end replay tests.**

```js
test('only the original bindings determine the decision as issued', async () => {
  assert.deepEqual(comparison.issued, originalDecision)
  assert.deepEqual(comparison.current, latest)
  assert.equal(comparison.current.reliance.recorded, b)
  assert.equal(comparison.current.reliance.preferred, null)
  assert.ok(comparison.changes.some(row => row.id === incidentID))
  assert.deepEqual(relocated, comparison)
  for (const input of [omittedLoss, staleFork, tampered, forgedSeal, noBoundEvent, wrongScope]) {
    await assert.rejects(review(input))
  }
})
```

- [ ] **2. Run** `node --test test/selection/replay.test.js`. Expect the missing application API.
- [ ] **3. Build one event evaluator** in `replay.js`. Given a bounded view, verified predecessors and parsed request, dispatch to `policyFor`, `registerRound` or `transition`. Compute current checks for the open comparison and each standing adoption from that view's own data. Include full qualification and budget reasons, dependency IDs, current actor exclusions and outcome rows. Apply the same authority, current goals, freshness, no overlap and budget checks for both registration and advancement. Use `schedulePilot` only when evaluating a trial request, including historical replay. Check `independence` before opening a trial and before adoption against both sets of performers, all relevant card authors, assessors, judges, observers, reference agents and cited facts. No later counterevidence can be omitted by choosing a different cohort. Reuse this evaluator for original issue and re-execution.
- [ ] **4. Reconstruct the chain** in `replay.js`. Discover events from exact method strings in accepted history order. Match ID, target, scope, actor and method to indexed records, check collisions and reject missing or unlinked events. Require one head per scope. For each event use `subset` with its own pre-event prefix and bindings. Verify the complete predecessor chain against that prefix and rebuild result, canonical seal and successor with `makeEvent`. Reject a re-sealed invented result even when the pointer matches. Cache verified inputs by digest and exact prefix only. Never call top-level replay recursively. Include later disputes or new attachments only when computing the later view.
- [ ] **5. Implement the application functions** in `review.js`. Read `historyOf(readFile(review))` and `loadView` with explicit inputs. Validate the incoming request, exact scope and all reserved IDs. Require matching policy/round for every action. Protect review, index, request and referenced directories in `publishEvent`. A rejected write leaves no output. Return `chthonios-selection-report/1` with scope, selected policy, latest cutoff, ordered history, authority then and now, budget, current head, gates, rows, thresholds, measurements, dependencies, gaps, disputes, monitoring, reliance, eligible actions per delegate and investigation targets. Report historical policies as ended after replacement. Keep unrelated scopes separate.
- [ ] **6. Implement comparison by decision ID**. Return the reconstituted issued record with its finding, the complete latest report and changes keyed by event, evidence ID or stage and family. Preserve old and new values with reasons. Define `issued` as `{record,finding}`. Read `originalDecision` in the test from the privately issued record and its actual successor finding before extending history. Test omitted original attachment versus an uncollected slot, relocation, shuffled index, whitespace mutation, a run folder carrying a longer history, late discovery, additional bindings, independent dismissal and reviewer conflicts.
- [ ] **7. Exercise real publication** in `test/selection/workflow.js`. Run all three roles through actual policy, registration, trial and decision writes using the private API and existing capture helpers. Exercise subsequent incident, rollback, retirement and replacement. Keep the earlier example available as a retrospective rejection. Check that tasks 1–10 cannot bypass reconstruction by trusting request totals or bare findings.
- [ ] **8. Run** `node --test test/selection/*.test.js`. Expect green and byte-stable issued results.
- [ ] **9. Commit** `git add -- src/selection/replay.js src/selection/review.js test/selection/replay.test.js test/selection/workflow.js && git commit -m "Replay selection history before reporting or recording a decision"`.

### Task 12 — Route and package the offline selection CLI

**Files** — Create `src/commands/selection.js`, `test/commands/selection.test.js`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`.

**Interfaces** — Export `run(argv: string[]) → Promise<0 | 1 | 2>` dispatching to Task 11. Accept these forms and standalone or subcommand help.

```sh
chth-ctx selection define REVIEW INDEX POLICY --out DIR
chth-ctx selection register REVIEW INDEX COMPARISON --out DIR
chth-ctx selection decide REVIEW INDEX REQUEST --out DIR
chth-ctx selection review REVIEW INDEX POLICY_ID
chth-ctx selection review REVIEW INDEX POLICY_ID --from DECISION_ID
```

- [ ] **1. Write failing routing, output and archive assertions.**

```js
test('selection reports data failures privately and waits for complete output', () => {
  assert.equal(partial.status, 0)
  assert.equal(JSON.parse(partial.stdout).format, 'chthonios-selection-report/1')
  for (const result of [forbidden, malformed, inaccessible, closedPipe]) {
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stderr, /PRIVATE|\n    at /)
  }
  assert.equal(forbidden.stdout, '')
  for (const result of [duplicate, misplaced, missingOut, reviewWithOut, unexpectedHelp]) {
    assert.equal(result.status, 2)
  }
})
```

- [ ] **2. Run** `node --test test/commands/selection.test.js test/cli.test.js test/pack.test.js`. Expect unknown command and missing archive entries.
- [ ] **3. Add routing and parser** following `src/commands/evaluation.js`. Reject empty positionals, repeated flags, conflicting modes and option text in place of required paths. Preserve the default install dispatch. Map only known diagnostics and wait for stdout completion, including delayed error events. Close actual subprocess pipes in tests for both help and a substantial review. Confirm that a failed message after successful atomic publication leaves a complete record recoverable by ID.
- [ ] **4. Extend packaging assertions** for every module in the file map, the new command and private selection filenames. Keep all example scripts, tests, corpora, expected answers and generated decisions outside the archive. Verify no dependency or package version change.
- [ ] **5. Run** `node --test test/commands/selection.test.js test/cli.test.js test/pack.test.js`. Expect green with bounded stderr, one complete JSON line per normal operation and no stacks on broken pipes.
- [ ] **6. Commit** `git add -- src/commands/selection.js bin/cli.js test/commands/selection.test.js test/cli.test.js test/pack.test.js && git commit -m "Expose the offline selection workflow through chth-ctx"`.

### Task 13 — Demonstrate the installed workflow and measure replay

**Files** — Create `test/selection/installed.test.js`, `scripts/selection-example.js`, `docs/selection.md`. Modify `test/selection/workflow.js`, `README.md`, `AGENTS.md`.

**Interfaces** — Export `selectionExample(root, invoke, options) → Promise<{qualification,trial,adopted,held,comparison,rollback}>` from `test/selection/workflow.js`. The injected `invoke(argv)` runs the installed binary from the corpus directory or the equivalent application calls during larger fixture generation. Use the existing example drivers as references.

- [ ] **1. Write the failing installed workflow test.**

```js
test('a portable corpus retains its decision and evidence through a later reversal', () => {
  assert.equal(example.qualification.counts.wins, 1)
  assert.equal(example.trial.counts.wins, 2)
  assert.equal(example.trial.counts.ties, 2)
  assert.equal(example.adopted.budget.used, 31)
  assert.equal(example.adopted.reliance.preferred, b)
  assert.equal(example.held.reliance.preferred, null)
  assert.equal(example.comparison.issued.finding.id, 'A26')
  assert.equal(example.rollback.reliance.preferred, a)
  assert.equal(simulated.trial.status, 'blocked')
})
```

- [ ] **2. Run** `node --test test/selection/installed.test.js`. Expect the missing installed example.
- [ ] **3. Exercise the installed commands** in `test/selection/workflow.js`. Pack and install offline in a temporary directory with a separate working corpus, temporary home and unusable profile. Use the actual CLI for every stage of the worked work-configuration example. Verify work manifests before generating synthetic returns. Label all evidence synthetic, including fixtures exercising the operational classification. Run a simulated-provenance control and verify no adoption. Keep the synthetic agents and test data out of shipped files. In the simulated fixture stop after the blocked report and the failed adoption attempt. Verify that the failed request leaves the original history intact.
- [ ] **4. Measure the same installed review** in `scripts/selection-example.js`. Time fixture generation separately from review including process startup and output capture. Record platform, Node version, elapsed times, bytes, attempts, families and outcomes. Add an in-process generated schedule of 200 repetitions over three cases and two configurations, 1,200 planned benchmark starts. Increase each benchmark commission to 400 attempts, the parent grant to at least 400 per commission and the selection limit to 1,240 in that fixture before sealing. Measure a pending review with no benchmark returns and label it as such. Do not claim 1,200 completed runs or a performance guarantee.
- [ ] **5. Document operation** in `docs/selection.md`, `README.md` and `AGENTS.md`. Give copyable examples of the five CLI forms, strict declarations, index maintenance, time boundaries, approval and mandate limits, sample isolation, neutral files, mixed and missing evidence, incident format, challenge targets, replay and protective decisions. Explain why the historical Ledger case cannot qualify, why the trial may overturn local expectations, what a scoped preference means and which operations still need separate approval. Preserve the service-only path for Statement evidence. Ensure README links work from npm.
- [ ] **6. Verify on Node 20 on macOS and Linux** from the implementation worktree. Use the project's existing Linux verification environment when available. Run the following on each host with dependencies and an offline npm cache. Expect the complete suite green, previously shipped examples unchanged and a clean whitespace check. Record measured results in the guide and disclose any unavailable host.

```sh
set -eu
node --version
npm test
(
  root=$(mktemp -d)
  trap 'rm -rf "$root"' EXIT
  archive=$(npm pack --offline --ignore-scripts --silent --pack-destination "$root")
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$root/install" "$root/$archive"
  node scripts/selection-example.js "$root/install/node_modules/.bin/chth-ctx"
)
git diff --check
```

- [ ] **7. Commit** `git add -- test/selection/installed.test.js test/selection/workflow.js scripts/selection-example.js docs/selection.md README.md AGENTS.md && git commit -m "Demonstrate scoped promotion and reversal with the installed CLI"`.

## Whole-branch review

Read the [six acceptance items](../specs/2026-12-15-selection-and-promotion-design.md#acceptance) against the entire implementation diff. Trace a work choice and an evaluator choice from panel approval to actual downstream use, then reproduce a decision after a later challenge. Verify each authority boundary, the cumulative budget, exact registration order, freshness, raw adverse evidence, independence, one vote per family and recovery without a usable fallback. Check CLI packaging and confirm no network, live installation changes or automatic action. After fixes repeat affected tests, `npm test` and `git diff --check`. Report evidence, limitations and branch state before integration.
