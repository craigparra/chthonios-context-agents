# Phase 2.3 — Versioned Scorecards Implementation Plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Let agents turn expert guidance into versioned requirements, reassess a completed trial and test a recorded expectation against later use.

**Architecture** — Add `chth-ctx scorecard define`, `assess` and `review`. Bind cards and assessments to immutable portions of a portable review. Derive an ordinary challengeable finding from each assessment, then verify and replay it before looking at later evidence.

**Tech stack** — Node 20, ECMAScript modules, Node built-ins, existing Zod 4 and `node:test`.

**Spec** — [Approved Phase 2.3 design](../specs/2026-12-14-scorecards-design.md). Read alongside the [review format](../../review-goal.md) and [trial records](../../trial.md).

## Global constraints

- Run offline under Node 20 on macOS and Linux from outside a checkout. Work only in `chthonios-context-agents`. No new dependencies, profile lookup, service access, graph changes, live writes, model execution or publishing.
- Use explicit local paths. Keep the private review and answers outside the performer's work. Never search for `chthonios-context-bench`, execute supplied content or evaluate Statement evidence locally.
- Preserve `chthonios-review/1`, trial formats, earlier reports and existing fixtures. Use the panel's guidance. Only agents author and apply cards. No score grants authority, proves causation, ranks candidates or promotes a variant.
- Follow Phase 2.2 conventions for strict versioned JSON, deterministic hashing, regular files, disjoint fresh destinations, atomic publication, JSON output and exit codes. Use UTC instants, full lowercase SHA-256, exact original history bytes and explicit record boundaries. Moving the directory changes no identities.
- Keep execution result, authority, uncertainty, conflicting evidence and subsequent outcomes distinct. No new graph vocabulary, aggregate statistics, experimental scheduling or selection policy.
- Use Node 20 for every verification step. Where necessary prefix `node` or `npm` commands with `npm exec --offline --yes --package=node@20 --`. Stage and commit only the listed paths in the implementation worktree.

## Review focus

1. A late card can share a cutoff with an earlier card. Rebuild evidence from the selected bytes even when subsequent observations are already in the issue history. Test in Task 3.
2. A passing sample accompanied by zero exposure or the wrong unit must leave a gap. An excluded self-report must have no effect. Test in Task 2.
3. A review ending without a newline gains a separator on append. Verify the original length even with non-ASCII text, sparse positions and a later extension. Test in Tasks 1 and 4.
4. An old consumer can report after the prediction. Only a consumer starting strictly after the finding can test it, even when times tie. Test in Task 5.
5. Two locally valid runs can disagree about bytes for a reference absent from one run's index. Check reported use against the union of bindings. Test in Task 4.

---

## File map

| Task | Files under `src/scorecard/` unless stated | Responsibility |
|---|---|---|
| 1 | `protocol.js`, `history.js`, `card.js` | Strict declarations, historical terms, revision identity and publication |
| 2 | `criteria.js` | Typed measurements, judgements, exclusions, gaps and requirement summaries |
| 3 | `assess.js`, `finding.js` | Evidence cutoff, execution binding, sealed assessment and successor history |
| 4 | `replay.js`, existing `src/trial/bindings.js` and `src/trial/compare.js` | Verify supplied records and cross-run consistency |
| 5 | `follow.js` | Attribution, eligibility and independent downstream tests |
| 6 | `review.js` | Compare revisions or collect the applications of one card, including disputes |
| 7 | `src/commands/scorecard.js`, `bin/cli.js`, guides and package tests | Installed coordinator workflow |

Mirror tests in `test/scorecard/`. Use `test/scorecard/fixtures.js` for shared builders, with fresh directories per test and cleanup through `t.after`. No work on import.

## Shared contracts

Use strict objects, nonblank well-formed text, finite numbers, positive safe integer positions and revisions, and `z.iso.datetime()` with `timeKey` from `src/review/corpus.js`. Preserve text exactly, including rubric whitespace. Treat signed zero as zero throughout sealing and replay. Below, `?` marks an optional field.

- **Definition** — `{format:"chthonios-scorecard-definition/1",family,corpus,goal,author,at,reason,criteria,expectation?}`. Each criterion is `{key,question,guidance,reason,required,test}` with a boolean `required`. Preserve order and unique keys. At least one must be required.
- **Tests** — `{kind:"value",measure,unit,op,target,exposure?}`, `{kind:"proportion",measure,unit,op,target}`, `{kind:"judgement",rubric,unit,target}` or `{kind:"resource",measure,unit,op,target}`. Use inclusive `min` and `max` for numeric bounds. Also allow `eq` for observed numbers, booleans and strings. Proportion targets are in [0,1]. Exposure is an optional boolean for numeric values. Judgement targets are boolean. Only a judgement uses the reserved `judgement/` measure prefix.
- **Expectation** — `{output,goal,test,when?}`. Use an observed value or proportion for `test`. Optional `when` is `{measure,unit}`, a distinct boolean measure tested for true. The output name will be paired with the assessed trial ID.
- **Request** — `{format:"chthonios-scorecard-request/1",trial,through,id,actor,at,reason,uncertainty,proposal}`. The caller supplies a fresh finding ID. No caller overrides for observations, results, execution identity or history bindings.
- **Card** — `{format:"chthonios-scorecard/1",definition,revision,parent,prefix,terms,rubrics,digest}`. Parent is a digest or null. Terms contain the selected goal, ancestors and directive at definition. Rubrics are ordered `{key,measure}` rows.
- **Assessment** — `{format:"chthonios-assessment/1",card,request,evidence,issue,retrospective,trial,execution,overlaps,criteria,summary,supports,refutes,prediction,digest}`. Embed the complete sealed card. The three bindings are `card.prefix`, `evidence` and `issue`, each `{pos,length,sha256}`. Execution is null or a verified run projection including its digest. Designate the sealed records as `Card` and `Assessment` below.
- **Existing interfaces** — `historyOf(bytes)` returns a promise of a `Snapshot` with `bytes,history,mandates,trials,prefix`. `openRun(dir)` returns a promise of a `Run` with `dir,execution,snapshot,digest`. Use `src/trial/storage.js` for reads, `jsonBytes`, `seal`, `unseal` and `writeFresh`. No user ID becomes a file name or an object property used for lookup.

Test snippets below show the required assertions. Set up the named inputs inside each test using the fixtures described in its first step.

### Task 1 — Define and verify portable revisions

**Files** — Create `src/scorecard/{protocol,history,card}.js` and `test/scorecard/{fixtures,card.test}.js`.

**Interfaces** — Export `definitionSchema`, `requestSchema` and `measureOf(test) -> string` from protocol. History exports async `through(snapshot,pos) -> Snapshot`, `bound(snapshot,prefix) -> Snapshot` and synchronous `publish(out,review,inputs,files) -> void`. Card exports async `define({review,definition,from?,out}) -> Card` and `verifyCard(card,snapshot) -> Card`. File arguments are paths, `from` and `out` are directories.

- [ ] **1. Write the failing card tests.** Use `lines()` from `test/review/helpers.js` for historical S1 after S2 and D2. Exercise an ineffective revision, mismatched corpus or family, undeclared or non-agent author, backdating, bad operators, bogus condition, reserved measures, duplicate keys, all diagnostics, unknown fields and invalid request shapes. Use a copy with sparse positions, UTF-8 text and no final LF. Check a changed byte, forged terms with a fresh seal, sibling forks, a redesigned rubric and relocation.

```js
test('a superseded goal keeps its original guidance', async () => {
  assert.equal(card.terms.directive.id, 'D1')
  assert.equal(card.terms.goal.id, 'S1')
  assert.equal(card.terms.goal.state, 'superseded')
  assert.deepEqual([next.revision, next.parent], [2, card.digest])
  assert.notEqual(next.digest, fork.digest)
  assert.equal(next.rubrics[0].measure, 'judgement/' + sha256(Buffer.from(rubric)))
  assert.deepEqual((await bound(extended, original.prefix)).bytes, original.bytes)
  await assert.rejects(verifyCard(forgedTerms, extended))
})
```

- [ ] **2. Run** `node --test test/scorecard/card.test.js`. Expect missing scorecard modules.
- [ ] **3. Implement protocol.** Use strict nested Zod schemas for the shared contracts. Derive the judgement name with `sha256` from `src/kit/version.js`. Reject invalid operator and target combinations before reading a run.
- [ ] **4. Implement history.** Locate a cutoff by actual entry position, then slice the original bytes through its newline if present. For an existing binding use `verifyPrefix` and the recorded byte length, including when no LF was present. Parse each slice with `historyOf`. For publication pass the source files and all supplied directories to `writeFresh`. Protect the containing run or assessment when its `review.jsonl` was supplied, following `src/trial/record.js`.
- [ ] **5. Implement card creation and reuse.** Derive terms using `reviewGoal` on the definition prefix, retaining `requiresJudgement` and the original directive, including when the goal itself is a directive. Resolve the optional consuming revision there too. Check author, times, and parent identity against the verified prior card at definition. Seal revision 1 with null parent or increment safely with the parent's digest. Write only `card.json`. On reuse unseal, validate the parent and revision shape, recompute terms and rubric names at the bound prefix and compare the complete canonical record. No ancestor directory is needed after creation.
- [ ] **6. Rerun** `node --test test/scorecard/card.test.js`. Expect all tests passing, with unchanged source bytes.
- [ ] **7. Commit** `git add -- src/scorecard/{protocol,history,card}.js test/scorecard/{fixtures,card.test}.js && git commit -m "feat(scorecard): define portable revisions bound to historical guidance"`.

### Task 2 — Evaluate requirements without hiding missing evidence

**Files** — Create `src/scorecard/criteria.js` and `test/scorecard/criteria.test.js`. Extend `test/scorecard/fixtures.js` for observations.

**Interfaces** — Import `measureOf` and `observationTrial(entry,byId)`. Export `check(test,context) -> {status,rows}` and `evaluate(criteria,context) -> {criteria,summary,supports,refutes}`. Context is `{snapshot,trial,assessor,measurements,exclude}` with trial and assessor IDs, an array of run measurements or null and a Set of additional excluded participant IDs. Rows are `{record,decision,reason}` with the original observation or measurement and `pass|fail|gap|excluded`. Results are ordered `{key,required,status,rows}`.

- [ ] **1. Write failing tests.** Include direct start, finish and explicit trial references, misleading source-only links and sibling trials. Cover exact string and boolean equality, numeric boundaries, mixed units, duplicate evidence, invalid ratios, cost zero versus absence, opposing results, exclusions and a diagnostic that cannot offset failure. For judgements test agent identity, missing and cross-trial citations, a valid counterexample and an obsolete rubric.

```js
test('eligibility precedes measurement and required criteria control the summary', () => {
  assert.equal(check(count, passAndWrongUnit).status, 'unknown')
  assert.equal(check(count, passAndZeroExposure).status, 'unknown')
  assert.equal(check(count, passAndPerformerMiss).status, 'met')
  assert.equal(check(count, passAndIndependentMiss).status, 'contested')
  assert.equal(check(count, missAndGap).status, 'missed')
  assert.equal(check(judgement, noCitation).status, 'unknown')
  assert.equal(check(cost, zeroCost).status, 'met')
  assert.equal(evaluate(requirements, cheapButWrong).summary, 'missed')
})
```

- [ ] **2. Run** `node --test test/scorecard/criteria.test.js`. Expect missing `criteria.js`.
- [ ] **3. Implement `check`.** Select all direct observations by resolved trial, exact goal and measure. Select resources only from reported measurements. Exclude the panel, performer and context exclusions for observations. Judgements also require an agent distinct from the assessor, at least one cited observation and every citation direct to this trial. Retain raw evidence and the reason for each exclusion or gap. Require a positive denominator for exposure and for proportions. For proportions also require a numeric numerator in [0,denominator]. Test valid values without coercion, pooling or unit conversion.
- [ ] **4. Implement `evaluate`.** In a criterion resolve pass plus fail to `contested`, otherwise any fail to `missed`, no pass or any gap to `unknown`, otherwise `met`. Across requirements use `missed`, `contested`, `unknown`, `met` in that precedence. Collect distinct passing and failing required observation IDs separately in history order. Preserve both sides of disagreements. Never invent resource IDs.
- [ ] **5. Run** `node --test test/scorecard/criteria.test.js`. Expect every case passing.
- [ ] **6. Commit** `git add -- src/scorecard/criteria.js test/scorecard/{criteria.test,fixtures}.js && git commit -m "feat(scorecard): retain independent evidence and resolve required criteria"`.

### Task 3 — Assess once and append a challengeable finding

**Files** — Create `src/scorecard/{assess,finding}.js` and `test/scorecard/assess.test.js`. Extend `test/scorecard/fixtures.js` for the two-card workflow.

**Interfaces** — Use `verifyCard`, `through`, `evaluate` and `publish`. Export async `buildAssessment(issue,card,request,run) -> Assessment` using an issue Snapshot and verified Run or null, and `assess({review,card,request,run?,out}) -> Assessment` using file and directory paths. Finding exports `findingFor(assessment) -> Finding`, `methodDigests(method) -> {card,assessment} | null` and async `successor(issue,assessment) -> Snapshot`.

- [ ] **1. Write failing tests.** Use `completedPair(t)` from `test/trial/fixtures.js`, author `integration`, assessor `analyst-b` and observer `checker`. This leaves `reviewer` available to resolve a challenge. Card 1 checks `false-positives` in `consumers` equal to 0 with exposure required. Card 2 adds `missed-readers` under the same rules. Issue both against B1 through 33 in sequence. Extend a copy with an independent count of zero missed readers among one reader and assess again. Assess A1 through 30 using the same definitions and the appropriate run. In a separate synthetic trial record an empty answer, zero false positives among two and one missed reader among one. Test a challenge via `reviewGoal`, review-only mode, actor overlaps, self-assessment, bad finish, wrong run, failed and outside attempts, reused IDs, backdating and exhausted positions.

```js
test('a new rule and a new observation are distinguishable', async () => {
  assert.deepEqual([aFirst.summary, aSecond.summary], ['missed', 'missed'])
  assert.deepEqual([first.summary, second.summary, third.summary], ['met', 'unknown', 'met'])
  assert.deepEqual(first.evidence, second.evidence)
  assert.equal(second.retrospective, true)
  assert.notDeepEqual(second.evidence, third.evidence)
  assert.deepEqual([emptyFirst.summary, emptySecond.summary], ['met', 'missed'])
  assert.equal((await buildAssessment(later, card2, oldCutoff, runB)).summary, 'unknown')
  assert.deepEqual(findingFor(first).supports, ['obs-B1'])
  assert.equal(report.openQuestions.some(q => q.target === first.request.id), true)
})
```

- [ ] **2. Run** `node --test test/scorecard/assess.test.js`. Expect missing assessment modules.
- [ ] **3. Build the assessment.** Validate the whole issue snapshot, card and request. Require a fresh ID, agent distinct from the performer, time at or after both the latest issue-history entry and the card definition, and a safe next position. Select a trial finished by `through` on the card's exact goal. Store its Phase 2.1 trial projection. Use only the evidence snapshot for `evaluate`. Mark `retrospective` when `through < issue.prefix.pos`. Record assessor overlap with the author and observations by ID.
- [ ] **4. Bind any execution.** Load via `openRun`. Match corpus, start, finish and execution prefix to the evidence history and verify the run's entire review against the issue history. Retain `digest,authority,outputs,use,gaps`, reported settings, reporter and measurements, keeping missing measurements null. An absent run stays null. Preserve the trial's authority separately when the run knows more. For `prediction` use `{status,expectation}` with status `none`, `requirements-unmet`, `output-missing` or `issued` in that decision order and the declared expectation or null. Seal the result before creating a finding.
- [ ] **5. Derive and append the finding.** Use method `scorecard/1/<card digest>/<assessment digest>` with exact full digest matching. Project request identity, time, reason, actor and trial target, summary, requirements and any issued prediction, evidence lists, unresolved checks, assessor uncertainty and proposed follow-up. Append a separator only if necessary then `jsonBytes(finding)`. Validate via `historyOf` before publishing `assessment.json` and `review.jsonl` together. Neither the successor nor the derived finding participates in its own digest.
- [ ] **6. Run** `node --test test/scorecard/*.test.js test/review/*.test.js`. Expect all green and earlier reports unchanged.
- [ ] **7. Commit** `git add -- src/scorecard/{assess,finding}.js test/scorecard/{assess.test,fixtures}.js && git commit -m "feat(scorecard): assess a fixed history and issue a challengeable finding"`.

### Task 4 — Replay and verify the supplied records

**Files** — Create `src/scorecard/replay.js` and `test/scorecard/replay.test.js`. Modify `src/trial/{bindings,compare}.js`.

**Interfaces** — Export async `replay(accepted,assessmentDirs,runDirs) -> Application[]`. The accepted input is a Snapshot, the directory arguments are arrays of paths. Each Application contains `{assessment,finding}` verified and ordered by finding position. Extract `checkedInputs(execution,hashes) -> array | null` into trial bindings. It consumes a Map from `refKey` to digest and returns checked reported inputs.

- [ ] **1. Write failing tests.** Reopen the two assessments after moving them and appending a challenge. Use a multibyte history without final LF. Change an early byte, a stored term, a score with a recomputed seal, a finding with the same method and an output file independently. Test wrong or surplus runs, two different verified executions with identical start and finish, conflicting inherited references and a previously unbound reported digest contradicted by a second run. Reuse the cross-run cases from `test/trial/compare.test.js`.

```js
test('replay checks the issued finding and every run binding', async () => {
  const applications = await replay(latest, [secondDir, firstDir], [b])
  assert.deepEqual(applications.map(x => x.assessment.summary), ['met', 'unknown'])
  await assert.rejects(replay(changedFinding, [firstDir], [b]))
  await assert.rejects(replay(latest, [firstDir], []))
  await assert.rejects(replay(latest, [firstDir], [b, b]))
  await assert.rejects(replay(conflict.history, conflict.dirs, conflict.runs))
})
```

- [ ] **2. Run** `node --test test/scorecard/replay.test.js`. Expect missing `replay.js`.
- [ ] **3. Share the Phase 2.2 reported-input check.** Move the digest check in `reported` to `checkedInputs`, preserving `reportedInputs` exclusions and null input handling. Use it in `compare` and in replay after folding every execution index with `mergeIndex`. Keep trial comparison output unchanged.
- [ ] **4. Verify the input set.** Unseal every assessment and verify each supplied run once. Match exactly one run per distinct referenced digest. Reject duplicate finding IDs, conflicting digests for a trial, and missing or extra runs. A review-only record must remain review-only even when a sibling supplies the run. Require each supplied history to agree with the accepted history at its bound prefix.
- [ ] **5. Reconstruct every application.** Recover the exact issue bytes with `bound`. Verify the attached successor through its finding and require it to be a prefix of the accepted history. Verify run review extensions against the accepted history. For replay of an originally shorter run history use its verified finish prefix and original execution. Rebuild via `buildAssessment` and `successor`. Compare complete canonical assessment bytes and exact successor prefix including the finding. Reject a rewritten finding even with matching IDs. Later records stay outside this reconstruction.
- [ ] **6. Run** `node --test test/scorecard/*.test.js test/trial/*.test.js`. Expect all tests passing including existing cross-run diagnostics.
- [ ] **7. Commit** `git add -- src/scorecard/replay.js test/scorecard/replay.test.js src/trial/{bindings,compare}.js && git commit -m "feat(scorecard): replay assessments and verify shared execution bindings"`.

### Task 5 — Test predictions against subsequent use

**Files** — Create `src/scorecard/follow.js` and `test/scorecard/follow.test.js`. Extend `test/scorecard/fixtures.js` with a separate history.

**Interfaces** — Export `follow(snapshot,application) -> {status,uses,unknownInputs}`. Use the accepted Snapshot and an Application from replay. Consume `producers(trials,trialId)`, `check` and the recorded prediction. Each use retains `trial,goal,inputs,producers,unknown,timing,condition,outcome,verdict`. Condition and outcome keep the check rows. Unknown inputs list candidate trials with unresolved provenance, separately from proven uses.

- [ ] **1. Write failing tests.** Start a synthetic copy of orders through 9. Use author `analyst-b`, assessor `reviewer`, observer `checker` and consumer `analyst-a`. Define the card for `TA` on `S1` using `subscriptions-found` proportion at least 1. Predict zero `false-positives` with exposure on `I1` for `TA/graph`. Commission and start the early consumer before issuing the finding through 9. Append its result afterwards. Add fresh commissions and starts, including a later start at the finding's timestamp, two paths reaching the same consumer, an unrelated same-name output, null inputs and an unused output. Test a partial consumer, observer conflicts, false, absent and disputed conditions, mixed outcomes and no prediction.

```js
test('only eligible future use tests a prediction', () => {
  const report = follow(latest, issued)
  const use = id => report.uses.find(row => row.trial === id)
  assert.equal(use('early').timing, 'prior')
  assert.equal(use('early').verdict, 'unresolved')
  assert.equal(use('later-A').verdict, 'contradicts')
  assert.equal(use('later-B').verdict, 'supports')
  assert.equal(use('unchecked').verdict, 'unresolved')
  assert.equal(use('wrong-scope').verdict, 'outside')
  assert.equal(report.uses.filter(row => row.trial === 'diamond').length, 1)
  assert.equal(use('unrelated'), undefined)
})
```

- [ ] **2. Run** `node --test test/scorecard/follow.test.js`. Expect missing `follow.js`.
- [ ] **3. Trace exact consumption.** For an issued prediction visit other trials of the exact consuming goal in start order. Keep a use once when its transitive producers contain both the assessed trial ID and output name. Preserve unknown paths independently. Leave a non-issued prediction's status and empty results explicit. Never infer use from permission, a matching name or the observation source.
- [ ] **4. Classify each use.** Mark `subsequent` only when the start position exceeds the finding position. Use the consumer as context for `check`, excluding both performers, panel, card author and assessor. Require an independent observer for both the optional condition and outcome. Keep raw records and exclusions. For subsequent completed uses, a definite false condition gives `outside`, unknown or disputed applicability gives `unresolved`. With no condition or a true condition map met to `supports` and missed to `contradicts`. Prior, unfinished, unknown and contested cases stay `unresolved`. Preserve disagreements across uses individually.
- [ ] **5. Run** `node --test test/scorecard/follow.test.js`. Expect all green with no change to the sealed assessment.
- [ ] **6. Commit** `git add -- src/scorecard/follow.js test/scorecard/{follow.test,fixtures}.js && git commit -m "feat(scorecard): follow recorded expectations into independent later use"`.

### Task 6 — Compare assessments and disclose missing applications

**Files** — Create `src/scorecard/review.js` and `test/scorecard/review.test.js`.

**Interfaces** — Export async `review({review,assessments,runs=[]}) -> {corpus,cutoff,view,applications,changes,unverified}`. Arguments name the accepted history and arrays of directories. Use `replay`, `follow`, `methodDigests` and `challenges(history,mandates,trials)`. Each verified application adds `disputes` and `followUp`. Unverified entries contain only `id,pos,card` from the accepted history.

- [ ] **1. Write failing tests.** For `sameTrial` use the two original B1 assessments and the third after new evidence. Test a review-only B1 assessment and a change of judge separately. Compare A1 and B1 under one card. Withhold one assessment. Include a challenge by `checker`, a response and a resolution by `reviewer` after issue, an unrelated finding whose method merely contains a digest, an incompatible selection and forks with equal revision numbers.

```js
test('changing the rule differs from learning a fact', async () => {
  const r = await review(sameTrial)
  assert.equal(r.view, 'trial')
  assert.deepEqual(r.changes.map(c => c.sameEvidence), [true, false])
  assert.equal(r.changes[0].criteria.find(c => c.key === 'missed-readers').before, 'absent')
  assert.equal(r.applications[0].disputes[0].status, 'upheld')
  assert.equal((await review(acrossTrials)).view, 'card')
  assert.deepEqual((await review(partial)).unverified.map(f => f.id), ['withheld'])
  await assert.rejects(review(unrelated))
})
```

- [ ] **2. Run** `node --test test/scorecard/review.test.js`. Expect missing `review.js`.
- [ ] **3. Build the report.** Validate the latest accepted review and replay all supplied assessments. Require at least one. Choose `trial` when all trial IDs agree, including a single application, otherwise `card` when all card digests agree. Reject other selections. Attach disputes targeting each finding, their response and resolution records, and `follow` results. Keep findings in position order.
- [ ] **4. Compare adjacent applications in trial view.** Use ordered union of criterion keys, showing `absent` separately from `unknown`. Include changes in test definitions, requirements, results, observation IDs, judge actors, assessor, history bindings and execution. Set `sameEvidence` only for matching full evidence prefixes and equal execution digests, including two review-only bindings. Report no cross-trial deltas in card view. In both views list omitted finding IDs for supplied card digests by strict method parsing. Never count those as verified, claim completeness or infer a winner.
- [ ] **5. Run** `node --test test/scorecard/*.test.js`. Expect deterministic output for permuted directory arguments, unchanged findings and both views green.
- [ ] **6. Commit** `git add -- src/scorecard/review.js test/scorecard/review.test.js && git commit -m "feat(scorecard): compare reassessments and review applications by card"`.

### Task 7 — Ship the installed CLI and worked example

**Files** — Create `src/commands/scorecard.js`, `test/commands/scorecard.test.js` and `docs/scorecard.md`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`, `README.md`, `AGENTS.md`, `docs/review-goal.md` and `docs/trial.md`.

**Interfaces** — Export `run(argv) -> Promise<number>` following `src/commands/trial.js`. Dispatch to `define`, `assess` and `review` with the exact arguments below.

```sh
chth-ctx scorecard define REVIEW DEFINITION --out CARD [--from CARD]
chth-ctx scorecard assess REVIEW CARD REQUEST --out ASSESSMENT [--run RUN]
chth-ctx scorecard review REVIEW ASSESSMENT... [--run RUN]...
```

- [ ] **1. Write failing subprocess and archive tests.** Use the offline packing pattern in `test/commands/trial.test.js` with a temporary home, broken profile, spaces and non-ASCII paths. Exercise help, unknown verbs and flags, missing, empty, repeated and misplaced arguments, private text in errors, symlinks, an existing destination, an output inside a supplied run or assessment, tampered files, valid failures and long JSON output. Run the two-card example outside the checkout and verify a challenge via `review-goal`. List all runtime files in the pack test and reject shipped `card.json` or `assessment.json`.

```js
test('an installed coordinator can reassess without rerunning an agent', () => {
  assert.equal(defined.status, 0, defined.stderr)
  assert.equal(JSON.parse(first.stdout).summary, 'met')
  assert.equal(JSON.parse(second.stdout).summary, 'unknown')
  assert.equal(packedReview.stdout, relocatedReview.stdout)
  assert.equal(JSON.parse(packedReview.stdout).changes[0].sameEvidence, true)
  assert.equal(badArgs.status, 2)
  assert.equal(badData.status, 1)
  assert.equal(badData.stdout, '')
  assert.doesNotMatch(badData.stderr, /PRIVATE/)
})
```

- [ ] **2. Run** `node --test test/commands/scorecard.test.js test/cli.test.js test/pack.test.js`. Expect missing registration and archive entries.
- [ ] **3. Register and dispatch.** Use `node:util` argument parsing. Require exactly one `--out` for each writer. Only define accepts one optional `--from`. Only review accepts repeated `--run`. Help exits 0 before reads, usage exits 2, invalid records or I/O exit 1 with bounded diagnostics on stderr and no partial stdout. Successful work, including missed or contested requirements, exits 0 with one newline-terminated JSON object. Define returns `family,revision,digest,rubrics`. Assess returns `trial,id,digest,summary,prediction` using trial and finding IDs. Review emits the complete Task 6 report.
- [ ] **4. Document and exercise the workflow.** Include a self-contained scratch example using a declared author, assessor and checker, the same B1 evidence, both cards, a challenge, a later count and reassessment. Explain the empty answer, rubric naming and citations, recorded use versus prediction, role restrictions, omitted applications, trusted digests, versioned shapes and exit codes. Link the guides both ways and use a repository URL for the packaged README. Update the offline rules and command inventory.
- [ ] **5. Verify** `node --test test/commands/scorecard.test.js test/cli.test.js test/pack.test.js`, `npm test`, `npm pack --offline --dry-run --json --ignore-scripts` and `git diff --check` under Node 20. Run the guide against a temporary unpacked package. Expect all green, the planned results after relocation, no private materials in the archive and unchanged original historical reports.
- [ ] **6. Commit** `git add -- src/commands/scorecard.js test/commands/scorecard.test.js docs/scorecard.md bin/cli.js test/cli.test.js test/pack.test.js README.md AGENTS.md docs/review-goal.md docs/trial.md && git commit -m "feat(cli): define assess and review portable scorecards"`.

Review the whole branch against the approved design before integration. Leave real evaluations, publication, statistical benchmarking and promotion to separate decisions.
