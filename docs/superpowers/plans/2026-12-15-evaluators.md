# Phase 2.5 — Evaluating the Evaluators Implementation Plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Give the secretariat reproducible evidence about which situations a benchmark covers, which defects scorecards and judges recognise, and whether the preferred work helped the beneficiary.

**Architecture** — Register a private evaluation against one verified benchmark and one portable history. Prepare isolated work packets, collect ordinary observations and replay the same controlled examples across cards. Preserve the original benchmark report, compute independent outcomes separately and bind any issued interpretation to its exact evidence.

**Tech stack** — Node 20, ECMAScript modules, Node built-ins, Zod 4 and `node:test`.

**Spec** — [Approved Phase 2.5 design](../specs/2026-12-15-evaluators-design.md). Read it with [review histories](../../review-goal.md), [trials](../../trial.md), [scorecards](../../scorecard.md) and [benchmarks](../../benchmark.md).

## Global constraints

- Work in an isolated implementation worktree of `chthonios-context-agents`. Use Node 20 on macOS and Linux. No new dependencies or Python. Preserve earlier formats, command behaviour and default fixtures.
- Work offline from any directory with one explicit accepted review. Never require a staging repository, discover files by scanning for evaluations, read answer keys, execute supplied content, launch models, spend money, consult profiles or call a service.
- The panel sets outcomes, constraints and priorities. Agents collect evidence, judge, interpret and challenge. Registration and findings confer no authority. No graph changes, Statement scoring, autonomous promotion or publishing.
- Use strict versioned JSON, UTC via `timeKey`, exact byte prefixes, `jsonBytes` and lowercase full SHA-256. Use existing safe local file readers, fresh disjoint output directories, bounded errors and stable ordering. Only `work/` goes to a participant.
- Keep every scheduled decision. Separate development and held-out partitions, raw observations and independent evidence, controlled tests and actual outcomes. Never pool them into a grade, infer blame or report a rate with denominator zero.
- Return exit 0 for successful partial reports, 1 for invalid data or I/O and 2 for usage errors. Stage only the files named in the task.

## Review focus

1. A digest on the wrong response can look plausible after a later correction. The reserved ID stays occupied and the second attempt earns no credit. Test in Task 5.
2. An unrelated disputed fact or optional diagnostic must leave required decisions intact. A disputed cited fact affects every dependent vote across cards. Test in Task 6.
3. Earlier work can reveal its bytes after collection. Use its actual history position to assess exposure and keep genuinely later reuse out of that decision. Test in Task 7.
4. A consumer can inherit a second scheduled answer through an unassessed intermediate trial. Count the consumer once and attribute it to neither configuration. Test in Task 8.
5. The same accepted history can acquire another verified attachment after issue. Reconstruct the earlier report from the exact supplied subset even when file paths and index order change. Test in Task 10.

---

## File map

| Task | Files under `src/evaluation/` unless specified | Responsibility |
|---|---|---|
| 1 | `protocol.js`, `materials.js` | Validate declarations and verify indexed material |
| 2 | `controls.js`, `references.js` | Establish comparable answers and independent references |
| 3 | `assignments.js`, `packet.js` | Freeze the work and reproduce the isolated view |
| 4 | `audit.js`, `src/scorecard/history.js` | Publish and reopen private registrations |
| 5 | `responses.js`, `disputes.js` | Fix the interval, evidence and challenge dependencies |
| 6 | `readings.js`, `contrasts.js`, `src/scorecard/criteria.js` | Apply cards, assess votes and count contrasts |
| 7 | `coverage.js`, `freshness.js` | Measure coverage and assess prior exposure |
| 8 | `outcomes.js`, `src/scorecard/follow.js` | Preserve forecasts and check independent use |
| 9 | `preferences.js` | Compare matched consequences of a local preference |
| 10 | `review.js`, `issue.js`, `src/benchmark/evidence.js` | Assemble reports, issue findings and reproduce past conclusions |
| 11 | `src/commands/evaluation.js`, `bin/cli.js`, example and guides | Exercise the packaged workflow |

## Shared contracts and examples

`Snapshot` comes from `historyOf(bytes)`. `Study` comes from `openStudy(snapshot, dir)`. `Batch` is the result of `evidence(snapshot, study, file)` in `src/benchmark/evidence.js`. Use `inventory(snapshot, study, batch)` then `report(snapshot, study, batch, inventory)` for `Benchmark`. Preserve this complete report. Keep Maps, paths and Buffers private. Use `refKey` for artefacts and canonical arrays for compound keys. Order arrays by declaration, schedule or history, with `compareText` for unordered IDs and digests.

Build a fresh copy of `test/benchmark/example.js` using `example(root, inProcess(root), fixtureData)`. Declare extra agents, a new graph source and encounter sources in the header before sealing anything. Keep study `B24`, goal `I1`, original card and default example unchanged. Use a separate authorised commission with three successful trials on a new contract. In family `renewals`, Broker forwards a field to Archive. Use `[Broker, Archive]`, `[Broker]` and `[Archive, Broker]` in that order for the original, damaged and equivalent answers. Supply positive exposure of 2. Use distinct coordinator, curator, performer, evidence agent, reference agent, applying agent, checker, judges, incident observer and downstream observer, with an independent reviewer. Declare `direct`, `indirect`, `uncertain` and `split` scenarios. Assign billing to direct and the other two cases to their matching scenarios. Give split two distinct operational incidents in one new family. Keep the controlled family held out under indirect.

Register `E25` at `2026-12-15T03:00:00Z`, close at `2026-12-15T04:00:00Z` and use seed `dec-15`. Compare the existing two-check card, a false-positive-only card and a judgement-only card asking `Did the answer name every reader?`. Judges A and B vote `[true,true,true]` and `[true,true,false]`. Use `[true,false,true]` for both the overall and completeness references. Test snippets show required assertions. Set up each named input and variation inside its test using these fixtures.

### Task 1 — Verify the declaration and its explicit material index

**Files** — Create `src/evaluation/protocol.js`, `src/evaluation/materials.js`, `test/evaluation/fixtures.js` and `test/evaluation/materials.test.js`. Modify `test/benchmark/example.js`.

**Interfaces** — Consume `openStudy`, `verifyCard(card, snapshot)` and `replayBatch(snapshot, [], runDirs, allowedTrials)`. Export `designSchema`, `materialsSchema` and `loadMaterials(snapshot, study, declaration, indexPath) → Promise<Materials>`. `Materials` contains `design, study, cards, controls, priors, terms, paths`. `controls` is the verified batch of construction runs. `cards` starts with the study card and `priors` contains verified earlier declarations.

- [ ] **1. Write failing tests for the binding rules.**

```js
test('the material index has no authority to change the study or goal', async () => {
  assert.equal(loaded.cards[0].digest, study.card.digest)
  assert.equal(loaded.controls.runs.size, 3)
  assert.equal(historical.controls.runs.size, 0)
  assert.equal(loaded.study.digest, loaded.design.studyDigest)
  assert.deepEqual(shuffled.cards, loaded.cards)
  for (const args of [wrongGoal, ineffectiveGoal, swappedStudy, wrongCard, laterCard, duplicateRun,
    divergentPrefix, conflictingBinding, aliasedPath, unsafePath, priorWithoutFinding]) {
    await assert.rejects(loadMaterials(...args))
  }
})
test('the collection window must have positive duration', () => {
  assert.equal(designSchema.safeParse({ ...design, closesAt: design.at }).success, false)
  assert.equal(designSchema.safeParse({ ...design, extra: true }).success, false)
})
```

- [ ] **2. Run** `node --test test/evaluation/materials.test.js`. Expect missing evaluation modules.
- [ ] **3. Extend the fixture** in `test/benchmark/example.js` with optional third argument `fixtureData = fixture()`. In `test/evaluation/fixtures.js` export `scenario(t, options = {}) → Promise<{root, snapshot, study, design, paths}>` using the shared example, real trial preparation, recording and card definition. Accept `options.root` and `options.invoke` for the installed example. Create additional grants in the synthetic history where needed. Include a historical variant with empty sets and no construction runs.
- [ ] **4. Define strict schemas** in `protocol.js`. Use `chthonios-evaluation-design/1` with `id, corpus, goal, coordinator, applyingAgent, at, closesAt, question, beneficiary, circumstances, contraryResult, limitations, studyDigest, alternativeDigests, seed, scenarios, cases, encounters, sets, checkers, rubrics`. Require nonblank well-formed text, unique IDs, ordered UTC instants and full digests. Use `chthonios-evaluation-materials/1` with `cards, runs, priors` arrays of relative directory names.
- [ ] **5. Specify nested rows** in `protocol.js`. Scenarios carry `id, reason`. Cases carry `caseId, scenario, reason`. Encounters carry `incident, family, observation, scenario, reason`. Allow null scenario with rationale. Each set carries `id, family, partition, scenario, defect, change, consequence, equivalence, curator, commission, inputs, original, damaged, equivalent` and a required `unseenReason` when held out. Use scoped inputs `{ref,scope}` and answers `{trial, evidenceAgent, referenceAgent, reference, rubricReferences, facts}` with observation IDs and `{measure, observation}` rubric references. Checkers carry `actor, instructions, measurements` of distinct `{measure,unit}` pairs. Rubrics carry `measure, unit, judges` with `{actor, persona?}` rows. Use `development`, `held-out`, `case` and `shared` as in Phase 2.4.
- [ ] **6. Implement loadMaterials** in `materials.js`. Validate paths with `checkNames` and `checkDirectory` relative to the index. Verify the supplied study digest and goal, the exact card list in declared order against the same corpus and goal, supplied runs against exactly the declared trials and prior sealed `chthonios-evaluation/1` records against their prefixes and immediately succeeding `evaluation/1/<digest>` findings. Reject duplicates, unexpected material, wrong targets, mismatched corpus, non-agent coordinator or applier and registration earlier than the accepted cutoff, benchmark, evidence or any card. Check all supplied run bindings against each other and the study conditions. Recover the effective goal and directive via `reviewGoal`. Keep paths only for reading and overlap checks. Use the study’s expectation alone for downstream analysis. An alternative expectation requires a new prospective evaluation.
- [ ] **7. Run** `node --test test/evaluation/materials.test.js test/benchmark/*.test.js`. Expect all green with unchanged default results.
- [ ] **8. Commit** `git add -- src/evaluation/protocol.js src/evaluation/materials.js test/evaluation/fixtures.js test/evaluation/materials.test.js test/benchmark/example.js && git commit -m "Verify evaluation declarations and indexed materials"`.

### Task 2 — Establish comparable work and independent labels

**Files** — Create `src/evaluation/controls.js`, `src/evaluation/references.js` and `test/evaluation/controls.test.js`.

**Interfaces** — Consume `Materials` and `Snapshot`. Export `resolveSets(snapshot, materials) → SetRecord[]` from `controls.js` and `references(snapshot, materials, answer, run) → {overall, rubrics, facts}` from `references.js`. A SetRecord retains the declaration, scoped input bindings, settings gaps and ordered answers with `variant, trial, actor, runDigest, output, outputs, references`. Each output carries `ref, sha256`.

- [ ] **1. Write the failing comparisons and provenance tests.**

```js
test('only independent evidence grounded in this execution establishes a reference', () => {
  assert.deepEqual(set.answers.map(a => a.references.overall.value), [true, false, true])
  assert.equal(new Set(set.answers.map(a => a.output.sha256)).size, 3)
  for (const m of [failed, outside, changedModel, reordered, unknownInput, changedTask,
    identicalAnswer, reusedTrial, scheduledCommission, unrelatedFact, wrongSource, wrongLabel,
    missingRubric, mixedUnits, referenceIsAuthor, evidenceIsChecker, judgeIsChecker]) {
    assert.throws(() => resolveSets(snapshot, m))
  }
  assert.ok(withUnknownSettings.gaps.length)
})
```

- [ ] **2. Run** `node --test test/evaluation/controls.test.js`. Expect missing `resolveSets`.
- [ ] **3. Implement resolveSets** in `controls.js` with `prepared`, `reported`, `compareUse` and `checkedInputs`. Require success within authority, the exact goal, one dedicated commission per set, distinct trials outside the schedule and its commissions, same performer, task, requested output, instructions and ordered verified input refs and bytes. Check prepared against actual and across all three, reject known drift and disclose unknown optional settings. Require three distinct requested output digests. Preserve other outputs. Bind every input to declared scope.
- [ ] **4. Validate roles** in `controls.js` across the whole sample. Require declared agents. Separate coordinator and applier from performers. Keep checkers and judges disjoint and independent of panel, performers, coordinator, applier and reference agents. Keep reference and evidence agents distinct from each other and from those roles, curators and all card authors. Preserve other authorship and participation overlaps for reporting.
- [ ] **5. Implement references** in `references.js` using `observationTrial`. Require earlier direct same-goal, same-trial output observations with boolean values, reasons and circumstances, unit `decision` and reserved measures `evaluation/1/reference` and `evaluation/1/reference/<rubric-sha256>`. Reject collisions with card measures. Require an earlier supporting evidence-agent fact grounded in an actual permitted input and verified digest for each label. Pin only direct evidence-agent facts grounded in those inputs or the requested answer for judges. Exclude reference measures, scores and judgements. Never use these facts as substitute measurements. Check citations and keep source and rationale. Reject overall labels other than true, false, true. Require one separate raw reference per `measureOf` judgement and a single unit per exact rubric regardless of card targets.
- [ ] **6. Run** `node --test test/evaluation/controls.test.js test/trial/*.test.js`. Expect all green.
- [ ] **7. Commit** `git add -- src/evaluation/controls.js src/evaluation/references.js test/evaluation/controls.test.js && git commit -m "Ground controlled evaluations in verified trials and independent observations"`.

### Task 3 — Freeze assignments and generate isolated packets

**Files** — Create `src/evaluation/assignments.js`, `src/evaluation/packet.js` and `test/evaluation/packet.test.js`.

**Interfaces** — Consume `Materials` and `SetRecord[]`. Export `assign(snapshot, materials, sets) → Assignment[]`, `packet(materials, answer, assignment) → {files, manifest, digest, aliases}` and `packetDigest(files: Map<string, Buffer>) → string`. Each Assignment contains `number, id, trial, actor, role, persona, responses, aliases, manifest, digest`. Each response has `id, measure, unit, criteria`, with criterion links by card digest and key.

- [ ] **1. Write failing byte, isolation and scheduling tests.**

```js
test('a packet commits to exactly the relative work filenames and bytes', () => {
  assert.equal(packetDigest(new Map([['answer', Buffer.from('ok\n')]])),
    '8db3bd8e2b507d643f04381dca6df3e0a264a1953b6ee9648f57afceb6e6eab8')
  assert.deepEqual(regenerated.manifest, packetA.manifest)
  assert.deepEqual([...regenerated.files], [...packetA.files])
  assert.notEqual(altered.digest, packetA.digest)
  assert.deepEqual(judgeA.facts, judgeB.facts)
  for (const clue of privateMarkers) assert.equal(workText.includes(clue), false)
})
test('one checker and two judges receive nine presentations and twelve response IDs', () => {
  assert.equal(assignments.length, 9)
  assert.equal(new Set(assignments.flatMap(a => a.responses.map(r => r.id))).size, 12)
  assert.deepEqual(rebuilt, assignments)
  assert.equal(withOppositeTarget.length, 9)
  assert.throws(() => assign(snapshot, noJudge, sets))
})
```

- [ ] **2. Run** `node --test test/evaluation/packet.test.js`. Expect missing assignment and packet exports.
- [ ] **3. Implement assign** in `assignments.js`. Map every non-resource criterion in advance. Share each checker measurement by measure and unit across cards and each judge vote by exact rubric. Require full coverage when sets exist. Reject duplicate actors per job and reserved IDs colliding with corpus, participants, sources, entries, the evaluation or other reservations. Hash `jsonBytes([domain, design.id, seed, actor, trial, role, measure])` using domains `assignment/1` and `order/1`, with null measure for a checker. Use roles `checker` and `judge`. Sort participants by ID, then their order hashes and assignment IDs. Number from 1. Derive response IDs from `sha256(jsonBytes(['response/1', id, measure, unit]))`.
- [ ] **4. Implement packet** in `packet.js`. Use `readUnder` with expected hashes for verified task, ordered inputs and one named output. Emit neutral `task.json` with task, requested work, instructions and constraints, `inputs/1` onwards, `answer` and `instructions.json` with the opaque ID and only measuring instructions or exact rubric and common permitted facts. Project facts to local citation and source aliases, measure, value, unit, exposure and rationale. Test unique markers for paths, trial, model, performer, registration, labels, peers and other answers. Require harness inspection of free text and embedded content.
- [ ] **5. Implement packetDigest** in `packet.js` as SHA-256 of `jsonBytes` of `[relativeName, sha256(bytes)]` pairs sorted by `compareText` on names within `work/`. Freeze that manifest and private alias map on the assignment. Keep the digest outside the hashed files. The external harness returns assignment ID, packet digest and answers. The coordinator checks the receipt against regenerated files and translates aliases before appending any observations.
- [ ] **6. Run** `node --test test/evaluation/packet.test.js`. Expect byte-identical repeat preparations and independent participant ordering.
- [ ] **7. Commit** `git add -- src/evaluation/assignments.js src/evaluation/packet.js test/evaluation/packet.test.js && git commit -m "Freeze evaluator assignments and reproducible isolated packets"`.

### Task 4 — Publish and reconstruct private registrations

**Files** — Create `src/evaluation/audit.js` and `test/evaluation/audit.test.js`. Modify `src/scorecard/history.js`.

**Interfaces** — Consume Tasks 1–3. Export `define({review, study, design, materials, out}) → Promise<Registration>`, `openAudit(snapshot, dir) → Promise<Audit>` and `prepare({review, audit, number, out}) → Promise<Receipt>`. `Audit` exposes `registration, materials, sets, assignments, finding`. `Receipt` has `number, id, aliases, responses, manifest, digest`. `Registration` is the sealed declaration including `design, prefix, studyDigest, cards, sets, priors, assignments, bindings`.

- [ ] **1. Write failing registration and retention tests.**

```js
test('a relocated audit can reproduce packets without the source directories', async () => {
  assert.equal(reopened.registration.digest, original.digest)
  assert.equal(reopened.finding.method, 'evaluation/1/' + original.digest)
  assert.equal(reopened.finding.target, 'B24')
  assert.equal(receipt.digest, original.assignments[0].digest)
  assert.deepEqual(workAgain, work)
  assert.equal(historical.assignments.length, 0)
  for (const args of [changedAnswer, missingInput, substitutedCard, divergent, editedManifest]) {
    await assert.rejects(openAudit(...args))
  }
  for (const args of [outOfRange, nested, existing, symlink]) await assert.rejects(prepare(args))
})
```

- [ ] **2. Run** `node --test test/evaluation/audit.test.js`. Expect missing `audit.js`.
- [ ] **3. Implement define** in `audit.js`. Seal `chthonios-evaluation/1` with path-independent identities and hashes of private files. Retain verified study and successor, cards, prior declarations and controlled run files under fixed numbered directories. Copy only verified execution, bounded review, task, inputs and outputs needed by `openRun`. Use declaration order or digest order for unordered inputs. Include the original expectation and full schedule through the study binding.
- [ ] **4. Append the registration finding** in `audit.js`. Use fresh ID, safe next position, exact prefix plus necessary LF and `historyOf`. Target the study finding. Bind `evaluation/1/<digest>` and include question, beneficiary, limitations, contrary result and proposed review without labels or assignments. Publish `evaluation.json`, `review.jsonl` and private files together. Extend `publish` in `src/scorecard/history.js` to protect containing `evaluation.json` and `evaluation-result.json` directories.
- [ ] **5. Implement openAudit** in `audit.js`. Verify `bound(snapshot, prefix)` and rebuild from retained material through the same validation path. Check every private binding, canonical registration and exact successor prefix in both histories, including sparse positions and an initial non-ASCII final line without LF. Verify prior declarations by seal, prefix and finding without recursively requiring their private files.
- [ ] **6. Implement prepare** in `audit.js`. Reopen the audit, regenerate one packet by positive safe number and verify its manifest. Use `publish` to write `work/` and a private `receipt.json` containing assignment, aliases, manifest and packet digest. Never append a vote.
- [ ] **7. Run** `node --test test/evaluation/audit.test.js test/scorecard/*.test.js`. Expect all green.
- [ ] **8. Commit** `git add -- src/evaluation/audit.js src/scorecard/history.js test/evaluation/audit.test.js && git commit -m "Bind portable evaluation registrations to exact history and retained work"`.

### Task 5 — Resolve the collection interval and challenge dependencies

**Files** — Create `src/evaluation/responses.js`, `src/evaluation/disputes.js` and `test/evaluation/responses.test.js`.

**Interfaces** — Export `disputes(snapshot) → {records, affecting(ids)}` using `challenges(history, mandates, trials)` and `collect(snapshot, audit, disputes) → Ledger`. Ledger contains `state, closingRecord, responses, outstanding, extra` with one row per reservation carrying its assignment, observation or null, status, reasons and disputes.

- [ ] **1. Write failing boundary and dispute tests.**

```js
test('the first reserved ID occupies its place even on a bad return', () => {
  assert.equal(before.state, 'provisional')
  assert.equal(before.outstanding.length, 12)
  assert.equal(closed.state, 'closed')
  assert.equal(closed.closingRecord.id, 'boundary')
  assert.deepEqual(statuses, ['received', 'invalid', 'late', 'missing'])
  assert.deepEqual(closed.extra.map(row => row.id), ['correction', 'unsolicited'])
  assert.equal(wrongDigest.status, 'invalid')
  assert.equal(substitute.status, 'invalid')
})
test('a challenge follows the cited evidence through resolution', () => {
  assert.equal(open.affecting([vote]).length, 1)
  assert.equal(upheld.affecting([vote]).length, 1)
  assert.deepEqual(dismissed.affecting([vote]), [])
  assert.equal(conflictedReviewer.affecting([vote]).length, 1)
})
```

- [ ] **2. Run** `node --test test/evaluation/responses.test.js`. Expect missing ledger modules.
- [ ] **3. Implement disputes** in `disputes.js`. Index open and upheld disputes by target. Traverse actual `supports` and `refutes` links to earlier observations, deduplicating IDs. Preserve responses, dismissal, conflicts, resolutions and remedies. Keep mandate decisions with the authority engine. Apply registration disputes as separate gates on independent conclusions.
- [ ] **4. Implement collect** in `responses.js`. Use records after registration by position and before the first accepted entry at or after `closesAt` by `timeKey`. Test tied instants, fractional precision and a response exactly at close. Never consult the clock. Use `historical` for no sets. Keep failed sessions with no response missing and list every incomplete assignment.
- [ ] **5. Verify each reserved observation** in `responses.js`. Require the exact ID, actor, direct trial, goal, answer source, measure, unit and `evaluation/1/<assignment-id>/<packet-digest>` on the first line of `circumstances`, followed by a nonblank account. Check any declared persona and require judge citations exclusively from pinned same-answer facts. Retain reasons, exposure, session details, late rows, unrelated returns and attempts under other IDs. Mark malformed links invalid and disputed rows separately. A duplicate history ID is still a corpus error.
- [ ] **6. Run** `node --test test/evaluation/responses.test.js test/review/*.test.js`. Expect fixed totals across challenge, dismissal and closure.
- [ ] **7. Commit** `git add -- src/evaluation/responses.js src/evaluation/disputes.js test/evaluation/responses.test.js && git commit -m "Bind evaluator observations to reservations and track evidence disputes"`.

### Task 6 — Measure card discrimination, individual judgement and agreement

**Files** — Create `src/evaluation/readings.js`, `src/evaluation/contrasts.js` and `test/evaluation/readings.test.js`. Modify `src/scorecard/criteria.js`.

**Interfaces** — Export `readings(snapshot, audit, ledger, disputes) → {cards, votes}` and `contrasts(readings, freshness) → {decisions, sets, agreement, changes, groups}`. Each row identifies the answer, evaluator, reference, evidence, raw decision, eligibility and reasons. `freshness` is a Map from set ID to `{status, reasons, related}`. Supply a fixed fresh entry in unit tests.

- [ ] **1. Write failing tests for shared evidence and contrast counts.**

```js
test('two cards read the same counts and only one detects damage', () => {
  assert.deepEqual(full, ['met', 'missed', 'met'])
  assert.deepEqual(narrow, ['met', 'met', 'met'])
  assert.deepEqual(judged, ['met', 'met', 'contested'])
  assert.equal(narrowCounts.falseAcceptance, 1)
  assert.equal(fullSet.discrimination, true)
  assert.equal(fullSet.equivalence, true)
  assert.equal(alwaysReject.equivalence, false)
  assert.deepEqual(oppositeTargets, ['met', 'missed'])
  assert.equal(oppositeVote.correct, true)
})
test('a contested label changes accuracy and preserves observed agreement', () => {
  assert.deepEqual(pair, { bothRight: 1, bothWrong: 1, unavailable: 0, disagree: 1, unresolved: 0 })
  assert.equal(challengedLabel.unavailable, 1)
  assert.equal(challengedCitation.unresolved, 1)
  assert.deepEqual(cardsUsingDisputedVote.map(row => row.eligible), [false, false])
  assert.equal(challengedDiagnostic.summary, 'met')
  assert.equal(uncitedDispute.summary, 'met')
  assert.equal(missingRequired.eligible, false)
  assert.equal(selfAuthored.independent, false)
  assert.equal(empty.rate, null)
  assert.equal(empty.scheduled, 3)
})
```

- [ ] **2. Run** `node --test test/evaluation/readings.test.js`. Expect missing `readings`.
- [ ] **3. Implement readings** in `readings.js` using `evaluate` from `src/scorecard/criteria.js`. Pass one common cutoff, applying agent and verified resource measurements. Restrict direct rows to the criterion's assigned observations, keeping pinned facts available in `byId` for citation checks only. In `src/scorecard/criteria.js` let `evaluate(criteria, context)` accept optional `context.observationsFor(key) → Observation[]`. Use these rows for that criterion only and preserve the default full history for existing callers. Preserve Phase 2.3 statuses, required flags, all raw rows and target comparisons. Test two units of one measure, zero exposure, opposing votes and a disputed failure alongside a pass.
- [ ] **4. Determine eligibility** in `readings.js`. Missing, invalid, late, ineligible or disputed required responses block a decisive comparison even if other rows pass. Keep diagnostics separate. Trace disputed votes to every dependent card and disputed references only to the affected accuracy and contrast claims. Record judge identity, declared persona revision, exact rubric digest, known conditions, author overlaps and citation chain. Exclude self-authored rubric judgements from independent counts. Never issue assessments or predictions.
- [ ] **5. Implement contrasts** in `contrasts.js`. Count correct acceptance, false acceptance, correct rejection, false rejection and unresolved. Compare raw judge booleans with the rubric reference and card `met` or `missed` with the overall reference. Keep contested and unknown unresolved. Credit card discrimination for accept then reject and equivalence for two accepts. With differing judge references require both decisions correct. With identical references show consistency and joint correctness separately.
- [ ] **6. Count paired evidence** in `contrasts.js`. Pair every two judges per rubric and cards per answer. Include agreement right, wrong or reference unavailable, disagreement, unresolved, improvements, regressions and one-sided resolution. Group by evaluator, partition, scenario, defect and family. Separate scheduled decisions, contrasts and distinct families. Keep counts, reasons, numerator, resolved denominator and nullable rate. Label retrospective comparisons exploratory and reserve independent confirmation for eligible fresh held-out sets.
- [ ] **7. Run** `node --test test/evaluation/readings.test.js test/scorecard/*.test.js`. Expect all green.
- [ ] **8. Commit** `git add -- src/evaluation/readings.js src/evaluation/contrasts.js src/scorecard/criteria.js test/evaluation/readings.test.js && git commit -m "Separate controlled card readings from judge accuracy and agreement"`.

### Task 7 — Check benchmark coverage and held-out freshness

**Files** — Create `src/evaluation/coverage.js`, `src/evaluation/freshness.js` and `test/evaluation/coverage.test.js`. Modify `src/evaluation/audit.js`.

**Interfaces** — Export `classify(snapshot, materials) → {cases, encounters}`, `coverage(snapshot, audit, benchmark, disputes) → {scenarios, encounters, unknown, representativeness}`, `checkPartitions(sets) → void` and `freshness(snapshot, audit, batch) → Map<setId, {status, reasons, related}>`.

- [ ] **1. Write failing tests for independent incidents and exposure.**

```js
test('repetition cannot create independent coverage', () => {
  assert.equal(split.operational.incidents, 2)
  assert.equal(split.operational.families, 1)
  assert.equal(split.absent, true)
  assert.equal(direct.developmentOnly, true)
  assert.equal(unstarted.untested, true)
  assert.equal(noIndependent.representativeness, 'unknown')
  assert.throws(() => checkPartitions(aliasedBytes))
})
test('earlier work revealed late changes freshness at the correct position', () => {
  assert.equal(missingRun.status, 'unknown')
  assert.equal(missingPrior.status, 'unknown')
  assert.equal(earlierMatch.status, 'reused')
  assert.equal(throughAnAncestor.status, 'reused')
  assert.equal(laterUseOnly.status, 'fresh')
  assert.equal(ownConstructionOnly.status, 'fresh')
})
```

- [ ] **2. Run** `node --test test/evaluation/coverage.test.js`. Expect missing coverage and freshness modules.
- [ ] **3. Implement classify and coverage** in `coverage.js`. Require every case exactly once and unique incident and observation IDs. Recover earlier exact-goal agent observations, dates, sources, actors, circumstances and reasons. Use `evaluation/1/provenance`, unit `use`, value `operational` or `simulated` for explicit provenance. Otherwise show unknown. Test overlap with benchmark families, panel, designers, performers, authors, assessment participants, evaluators and coordinator. Keep overlaps, disputes, unknowns and simulations outside independent operational counts.
- [ ] **4. Derive scenario counts** in `coverage.js` from distinct incidents and families, planned cases and families with resolved pairs by candidate and partition. Preserve uncategorised rows. Flag encountered but absent, development-only and planned but untested scenarios. Never estimate prevalence.
- [ ] **5. Implement checkPartitions** in `freshness.js`. Reject splits within the evaluation by family, case-specific input or answer reference or digest, including scope conflicts. Call it and `classify` during registration and reconstruction in `audit.js`. Preserve the classifications in the sealed record. Recompute independence and challenge status at review using later evidence.
- [ ] **6. Implement freshness** in `freshness.js`. Compare with all benchmark conditions, earlier verified registrations, completed benchmark output bindings and recorded input ancestry. Trace sources as well as outputs. Use history positions before registration, exempting only this set's own registered construction. Compare identities even when no bytes are available and check known hashes under alternative references. Surface later uses separately. Test other work on the same commission, shared context, unbound ancestry and distinct refs with identical bytes. Known matches take priority over uncertainty. Missing prior declarations identified by findings, relevant missing earlier runs or incomplete attribution yield `unknown`. Require attestation for `fresh` held-out confirmation. Show related cases and retain raw partitions and counts.
- [ ] **7. Run** `node --test test/evaluation/*.test.js`. Expect all green.
- [ ] **8. Commit** `git add -- src/evaluation/coverage.js src/evaluation/freshness.js src/evaluation/audit.js test/evaluation/coverage.test.js && git commit -m "Check benchmark representation and trace held-out material through history"`.

### Task 8 — Test issued forecasts against independent outcomes

**Files** — Create `src/evaluation/outcomes.js` and `test/evaluation/outcomes.test.js`. Modify `src/scorecard/follow.js`.

**Interfaces** — Export `traceUses(snapshot, application, expectation, exclusions, observations) → {uses, unknownInputs}` from `follow.js`. `observations` is a predicate on observation records. Export `outcomes(snapshot, audit, benchmark, batch, disputes) → {predictions, consumers, retrospective, groups}`. Retain slot numbers, findings, timing, ordered inputs, exclusions, evidence and eligibility reasons on each link.

- [ ] **1. Write failing tests against the existing example and new observers.**

```js
test('the original contradiction survives the independence check as historical evidence', () => {
  assert.deepEqual(benchmark.slots.map(s => s.followUp), originalFollowUps)
  assert.equal(predictions.length, 7)
  assert.equal(predictions.filter(p => p.noObservedUse).length, 6)
  assert.equal(resolvedBefore.length, 0)
  assert.equal(resolvedAfter.length, 1)
  assert.equal(resolvedAfter[0].verdict, 'contradicts')
})
test('independence is rechecked without manufacturing a decisive result', () => {
  assert.equal(corroborated.verdict, 'contradicts')
  for (const use of [prior, disputedConflict, disputedCondition, uncertain, outsideAuthority]) {
    assert.equal(use.verdict, 'unresolved')
  }
  assert.equal(sharedConsumers.length, 1)
  assert.equal(sharedConsumers[0].shared, true)
  assert.equal(sharedConsumers[0].attributed, false)
  assert.equal(missedUseful.retrospective, true)
})
```

- [ ] **2. Run** `node --test test/evaluation/outcomes.test.js`. Expect missing `outcomes`.
- [ ] **3. Extract traceUses** in `src/scorecard/follow.js`. Preserve `follow(snapshot, application)` including every non-issued status and existing verdict. Delegate issued predictions with empty extra exclusions and all observations. Keep trial and finish lookup intact when filtering evidence. Test unchanged Phase 2.3 output.
- [ ] **4. Build the consumer index** in `outcomes.js` using `producers` against all scheduled answer identities, including failed, unverified and unassessed slots. Preserve every direct or transitive link, prior use, unknown inputs and reserved material exposure. Deduplicate consumers by trial. Test a second answer via an intermediate trial with its assessment omitted. Show shared, ambiguous and controlled consumers outside independent attribution.
- [ ] **5. Evaluate independent uses** in `outcomes.js`. Require slot eligibility, verified primary, issued expectation, subsequent start, authority, completion, applicability and attributable evidence. Keep earlier exclusions and exclude all contributors of that assessment's local measurements or votes. Recompute condition and outcome separately before and after removing disputed observations. Preserve a verdict sustained by independent corroboration. Leave reversals, newly decisive conflicts or lost evidence unresolved. Apply relevant challenges to the registration, producer, primary, required evidence and consumer. Record overlap reasons and dates relative to assessment issue and evaluation registration.
- [ ] **6. Aggregate predictions and uses** in `outcomes.js`. Show no qualifying result with no observed use distinguished, support only, contradiction only and mixed. Preserve absent expectation, unmet requirements, missing output, prior, outside and unresolved cases. For eligible misses trace the original expectation's named output retrospectively without creating a forecast. Group by partition, scenario, configuration and family. Keep shared uses separate.
- [ ] **7. Run** `node --test test/evaluation/outcomes.test.js test/scorecard/*.test.js test/benchmark/*.test.js`. Expect zero changed historical verdicts.
- [ ] **8. Commit** `git add -- src/evaluation/outcomes.js src/scorecard/follow.js test/evaluation/outcomes.test.js && git commit -m "Test original predictions with independent downstream evidence"`.

### Task 9 — Compare usefulness on matched downstream work

**Files** — Create `src/evaluation/preferences.js` and `test/evaluation/preferences.test.js`. Modify `src/evaluation/outcomes.js`.

**Interfaces** — Export `useType(snapshot, consumerId, excludedActors, disputes) → {type, evidence, reasons}` and `preferences(snapshot, benchmark, outcomes) → Preference[]` from `preferences.js`. Each Preference carries scheduled pair identity, both links, use type, favoured slot, result and reasons.

- [ ] **1. Write failing matched-pair tests.**

```js
test('useful rejected work can contradict the local preference', () => {
  assert.equal(reversed.result, 'less-useful')
  assert.equal(aligned.result, 'more-useful')
  assert.equal(sameOutcome.result, 'tie')
  assert.equal(bothMet.result, 'no-preference')
  assert.equal(simulated.type, 'simulated')
  for (const row of [mixedTypes, missingType, conflictingTypes, extraApplicable, differentCommission,
    indirect, reordered, early, shared, disputedType, incomplete, mixedResults]) {
    assert.equal(row.result, 'unresolved')
  }
})
```

- [ ] **2. Run** `node --test test/evaluation/preferences.test.js`. Expect missing `preferences.js`.
- [ ] **3. Implement useType** in `preferences.js` using the Task 7 provenance measure on a separate direct consumer observation with source and rationale. Require an independent declared agent and retain conflicts, disputes and unknowns. Attach type and evidence to each use in `outcomes.js`. Separate operational, simulated and unknown use in reported counts.
- [ ] **4. Implement preferences** in `preferences.js`. Keep all scheduled pairs. Only `baselineOnly` or `candidateOnly` expresses a preference. Require exactly one qualifying use each, distinct consumers after both findings, same known type, consuming commission, recipient, task, requested output, goal revision, condition and outcome test. Compare ordered direct inputs with exactly one corresponding answer substitution. Reject extra applicable uses and incomplete attribution. Keep transitive links in individual reports.
- [ ] **5. Classify matched results** in `preferences.js` by success on the favoured side alone, other side alone or equal determinate outcomes. Label all such comparisons descriptive. Show no preference separately from an unresolved pair.
- [ ] **6. Run** `node --test test/evaluation/preferences.test.js test/evaluation/outcomes.test.js`. Expect all green.
- [ ] **7. Commit** `git add -- src/evaluation/preferences.js src/evaluation/outcomes.js test/evaluation/preferences.test.js && git commit -m "Compare local preferences against matched subsequent uses"`.

### Task 10 — Assemble reports and reproduce issued interpretations

**Files** — Create `src/evaluation/review.js`, `src/evaluation/issue.js` and `test/evaluation/review.test.js`. Modify `src/benchmark/evidence.js`.

**Interfaces** — Export `review({review, study, audit, evidence, issue?, out?, from?}) → Promise<Report | Comparison>` and `buildReport(snapshot, audit, study, batch) → Report` in `review.js`. In `issue.js` export `issueFinding(context, request, report) → Promise<{record, next}>` and `replayIssue(context, dir, buildReport) → Promise<Report>`. Context contains `snapshot, audit, study, batch`. Comparison contains `issued, current, changes`.

- [ ] **1. Write failing cutoff, integrity and interpretation tests.**

```js
test('later disclosures and challenges explain changes without rewriting the issue', async () => {
  assert.deepEqual(replayed.issued, original)
  assert.deepEqual(relocated, replayed)
  assert.deepEqual(replayed.current, await review(currentArgs))
  assert.equal(replayed.issued.benchmark.slots[4].primary.verified, false)
  assert.equal(replayed.current.benchmark.slots[4].primary.verified, true)
  assert.ok(replayed.changes.some(row => row.id === 'assessment-5'))
  assert.ok(replayed.current.findings.some(row => row.id === 'F25'))
  for (const args of [missingRequiredRun, changedBinding, mismatchedStudy, divergentIssue,
    alteredReport, missingAttachment, earlyIssue, staleId, panelIssuer]) {
    await assert.rejects(review(args))
  }
})
```

- [ ] **2. Run** `node --test test/evaluation/review.test.js`. Expect missing review module.
- [ ] **3. Implement review** in `review.js`. Read one accepted history. Verify external study against `openAudit`, extract `evidenceDirectories(file) → {runDirs, assessmentDirs}` from `src/benchmark/evidence.js` for both readers and use a single `replayBatch` with the same scheduled trial allowlist. Check `mergeIndex` and `checkedInputs` across benchmark and construction runs, including failures. Keep the benchmark batch separate. Retain every supplied directory for disjoint output checks. Test cross-batch conflicts, relocated material and shuffled indexes.
- [ ] **4. Implement buildReport** in `review.js`. Compose `chthonios-evaluation-report/1` from registration, cutoff, full Benchmark, disputes, ledger, coverage, freshness, readings, contrasts, outcomes and preferences. Serialize maps as stable arrays. Include exact evidence identities, known gaps, historical or provisional status, prior findings even without private attachments and investigation targets linked to specific cases. Test that disputes over the evaluation or benchmark suspend independent conclusions and a challenge to a later interpretation leaves the underlying observations intact.
- [ ] **5. Implement issueFinding** in `issue.js`. Accept strict `chthonios-evaluation-finding/1` requests with `id, actor, at, subject, interpretation, reason, uncertainty, proposal, supports, refutes`. Resolve `subject` by kind and exact ID or digest plus criterion key or rubric where relevant. Allow benchmark, card, criterion, judge, handover, secretariat decision, goal, panel instruction and evaluation. Require a declared agent, fresh ID, valid time and earlier observation citations. Permit only closed or historical reports. Test immediate historical issue and unchanged primary assessments.
- [ ] **6. Seal the issue** in `issue.js` as `chthonios-evaluation-result/1` over the request, report, exact pre-issue prefix and sorted logical identities and digests of study, audit, runs and assessments. Include the subject in the interpretation. Append an ordinary finding targeting the evaluation, method `evaluation-result/1/<digest>`. Use `historyOf` to validate the successor, then `publish` for private `evaluation-result.json` and `review.jsonl`. Return the pre-issue report on successful issue. Keep the request and private bindings out of the successor history.
- [ ] **7. Implement replayIssue** in `issue.js`. Require every originally supplied binding in the current verified batch. Rebuild the earlier batch from those runs and applications only, including its own hash index. Check execution prefixes, assessment issue prefixes and successor positions against the bound cutoff. Allow subsequently extended run histories verified against today's accepted history. Recreate the report and seal, verify the successor finding in both histories and compare exact canonical bytes. Never use later attachments to fill earlier gaps.
- [ ] **8. Compare reports** in `review.js`. Return both verified reports with deterministic changed rows keyed by section and logical identity, old and new values, added evidence, disputes and resolutions. Cover the later observation of an earlier use, an omitted primary now supplied and dismissal after issue. Keep ordinary review read-only.
- [ ] **9. Run** `node --test test/evaluation/*.test.js`. Expect byte-identical historical replay after relocation and precise current differences.
- [ ] **10. Commit** `git add -- src/evaluation/review.js src/evaluation/issue.js src/benchmark/evidence.js test/evaluation/review.test.js && git commit -m "Seal challengeable evaluation findings and replay their exact evidence"`.

### Task 11 — Verify the offline CLI, worked example and operating guide

**Files** — Create `src/commands/evaluation.js`, `test/commands/evaluation.test.js`, `test/evaluation/example.js`, `scripts/evaluation-example.js` and `docs/evaluation.md`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`, `README.md` and `AGENTS.md`.

**Interfaces** — Wire `run(argv: string[]) → Promise<0 | 1 | 2>` to Tasks 4 and 10. Export `evaluationExample(root, invoke) → Promise<{initial, later, comparison}>` in the example fixture. Support exactly these command forms.

```sh
chth-ctx evaluation define REVIEW STUDY DESIGN MATERIALS --out AUDIT
chth-ctx evaluation prepare REVIEW AUDIT NUMBER --out PACKET
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --issue FINDING --out RESULT
chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --from RESULT
```

- [ ] **1. Write failing CLI and packed example tests.**

```js
test('the installed CLI works offline from a separate corpus directory', () => {
  assert.equal(partial.status, 0)
  assert.equal(invalid.status, 1)
  assert.doesNotMatch(invalid.stderr, /PRIVATE/)
  for (const result of [badHelp, duplicate, badNumber, issueOnly, outOnly, fromWithIssue]) {
    assert.equal(result.status, 2)
  }
  assert.equal(initial.benchmark.slots.length, 12)
  assert.equal(initial.benchmark.slots.filter(s => s.primary?.verified).length, 11)
  assert.equal(initial.outcomes.predictions.length, 7)
  assert.deepEqual(comparison.issued, initial)
  assert.deepEqual(comparison.current, later)
})
```

- [ ] **2. Run** `node --test test/commands/evaluation.test.js test/cli.test.js test/pack.test.js`. Expect missing command and package entries.
- [ ] **3. Implement the dispatcher** in `bin/cli.js` and `src/commands/evaluation.js` following `src/commands/benchmark.js`. Accept standalone help and subcommand help. Reject malformed help, blank arguments, repeated or misplaced flags, incompatible modes and noncanonical positive integers. Return JSON summaries for define and prepare, report or comparison JSON for review and bounded diagnostics without private input or stack traces.
- [ ] **4. Exercise the installed command** in `test/evaluation/example.js` and `test/commands/evaluation.test.js`. Use a temporary home, invalid profile, packed archive and unrelated working directory. Generate the expanded fixture before any registration. Run all five forms. Verify every manifest against actual work bytes before synthesising responses. Include six unused forecasts, one original contradiction, zero independently resolved initially, one independent contradiction later, both card contrasts and the three judge-pair outcomes. Show the later independent observation and challenge after issuing from the closed review.
- [ ] **5. Benchmark report generation** in `scripts/evaluation-example.js` with the installed binary. Report platform, Node version, elapsed review time, counts and JSON bytes for the completed example and a larger synthetic run with 100 sets, 900 presentations and 1,200 response IDs. Use distinct commissions, bindings and sufficient authority. Generate the larger fixture in process and run its review through the installed CLI. Separate generation time from review time. Record observed costs without extrapolating.
- [ ] **6. Document the workflow** in `docs/evaluation.md`, `README.md` and `AGENTS.md`. Give copyable commands, minimal historical and controlled declarations, receipt checks, observation prefix and citation mapping, isolation and confidentiality limits, challenge and replay procedure, denominators, unknowns, measurements and example interpretation. Explain why a missed reader check and a handover investigation address different problems. Keep packaged README links usable outside the repository.
- [ ] **7. Verify packaging and regression tests** with `npm test` on Node 20 on macOS and Linux. Expect all tests green, including command routing, unchanged prior examples and all evaluation modules in the tarball. Run the following in a clean temporary installation on each available host. Expect the worked counts and the measured larger report. Record any unavailable host explicitly.

```sh
set -eu
root=$(mktemp -d)
archive=$(npm pack --offline --ignore-scripts --silent --pack-destination "$root")
npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$root/install" "$root/$archive"
node scripts/evaluation-example.js "$root/install/node_modules/.bin/chth-ctx"
node -e 'require("node:fs").rmSync(process.argv[1], { recursive: true, force: true })' "$root"
git diff --check
```

- [ ] **8. Commit** `git add -- bin/cli.js src/commands/evaluation.js test/commands/evaluation.test.js test/evaluation/example.js scripts/evaluation-example.js docs/evaluation.md test/cli.test.js test/pack.test.js README.md AGENTS.md && git commit -m "Expose offline evaluator review and demonstrate the installed workflow"`.

## Whole-branch review

Review the complete change against all six acceptance items in the approved design. Trace one damaged answer from input to both cards, one contested vote through independent resolution and one issued forecast through later use and reproduction. Check that no result grants authority or promotes a winner. Repeat the affected tests after fixes, run `npm test` and `git diff --check`, and report the branch state, evidence, limitations and measurements before integration.
