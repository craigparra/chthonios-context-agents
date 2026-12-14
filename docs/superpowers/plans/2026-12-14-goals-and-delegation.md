# Goals and delegated authority — Phase 2.1 implementation plan

> **For agentic workers** — Required sub-skill. Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Replay a portable review corpus for one goal revision and explain who could act, what happened downstream and which challenges remained open at a chosen point in time.

**Architecture** — Add `chth-ctx review-goal CORPUS GOAL_REVISION [--through N]` to the existing agents CLI. A reader loads a prefix of the history from a file or standard input. Pure functions reconstruct authority, follow evidence through exact artefact revisions and resolve challenges into a deterministic JSON report.

**Tech stack** — Node 20, ECMAScript modules, the existing Zod 4 dependency, Node built-ins and `node:test`. Use the existing npm package. No installation in a corpus.

**Spec** — Read the [approved goals and delegation design](../specs/2026-12-14-goals-and-delegation-design.md) and [vision](../../chthonios-vision.md). The approved storage clarification applies throughout.

## Global constraints

- Work entirely in `chthonios-context-agents`. A review is a corpus. `chthonios-context-bench` is an optional place a user may put one. Never discover it, require it, write to it or read its expected answers.
- Run from any directory on macOS or Linux, including a workspace with only the corpus. The caller supplies a file or `-` for stdin. No implicit inputs, Git metadata, profile, service calls, model execution, new graph vocabulary, deployment or release.
- The corpus supplies identities, times and evidence. Paths, file metadata, local clock, locale, host and repository state cannot affect a successful report. Treat references as data. Never execute or dereference them.
- Use synthetic observations. Keep expected results outside the input and outside measured agents' workspaces. A historical finding confers no live permission. Preserve the difference between a participant and a persona version.
- Validate every entry in the requested prefix, including attempts outside a mandate. Preserve the attempts and their reasons without giving them effect. Never propagate a child's score to a parent.

## Review focus

1. A partial or corrupt future entry, or an input stream left open after the cutoff, must not change or delay a historical answer. Tasks 1 and 6.
2. A descendant grant may look current after a higher grant expires, is withdrawn, or its goal is replaced. Check the entire chain at the relevant position. Task 2.
3. Reissuing a trial with a familiar name, or consuming two outputs with identical labels, can assign credit to the wrong revision. Tasks 3 and 5.
4. A secretariat wearing a different persona could appear to be an independent reviewer of its own decision. Task 4.
5. A report can silently treat no exposure as success, or attribute an outcome to a related goal without evidence of use. Task 5.

---

## File map and shared decisions

All paths below are relative to the agents repository. Each task owns its named tests. Helpers under `test/review/` must have no top-level side effects under Node test discovery.

| File | Responsibility |
|---|---|
| `src/review/corpus.js` | Decode and validate a history prefix, index immutable records and diagnose bad input |
| `src/review/authority.js` | Account for directives, goal versions, grants, commissions and the time of each decision |
| `src/review/work.js` | Check trial starts and completions and record actual consumption of outputs |
| `src/review/challenges.js` | Route disputes, record responses and check reviewer independence |
| `src/review/report.js` | Combine evidence, decisions and open questions for one revision |
| `src/commands/review-goal.js`, `bin/cli.js` | Provide the portable command and help |
| `test/review/fixtures/orders.jsonl` | A complete self-contained review corpus used as input only |
| `docs/review-goal.md`, `README.md`, `AGENTS.md` | Specify the format, explain the command and document the separation from staging |

### Portable format

Use UTF-8 JSON Lines, one object per line. The first line declares `{format:"chthonios-review/1", corpus, panel, participants, sources}`. The stable `corpus` ID is supplied by its author. Participants have `{id, type, name, reviewer}`, where type is `person`, `agent` or `organisation`. A null reviewer means no appointment. The panel is an organisation ID. Sources have `{id, revision, description}` and identify permitted external inputs without a fetch.

Every following line is one entry with `{pos, at, id, actor, kind, reason}` and optional `persona`, `supports`, `refutes` and `remedies`. The last three refer to earlier observations or, for `remedies`, a resolution. A record that makes a decision is also the decision record. Use its `id` to refer to the exact revision. `key` links successive versions of a goal. Keep all identities local to the corpus and use maps for lookups. The following are additional fields, with `?` marking optional fields.

| Kind | Fields |
|---|---|
| `directive` | `key, effect, beneficiary, scope, priorities, constraints, budget, guidance, revises?` |
| `goal` | `key, parent, effect, beneficiary, scope, owner, signal, constraints, grant, revises?` |
| `retire`, `withdraw` | `target, grant?` for a goal revision or grant respectively |
| `grant` | `goal, recipient, actions, from, until, maxTrials, mayDelegate, grant?` with the last field referring to the parent grant |
| `commission` | `goal, grant, recipient, task, permitted, requested, maxTrials, until` |
| `start`, `finish` | Start ID is the trial ID. Start has `commission, inputs`. Finish has `trial, result, outputs` with result `success` or `failure`. |
| `claim` | `increment, goal, circumstances, counterexample`. The reason explains the proposed contribution. |
| `observation` | `goal, subject, trial?, source, circumstances, measure, value, unit, denominator?, period?` |
| `finding` | `target, interpretation, method, uncertainty, proposal` plus explicit `supports` and `refutes` lists |
| `challenge`, `response`, `resolution` | Challenge has `target, grounds, requested` and evidence or an `example`. Response has `challenge, answer`. Resolution has `challenge, verdict` of `uphold` or `dismiss`. |
| `correction` | `target, note` |

Use arrays for participants, sources, priorities, constraints, actions, permitted inputs, actual inputs, output names and evidence links. Store guidance on the exact directive revision and use versioned identifiers for method and persona. Use narrative text for budget and scope. Enforce the structured limits through the goal ancestry, the action set, delegation flag, window and positive integer `maxTrials`. No inference from prose. Use UTC pairs `{from, until}` for observation periods.

Use `{trial, output}` for a produced artefact and `{source}` for a declared source revision. A source ID identifies exactly one revision within a corpus. A `null` input list means unknown. An empty list means known to have no inputs. Neither permits guessing from a filename. The observation's `subject` names the record being examined. Its `source` identifies the evidence origin. When a trial is cited the observation must name the same goal revision as its commission.

### Worked history

Build `orders.jsonl` once in Task 1. Use consecutive positions and UTC instants, a board, secretariat, integration agent, two analysts, checker and independent reviewers. Keep all trial windows open through the case. Use these stable checkpoints so tests across tasks share the same data.

| Positions | Entry IDs in order and meaning |
|---|---|
| 1–5 | `D1` board directive on change failures, `G1` grant to the secretariat, `I1` impact goal, `S1` subscriber increment, `C1` claim that identifying subscribers helps impact analysis |
| 6–9 | `CA` commission on S1, `TA` start, `FA` finish producing `graph`, `OA` two of two subscriptions found |
| 10–13 | `CA1` commission on I1, `TA1` consuming TA's graph, `FA1` answer flags both consumers, `OA1` one false positive |
| 14–17 | `H1` checker challenges the secretariat's C1, `P1` secretariat response, `R1` independent resolution upholding H1, `S2` revising S1 to require field use with `remedies: "R1"` |
| 18–21 | `CB, TB, FB, OB` repeat production for S2 with the output also called `graph`. Billing uses orderNumber. Volume Metrics ignores it. |
| 22–25 | `CB1, TB1, FB1, OB1` repeat analysis of I1 using TB's graph. Billing alone flagged, zero false positives. |
| 26–28 | `H2` secretariat challenges D1 over uncertain dependencies, `P2` board response, `D2` board clarification superseding D1. A response alone leaves H2 open. |

### Task 1 — Validate a bounded history

**Files** — Create `src/review/corpus.js`, `test/review/corpus.test.js`, `test/review/helpers.js` and `test/review/fixtures/orders.jsonl`.

**Interfaces** — `readReview(lines, {through} = {}) -> Promise<History>` accepts a sync or async iterable of strings, one line at a time. `History` has `header, entries, byId: Map, participants: Map, cutoff: {pos, at}`. In the test helper, `lines()` returns fresh fixture lines and `orders(through, edit?)` reads them after an optional callback mutates a fresh array of entries before serialisation. Read the fixture relative to the test module.

- [ ] **1. Write the corpus and failing tests.** The fixture includes only historical records. In addition to the assertions below, reject duplicate IDs, unknown actors, decreasing time, non-increasing positions, malformed calendar dates, forward or wrong-kind references and a goal revision nested under its own descendant. Permit identical times at distinct positions.

```js
test('a complete prefix stands alone', async () => {
  const h = await readReview([...lines().slice(0, 14), '{broken'], { through: 13 })
  assert.equal(h.byId.get('OA1').value, 1)
  assert.equal(h.byId.has('H1'), false)
  assert.equal(h.cutoff.pos, 13)
  await assert.rejects(orders(29), /cutoff/i)
  await assert.rejects(orders(28, es => { es[1].id = 'D1' }), /2.*duplicate/i)
})
```

- [ ] **2. Run** `node --test test/review/corpus.test.js`. Expect failure importing the missing reader.
- [ ] **3. Implement the reader.** Use strict per-kind schemas and the shared table above. Require nonempty text IDs, safe positive integer positions, UTC instants ending in Z, finite numeric measurements or text/boolean values, nonnegative denominators and nonempty valid windows. Validate shape and reference integrity separately from authority. A well-formed attempt citing someone else's grant must reach Task 2. Unknown inputs and null reviewers are representable. Stop at the exact requested position before reading another line. With no cutoff read to the end. An absent requested position, malformed input or an empty history throws a diagnostic naming line or position and field without quoting the record.
- [ ] **4. Run** `node --test test/review/corpus.test.js`. Expect all cases to pass, including the full history through position 28.
- [ ] **5. Commit** `git add src/review/corpus.js test/review/corpus.test.js test/review/helpers.js test/review/fixtures/orders.jsonl && git commit -m "feat(review): read a portable history through an exact position"`.

### Task 2 — Reconstruct authority at each decision

**Files** — Create `src/review/authority.js` and `test/review/authority.test.js`.

**Interfaces** — `authority(history) -> {decisions, goals, checkCommission}`. Decisions and goals are maps keyed by exact IDs. Each decision has `{id, atDecision, atCutoff, chain, reasons}`. Use `within`, `outside`, `indeterminate` for authority. The chain lists grant IDs from root to leaf. Goal states are `current`, `superseded`, `retired` or `reconsider`. `checkCommission(id, pos)` checks the issuing decision, its chain, requested goal and time at an earlier or current position, returning `{status, chain, reasons}`. Trial counting belongs to Task 3.

- [ ] **1. Write failing tests.** Exercise the same grant with a person and an agent. Use synthetic histories for a valid narrower subgrant, wider action, wrong actor, forbidden re-delegation, change of root intent, retirement and later renewal against a current parent. Verify a sibling contribution confers no authority. Include start-time equality, end-time equality and withdrawal of an ancestor. An annotation extending an expired grant must have no effect.

```js
test('a replacement directive cannot rewrite the past', async () => {
  const a = authority(await orders(28))
  assert.equal(a.decisions.get('CA').atDecision, 'within')
  assert.deepEqual(a.decisions.get('CA').chain, ['G1'])
  assert.equal(a.decisions.get('CB').atCutoff, 'outside')
  assert.equal(a.goals.get('I1').state, 'reconsider')
  assert.equal(authority(await orders(26)).goals.get('I1').state, 'current')
})
```

- [ ] **2. Run** `node --test test/review/authority.test.js`. Expect the authority module to be missing.
- [ ] **3. Implement** `authority` against the eight decision rules in the design. Process entries in order. Save effective intervals by position so older checks cannot see a future replacement. The panel issues root decisions. Delegate actions are `manage-goals` and `commission`, with `mayDelegate` separately controlling onward grants. Check exact revision ancestry, scope, recipient, parent grant, subset of actions, window `[from, until)` and trial ceiling. A grantor or panel may withdraw. A commission must fit the grant and use explicit permitted inputs. Record who authorised each decision and all failed checks. Re-evaluate the cited mandate at cutoff without attempting to apply its decision a second time.
- [ ] **4. Keep ineffective attempts in history.** Never add their purported powers to effective state. An attempt that relies on ineffective authority cannot succeed. Allow one current revision per key. A revision must name its current predecessor or explicitly renew a descendant awaiting reconsideration under a valid parent. Require a valid mandate over both branches for any move. A grant never permits changing its own root. Mark incomplete grounds indeterminate, keep narrative constraints for human or agent judgement and leave budget accounting out of scope.
- [ ] **5. Run** `node --test test/review/authority.test.js`. Expect all scope, expiry, revision and withdrawal tests to pass.
- [ ] **6. Commit** `git add src/review/authority.js test/review/authority.test.js && git commit -m "feat(review): explain the mandate at each decision and at cutoff"`.

### Task 3 — Trace the work and its actual use

**Files** — Create `src/review/work.js` and `test/review/work.test.js`.

**Interfaces** — `work(history, authorityResult) -> Map<trialId, Trial>`. A trial records `id, commission, goal, actor, status, reasons, inputs, outputs, result`. Use the Task 2 authority status at start. Pending work has a null result. Keep known input references intact. Export `producers(trials, trialId) -> {outputs, unknown}` containing ordered upstream output references and the IDs of trials with unknown inputs.

- [ ] **1. Write failing tests** for duplicate output labels across trials, multiple inputs, unknown inputs, an undeclared output, an unpermitted source, the wrong recipient and a second completion. In a one-place commission, a failed authorised start followed by a failure report exhausts the allowance. Test a withdrawal between start and completion. Reporting remains possible and a new start is outside scope.

```js
test('graph names alone never identify the producer', async () => {
  const h = await orders(25)
  const trials = work(h, authority(h))
  assert.deepEqual(producers(trials, 'TA1'), {outputs: [{trial: 'TA', output: 'graph'}], unknown: []})
  assert.deepEqual(producers(trials, 'TB1').outputs, [{trial: 'TB', output: 'graph'}])
  assert.equal(trials.get('TA').goal, 'S1')
  assert.equal(trials.get('TB').goal, 'S2')
})
```

- [ ] **2. Run** `node --test test/review/work.test.js`. Expect failure importing work.
- [ ] **3. Implement the trial ledger.** At start resolve the exact commission, recheck its authority at `pos`, match actor, check the trial limit and compare actual inputs to permitted revisions. Count each attempt by the named recipient against the limit once even when it fails. Repeated IDs are invalid. Treat an unknown input list as indeterminate unless the attempt already fails another check. A known output must exist in an earlier completion for that producer. A completion must name its own earlier start and performer. Preserve observations even if execution was out of scope.
- [ ] **4. Implement** `producers` using the recorded input edges only. Traverse backwards through exact outputs, stop at external source revisions and track visited pairs. Preserve every distinct producer without assigning proportional credit. Mark any unknown branch in the report.
- [ ] **5. Run** `node --test test/review/work.test.js`. Expect all cases to pass.
- [ ] **6. Commit** `git add src/review/work.js test/review/work.test.js && git commit -m "feat(review): trace commissions and use of exact trial outputs"`.

### Task 4 — Review challenges independently

**Files** — Create `src/review/challenges.js` and `test/review/challenges.test.js`.

**Interfaces** — `challenges(history, authorityResult, trials) -> Map<id, Dispute>`. Each dispute has `{id, target, accountable, reviewer, responses, status, resolution, conflicts, remedies}`. Use `open`, `upheld` or `dismissed`. Keep record IDs in position order.

- [ ] **1. Write failing tests.** Challenge a goal assigned to another agent and separately challenge that agent's delivery. Route the first by author and the second by performer. Challenge a grant, a resolution and the board's directive. Exercise a reviewer who is the challenger, the performer, the same actor under a different persona, or absent. None may close the dispute. Verify that opening a challenge leaves an otherwise valid grant effective.

```js
test('a response, a finding and a remedy are distinct', async () => {
  const h = await orders(28)
  const a = authority(h)
  const ds = challenges(h, a, work(h, a))
  assert.equal(ds.get('H1').resolution, 'R1')
  assert.deepEqual(ds.get('H1').remedies, ['S2'])
  assert.deepEqual(ds.get('H2').responses, ['P2'])
  assert.equal(ds.get('H2').status, 'open')
})
```

- [ ] **2. Run** `node --test test/review/challenges.test.js`. Expect failure importing challenges.
- [ ] **3. Implement** `challenges`. Any participant may challenge. Route by the accountable actor for the exact target. Use the fixed participant assignments, never a self-declared reviewer in a response. Check all disqualifications by stable actor ID. Preserve attempted resolutions with conflicts. The first valid independent resolution settles that challenge. A fresh challenge may target that resolution. Link only effective remedies citing the resolution. A later observation can assess the remedy separately. Keep board responses visible even while independent disposition remains pending.
- [ ] **4. Run** `node --test test/review/challenges.test.js`. Expect all review paths to pass.
- [ ] **5. Commit** `git add src/review/challenges.js test/review/challenges.test.js && git commit -m "feat(review): route and resolve challenges independently of delivery"`.

### Task 5 — Explain one goal and its downstream effects

**Files** — Create `src/review/report.js` and `test/review/report.test.js`.

**Interfaces** — `reviewGoal(history, revision) -> Report` composes Tasks 2–4. Return `{corpus, cutoff, goal, ancestors, participants, decisions, claims, trials, direct, downstream, findings, disputes, openQuestions, records}`. Arrays follow source order. Preserve the requested revision's own data and state. Include the applicable records behind each reported ID, with the original reasons and corrections. No wall-clock or host fields.

- [ ] **1. Write failing tests** for the checkpoint before clarification, the superseded revision, two contribution targets, the unknown-input analyst, a late observation on graph A, opposing findings using two method versions and zero incidents with zero exposure. Changing later history cannot alter an earlier report.

```js
test('local success, downstream error and unknown parent effect coexist', async () => {
  const h = await orders(26)
  const a = reviewGoal(h, 'S1')
  assert.deepEqual(a.direct.map(o => o.id), ['OA'])
  assert.deepEqual(a.downstream.map(o => o.id), ['OA1'])
  assert.equal(a.downstream[0].value, 1)
  assert.deepEqual(reviewGoal(h, 'S2').downstream.map(o => o.value), [0])
  assert.deepEqual(reviewGoal(h, 'D1').direct, [])
  assert.ok(reviewGoal(h, 'I1').openQuestions.some(q => q.id === 'H2'))
  assert.throws(() => reviewGoal(h, 'D2'), /revision/i)
})
```

- [ ] **2. Run** `node --test test/review/report.test.js`. Expect failure importing the report.
- [ ] **3. Select the goal and history.** Require an effective exact revision visible by the cutoff. Include its responsibility chain, descendants, decisions affecting them, relevant claims in either direction and challenges to these records, including questions about governing directives. Include necessary references and participant information. Keep descendants' results distinguishable in `records`. Show the board's guidance, budgets, undecided constraints, accountable participants and both historical and current authority.
- [ ] **4. Project evidence.** Direct observations name the requested goal revision. Downstream observations concern other goals whose trials consumed an output traced to that revision. Attach the producer references. Preserve uncertain attribution with the consuming trial. Never infer use from a claim. Show a zero value as recorded, no observations as an empty array, and a zero denominator as an undefined rate. Keep each method's interpretation and evidence IDs, without inventing a score, verdict or causal conclusion.
- [ ] **5. Run** `node --test test/review/*.test.js`. Expect all five groups to pass. Compare the report at 26 with the worked example in the design.
- [ ] **6. Commit** `git add src/review/report.js test/review/report.test.js && git commit -m "feat(review): explain one goal through decisions, challenges and outcomes"`.

### Task 6 — Run the installed reader from anywhere

**Files** — Create `src/commands/review-goal.js`, `test/commands/review-goal.test.js` and `docs/review-goal.md`. Modify `bin/cli.js`, `test/cli.test.js`, `test/pack.test.js`, `README.md` and `AGENTS.md`.

**Interfaces** — Export `run(argv) -> Promise<number>` using the command pattern in `src/commands/extract.js`. Accept `chth-ctx review-goal CORPUS GOAL_REVISION [--through N]`. Use a caller-relative or absolute path, or `-` for stdin. Help exits 0. Invalid usage exits 2. Unreadable input, invalid history or an unavailable revision exits 1 with a diagnostic on stderr and no partial JSON. A valid report, including contested or ineffective decisions, exits 0 with exactly one newline-terminated JSON object.

- [ ] **1. Write failing tests** for command registration, help, argument validation, missing files, malformed history, unavailable revisions and valid reports. Require `--through` once at most and an exact positive safe integer in decimal. Copy the fixture bytes into two temporary workspaces. Name the first file `review.jsonl` and give the second a different name containing spaces. Define `invoke(cwd, args, input?)` via `spawnSync` with UTF-8 output, `process.execPath`, the absolute CLI entry, isolated HOME and invalid MCP config. Separately use `spawn` to write through position 26 with a trailing newline, leave stdin open and require the correct report and exit within five seconds.

```js
test('review identity travels with the corpus', () => {
  const args = ['I1', '--through', '26']
  const a = invoke(firstDir, ['review-goal', 'review.jsonl', ...args])
  const b = invoke(secondDir, ['review-goal', renamedAbsolutePath, ...args])
  const c = invoke(secondDir, ['review-goal', '-', ...args], corpusBytes)
  assert.deepEqual([a.status, b.status, c.status], [0, 0, 0])
  assert.equal(a.stdout, b.stdout)
  assert.equal(a.stdout, c.stdout)
  assert.equal(JSON.parse(c.stdout).cutoff.pos, 26)
})
```

- [ ] **2. Run** `node --test test/cli.test.js test/commands/review-goal.test.js test/pack.test.js`. Expect missing help, unknown command and missing packaged module failures.
- [ ] **3. Implement** the command with `node:util` argument parsing, a line iterator and `reviewGoal(await readReview(lines, {through}), revision)`. Handle stream failures. Stop and release the reader at the cutoff, including stdin when the writer remains connected. Help must bypass input and configuration. Register the command in the existing summary. The command has no base, profile or server option.
- [ ] **4. Prove portability with the packed executable.** Follow the offline temporary packaging pattern in `test/hooks/installed.test.js`. Assert the new command and review modules ship, and no test corpus or expected findings ship. Replay the copied corpus outside any checkout through the unpacked CLI. Check byte equality with the source CLI and verify the source input is unchanged. No benchmark repository, model, live service or credentials are involved.
- [ ] **5. Document** the exact input and output shapes, stable IDs, authority limits, unresolved findings, historical cutoffs, unknown observations, exit codes and a runnable small example. Include both file and stdin commands. Put a short usage example in the packaged README, the full reference in `docs/review-goal.md` and the offline command rule in the agent guide.
- [ ] **6. Verify** `node --test test/cli.test.js test/commands/review-goal.test.js test/pack.test.js`, then `npm test` on Node 20, `npm pack --dry-run --json --ignore-scripts` and `git diff --check`. Expect all tests green, only intended runtime files in the archive and no whitespace errors. Manually compare the following reports with `cmp` in a temporary directory.

```sh
tmp=$(mktemp -d)
casefile=test/review/fixtures/orders.jsonl
node bin/cli.js review-goal "$casefile" I1 --through 26 > "$tmp/file.json"
node bin/cli.js review-goal - I1 --through 26 < "$casefile" > "$tmp/stream.json"
cmp "$tmp/file.json" "$tmp/stream.json"
```

- [ ] **7. Commit** `git add bin/cli.js src/commands/review-goal.js test/commands/review-goal.test.js test/cli.test.js test/pack.test.js README.md AGENTS.md docs/review-goal.md && git commit -m "feat(cli): replay a review corpus from a file or stdin"`. Review the whole branch against the approved design. Leave publication and any live integration to separate work.
