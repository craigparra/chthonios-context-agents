# Choose and reconsider a method offline

Which research kit should an analyst use to find indirect readers of a changed field? A panel can authorise agents to compare the answers and decide whether a change helped the architect who used them. The same process can compare two scorecards or two judges answering one question.

A preference applies to the next matching commission under one policy. Check the **corpus, exact producer goal revision, circumstance and role**, including the rubric digest for a judge. Read the circumstance definition, exclusions, beneficiary and consuming goal before applying it. Refer uncertain or overlapping cases to the panel. Never infer a wider preference or credit a parent goal with a child's result.

Read `cutoff.at` and `reliance.preferred` together. A digest identifies the exact preferred configuration, card or judge at that point in the accepted history. A null value means there is no actionable preference. `reliance.recorded` can still name a suspended choice. A stale file cannot tell you what is safe to use today.

## Run the example

In the [earlier benchmark](benchmark.md#run-the-example) the revised kit won both development pairs. On held-out cases each side won once, both passed once and one pair was unresolved. Of [seven forecasts](evaluation.md#run-the-example), six had no observed use. The one independently confirmed contradiction was a plan missing Ledger even though the analysis named it. A second observer checking the same omission adds evidence about that plan. We still lack a paired use of the other kit, and we already know the results. Keep the incumbent, investigate the handover and design a new comparison. A policy issued today cannot qualify that old work retrospectively.

From the repository root with Node 20, installed dependencies and a populated offline npm cache, run the [driver](../scripts/selection-example.js). The commands below create a temporary installation. The driver uses a separate corpus and an unusable profile. Both are removed on exit.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  archive=$(npm pack --offline --ignore-scripts --silent --pack-destination "$tmp")
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$tmp/install" "$tmp/$archive"
  node scripts/selection-example.js "$tmp/install/node_modules/.bin/chth-ctx"
)
```

**All evidence is synthetic.** The first example exercises reported `operational` provenance. No model ran and no real use or benefit was observed. Policy `P26` compares `research-0123456789ab` with `research-abcdef012345` on routine indirect mappings for `impact`, goal `I1`. Critical migrations are excluded. Only the kit changes.

| Stage | What the example records |
|---|---|
| Qualification | Billing stays in development. Across two held-out families with two repetitions each the challenger wins one family and ties one. The fixed card detects an omitted indirect reader on a separate control family. |
| Trial | In four fresh families both local answers pass. Two plans meet the architect's goal only with the challenger. Both plans meet it in each of the other two families. |
| Choice | The agent adopts the challenger in `A26`. Three construction starts, twelve benchmark starts and sixteen trial starts consume 31 of 40 attempts. |
| Follow-up | A separately commissioned plan misses a reader. The incident suspends reliance. Decision `K26` rolls back to the original kit. |
| Negative control | The same plans with `simulated` provenance leave all four pairs unresolved. The attempted adoption fails and preserves the original history. |

A local pass predicts that the architect will name every reader. A handover can lose one even when both answers pass. The operational trial tests that prediction independently without changing the original scorecards, forecasts or benchmark results. The counts support a decision under this policy alone. They establish neither causation nor statistical confidence.

## Replay the five command forms

To examine the strict inputs, start from the repository root with `chth-ctx` on your path. The first block builds the synthetic histories and indexes in process and moves the issued selection directories aside. The second block reissues just the selection events with the installed CLI. Use both blocks in the same shell. The directory remains private for inspection.

```sh
corpus=$(mktemp -d)
node --input-type=module - "$corpus" <<'JS'
import fs from 'node:fs';
import { workflow, incident, rollback } from './test/selection/workflow.js';
const adoption = await workflow(null, { root: process.argv[2] });
const done = await rollback(await incident(adoption));
for (const name of done.index.events) fs.renameSync(done.file(name), done.file('original-' + name));
JS
cd "$corpus"
```

```sh
chth-ctx selection define review.jsonl empty.json policy.json --out mandate
chth-ctx selection register audit/review.jsonl selection-index.json comparison.json --out round
chth-ctx selection review checked.jsonl checked-index.json P26 > qualification.json
chth-ctx selection decide checked.jsonl checked-index.json pilot.json --out pilot
chth-ctx selection review later-pilot.jsonl operational-index.json P26 > trial.json
chth-ctx selection decide later-pilot.jsonl operational-index.json choice.json --out choice
chth-ctx selection review choice/review.jsonl choice-index.json P26 > adopted.json
chth-ctx selection review incident.jsonl later-index.json P26 --from A26 > comparison-report.json
chth-ctx selection decide incident.jsonl later-index.json rollback.json --out rollback
chth-ctx selection review rollback/review.jsonl rollback-index.json P26 > restored.json
cmp original-rollback/review.jsonl rollback/review.jsonl
```

The final `cmp` is silent when the entire history matches. `P26` is a policy ID. `--from` takes a decision ID under that policy. Successful commands print one JSON line and exit 0, including pending, blocked or suspended reviews. Invalid data, inaccessible files, denied writes and output errors exit 1. Usage errors exit 2. If a receipt fails to reach stdout, check for the fresh output directory and verify it before retrying.

## Maintain the private history and index

Prepare one [accepted review](review-goal.md). Declare participants, reviewers and source revisions in the header before sealing anything. Keep original bytes, including whitespace and line endings. Start `empty.json` with all five arrays present.

```json
{"format":"chthonios-selection-index/1","events":[],"studies":[],"audits":[],"runs":[],"assessments":[]}
```

For new work, carry each successor forward. A selection write returns `{id,action,digest,policy}` and publishes `selection.json` and `review.jsonl` together in a fresh private directory. Keep both. The history appends an ordinary finding whose method includes the action, scope digest and record digest. Only the verified record and its evidence establish the decision.

1. Add `mandate` to `events` and use `mandate/review.jsonl` for the new [benchmark](benchmark.md). Register the study, construct controls on its successor, then register the [evaluation](evaluation.md). Add `study` to `studies` and `audit` to `audits`. The audit already retains its construction runs. Listing them again creates duplicate identities.
2. Register on `audit/review.jsonl`. Add `round` to `events`, then collect work on its successor. For each [trial](trial.md) and [scorecard](scorecard.md) add the recorded execution directory to `runs` and each assessment directory to `assessments`. Retain failed work and earlier findings. Append observations and challenges to the latest successor.
3. After each decision add its directory to `events` and continue on its `review.jsonl`. Include later monitoring runs. Keep prior index snapshots if you want direct reads at earlier cutoffs.

Index entries are disjoint relative directories under the index's parent. Use regular files without symlinks, with fresh output directories under existing parents outside the inputs. Moving the tree or reordering lists preserves logical bindings. Replay rejects conflicting content, duplicate identities, stale predecessors and missing bound records. A missing return in an open round is a gap. A listed attachment that cannot be read is an error. Keep trusted digests separately and serialise acceptance. Offline review cannot choose between separately maintained histories.

Use strict UTF-8 JSON without extra fields, UTC instants ending in `Z` and full lowercase SHA-256. All three write declarations include `format`, a fresh `id`, `actor`, `at`, `reason`, `prefix` and `previous`. Selection event IDs must not begin with `-` or contain a NUL character so the CLI can address them. The prefix object records the last entry's `pos`, total byte `length` and `sha256` of the exact supplied review. `previous` is the latest selection event digest in this scope, null only for the first. Use `head` and the three matching fields of `cutoff` from the latest report, or compute a prefix locally before the first write.

```sh
node --input-type=module - review.jsonl <<'JS'
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const bytes = fs.readFileSync(process.argv[2]);
const { pos } = JSON.parse(bytes.toString('utf8').trimEnd().split('\n').at(-1));
console.log(JSON.stringify({ pos, length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
JS
```

## Define the mandate

Use `policy.json` from the example for the complete [policy declaration](../src/selection/protocol.js). The fields below supplement the common fields. Empty arrays are explicit. The panel chooses the limits. There are no default thresholds.

| Field group | Required contents |
|---|---|
| Identity | `format: "chthonios-selection-policy/1"`, the review panel as `actor`, `approval` naming an earlier effective panel `directive` or a header `source` and `revision`, and `scope` with `corpus`, `goal`, `circumstance` and `role`. Add `rubricDigest` for judge scope. |
| Starting assumption | `starting` is the full incumbent descriptor. Explain it in `rationale`. Set `circumstances` with `definition`, `inclusions` and `exclusions`. |
| Intended use | `beneficiary` and `consumer` with `goal`, `task` and `requested`. Set `outcome` and `safeguards` using [value or proportion tests](scorecard.md). Optional `when` names a distinct measure and unit requiring a true observation. |
| Protection | `changes` lists allowed fields. `protected` lists fixed setting names. Set `defects` with an `id` and `consequence` per required defect, `safety`, `stop`, `ceilings` with `measure,unit,source,maximum` per execution and `constraints` with `id,text` for conditions requiring judgement. |
| Authority | `from`, `until`, `reviewAt` and `appointments`, each with `actor,actions,from,until`. Use named agents, no further delegation. |
| Thresholds | `minimum` contains `families,wins,controls,operationalFamilies,operationalWins`. `controls` counts independent families per defect. `maximum` contains `comparisons,operationalFamilies,attempts`. All are positive integers. |

Use the same lowercase `role` in the scope and descriptor. It determines the additional policy fields.

- **Work** uses `{role,instructions,settings,inputs,runtimeSeeds}`. Resolve all [trial settings](trial.md), including version, persona, tools and kit revisions. List ordered shared `{ref,path,sha256}` bindings, keeping case material separate. Use a seed schedule or null. Pin `cardDigest` and the card's `expectation` with `output,goal,test` and any `when`. The example changes only `settings.kit` and requires zero missed readers with positive exposure.
- **Card** uses `{role,digest}` with the sealed card digest. Set `changes` to `["card"]` and supply `question`.
- **Judge** uses `{role,actor,persona,rubricDigest,unit}` with the declared persona or null. Set `changes` to `["judge"]`. Supply `question` and boolean `target`. Hash the question's exact UTF-8 bytes for `rubricDigest`.

Only the verified policy delegates `register`, `trial`, `adopt`, `close`, `rollback` and `retire`. Only one comparison may be open in a scope. The panel alone can withdraw. These offline records cannot authenticate the claimed actors or approvals. Keep the trial and adoption delegates independent of both sides' performers, authors, assessors, judges and decisive evidence suppliers, including cited facts. A new persona gives the same actor no extra independence. Appointment windows lie within policy validity and include the start but exclude the end. Expiry prevents new acts by that delegate. Earlier actions remain recorded.

Ordinary grants to commission or manage goals carry no selection rights. Every actual trial still needs [ordinary authority](review-goal.md#authority-and-review), including a valid assignment and permission at the start. Spending, changing access, deploying, publishing or releasing a kit and changing a shared evaluator require their separate approvals. These commands read only explicit local files. They never execute supplied content, launch agents, fetch references, consult profiles or look up answer keys. Statement evidence scoring remains with chthonios through `similar` and `rescore`, or the corresponding [MCP tools](mcp.md).

## Register before results

Use one fresh study and audit for one challenger against the current uncontested incumbent. The order on 15 December 2026 UTC is important.

| Time | Event |
|---|---|
| 01:00 | Define the fixed card and issue `P26`. |
| 02:00 to 03:00 | Register `B26`, construct the independent controls at 02:30 and register `E26` with its references. |
| 03:01 | Register `R26` before benchmark preparations, starts, assessments or reserved responses. |
| 04:00 and 05:00 | Close audit responses, then qualification. |
| 05:01 to 10:00 | Open `T26` and collect paired uses strictly before the trial closes. |
| 10:01 and 11:00 | Adopt in `A26`. A subsequent incident leads to rollback `K26`. |
| 18:00 and 20:00 | Review would be due at 18:00. Policy authority ends at 20:00. |

Use `comparison.json` with `format` set to `chthonios-selection-comparison/1`. Set `policy` to the ID string `P26`. Give both `study` and `audit` as `{id,digest}` and include full `incumbent` and `challenger` descriptors. Include `explored` entries with `alternative,studies,reason`, `nomination`, `hypothesis` and `counterexample`. Map every audit scenario exactly once in `scenarios` with `id,circumstance,reason`. Provide `attestations` with `family,reason` for every relevant reserved case and control family, plus `representativeness`, `limitations` and an `uncovered` list.

Set `qualifiesAt` at or after audit close, then a later `trialClosesAt` and a still later `reviewAt` within policy limits. Collection ends at the first accepted entry at or after its deadline. An ordinary dated finding can establish that boundary. Positions order tied times. A result exactly at close is late. Supply a closed history before requesting advancement. A later request timestamp alone cannot close a sample. The CLI never uses the wall clock to advance the history.

Keep development, held-out confirmation and operational cases independent. Use every relevant reserved item. Keep variants of a case in one family. Preserve other circumstances, operational encounters and uncovered risks separately. A new label, path or round cannot make exposed bytes fresh. Prior registrations, references, hashes, reported inputs and ancestry matter. Off-record exposure, semantic duplication and session leakage still require human checks.

Commission IDs are dedicated across rounds. The entire next stage must fit the remaining budget before registration or trial opening. Charge every distinct start on those commissions, including development, construction, consumers, extra starts, failures and unauthorised attempts. Votes and assessments without a start cost no attempt. Closing frees unused capacity but preserves every start and the comparison place. A new comparison needs fresh reserved families. Limits continue across rounds until a new policy. They never prevent protective action by an authorised actor.

## Read qualification and run the trial

Inspect each round's `qualification` and `benefit` separately. `pending` means the sample is still open. A closed sample can be `blocked` or `passed`. Use `rows` for the scheduled evidence, `families` for repetitions within each family, `counts` for totals and thresholds, and `reasons` and `dependencies` for what to investigate. Missing or invalid required returns remain unresolved. A second attempt or new late response cannot fill the reserved place. A diagnostic gap alone need not invalidate a required comparison.

For **work**, compare exactly two configurations with the same reusable change across cases. The first finding with the fixed card must be eligible for each required held-out slot. Verify actual settings, use, required criteria and ceilings. The independent controls must establish that the card accepts both valid forms and rejects the damaged one. Verify any judges required by the card against their own rubric references. Check `forecasts`, `preferences` and `protectedUses` separately. An independent breach by the challenger can block a trial even when local marks look good.

For **cards or judges**, compare independent decisions on each original, damaged and equivalent answer against its own reference. Judges need both reference values. Agreement can still be wrong. The parent benchmark remains visible but its configuration runs need not be collected. Only the reserved controls qualify the evaluator.

In either case the challenger must pass throughout. Correcting an incumbent miss wins a pair. If both pass, it ties. A loss, two misses or any unresolved required pair blocks advancement. A family earns at most one win even after repeated improvements. A family with both improvements and adverse results is mixed and blocks advancement. Keep absolute counts and never compute a rate from zero exposure.

### Freeze the operational work

A `trial` decision reserves a new sample while the incumbent stays preferred. See `pilot.json` and its [complete schedule builder](../test/selection/pilot.js). Supply `pilot` with `closesAt` matching the registration, `first` set to `incumbent` or `challenger`, `producerPath`, `consumer` containing `instructions,settings,answerPath,outputPath`, and `cases`. The starting side alternates by family.

- Reserve one case per fresh family. Give each `id,family,rationale,circumstance,attestation`, case `inputs` with header sources, paths and hashes, `checker`, `observer` and an `assessor` unless comparing judges. Give `producer` and `consumer` commissions `id,actor,grant,recipient,reason`. Add `task,requested` to the producer.
- Reserve `incumbent` and `challenger` sides. For work, each has a `producer` with `trial,finish,facts`. For evaluators, place one `common` producer on the case instead. Each side names an `assessment` or, for judges, a `vote`. Each side's `consumer` reserves `trial,finish,outcome,provenance,safeguards` plus `applicability` when required. Use fresh IDs for all reservations.
- Issue actual commissions and follow the terms in `pilot/selection.json` under `result.pilot.cases`. Issue the consuming commission only after the output exists. Retain the exact bytes and verify their hashes against the named outputs. Observe the scheduled order and first returns. Permit refusal of unsafe work. Leave the missing slot visible.

Verify every prepared `work/` tree before handoff. For trials and benchmark attempts check `task.json` and every `inputs/` path against the private receipt's `taskSha256` and `request.inputs`. For evaluation packets check the entire registered manifest and digest. Reject missing, extra or changed files. Use a separate isolated session each time, controlling access to prior work. Give only that session's `work/` tree. Keep receipts, assignments, labels, other returns, references, indexes and reports private.

### Deliver and check both sides

Use the same recipient, task, instructions, ordered inputs, settings and filenames except for the contribution being tested. Verify the retained preparation **and** reported actual use for each of two distinct successful consuming trials under the same commission.

| Role | What reaches the recipient |
|---|---|
| Work | Each side's own named output, after both local first findings meet the requirements and issue the pinned expectation. Never hand over a known unsafe answer to improve a comparison. |
| Card | The same common answer followed by one neutral advice file. The same independent assessor applies both cards consecutively at one evidence cutoff. Preserve the second application's retrospective flag. `met` maps to accept and `missed` to investigate. |
| Judge | The same common answer followed by one neutral advice file. Get separate independent votes on the pinned rubric with units, personas, factual citations and session accounts. A vote matching `target` maps to accept, otherwise investigate. |

For evaluators, declare `pilot.advice.accept` and `pilot.advice.investigate` as separate `{ref,path,sha256}` bindings to distinct header sources. Both use `advice.txt`. Hash exactly the UTF-8 bytes `accept\n` and `investigate\n` respectively, including one LF. Give each recipient only the applicable file. Check which recommendation was actually delivered against the issued assessment or vote. Reusable advice bytes alone never prove exposure.

After each plan finishes, an independent observer cites the retained plan and records the outcome, safeguards, applicability if required and a separate `evaluation/1/provenance` observation with unit `use`. Require operational provenance on both sides. Simulated, unknown, conflicting, disputed or untraceable uses earn no operational credit. Keep all counterevidence. A missing observation leaves the outcome unknown.

Require one eligible direct use per side. A second applicable use started before close can invalidate attribution even if an attachment reveals it later. A genuinely later use starting at or after close stays outside the sample. Follow it separately. If identical work bytes or identical advice yield different outcomes the pair is unresolved, even if other families already meet the win threshold. Every scheduled pair must resolve, both sides must meet the safeguards and ceilings, and the challenger must meet every beneficiary requirement. Savings cannot compensate for a breach.

## Decide, monitor and reverse

Use `chthonios-selection-decision/1` with the common fields plus `policy,action,uncertainty,alternative,proposal,supports,refutes`. The last two arrays cite distinct earlier observation IDs. Optionally name an effective independent `resolution`. For `trial` and `adopt` give one `{id,reason}` in `constraints` for every prose constraint. The CLI recomputes the checks. No declaration supplies a score or overrides failed evidence.

| Action | Additional fields and effect |
|---|---|
| `trial` | `round` and `pilot`. Open once after qualification passes and before trial close. |
| `adopt` | `round` and `monitoring` with independent `observer`, `instructions` and a future `reviewAt` no later than the registered date. Both stages must still pass after trial close. Close the round, prefer the challenger and bind the displaced incumbent as fallback. |
| `retain` or `revise` | `round`. Use the `close` right to end the comparison without changing the choice, even if eligible. A revision needs a new comparison. |
| `rollback` | `target` is the latest standing adoption, including a suspended one. End it and any open comparison. Restore the direct predecessor only if eligible. Never skip a retired fallback. |
| `retire` | `target` is the policy for the starting assumption, or the registration or adoption for a challenger. Remove it and close an affected comparison. To retire the incumbent, first roll back or include `stop: true` to leave no preference. |
| `withdraw` | The panel targets the policy ID in `target` and ends the mandate and any open comparison. |

The example's `choice.json` and `rollback.json` show the different requests. A delegate may decline to advance. Protective decisions require their own authority but no demonstration of a fresh winner. When no fallback remains, refer the gap to the panel. A goal change or stranded ancestor can end reliance. Replacing terms, delegates or the circumstance definition in the same scope requires a new policy naming `replaces` with `policy,state,reason` after the prior policy is `withdrawn` or `expired`. A new revision needs its own mandate. Earlier wins never transfer.

### Report an incident

Follow the adopted method in later work. First record the later consuming trial, its retained result, independent outcome evidence, provenance and applicable checks. Then append an ordinary observation targeting the adoption as `subject`. The example's synthetic report is one JSON Lines entry.

```json
{"kind":"observation","id":"later-report","pos":195,"at":"2026-12-15T11:00:00Z","actor":"incident-observer","goal":"I1","trial":"later","subject":"A26","source":{"trial":"later","output":"plan"},"measure":"selection/1/incident","unit":"use","value":"adverse","supports":["later-outcome"],"reason":"Check the retained plan.","circumstances":"selection/1/{\"producer\":\"op-1-challenger-answer\",\"decision\":null,\"circumstance\":\"indirect\"}\nChecked the synthetic plan against the answer."}
```

Use `adverse` or `favourable`. Cite direct outcome evidence. The first line of `circumstances` is `selection/1/` followed by compact JSON naming the producer trial, `decision` and circumstance key. For work the decision is null. For advice give the assessment finding or vote ID. Add LF and a nonblank account. Use the appointed observer or another independent agent. Each consuming trial counts once even with several reports.

An unresolved adverse report or a verified breach suspends reliance. Even a favourable report can reveal a breach. Verification can show the use fell outside scope, involved another method or met all requirements without conflict. An independent reviewer can uphold a challenge to attribution. Preserve the account and recheck all remaining evidence. A separate verified breach persists. A later success or response alone cannot clear it.

### Review the chain

Use [ordinary challenges and independent resolutions](review-goal.md#authority-and-review). Target the policy finding `P26` to contest the rule, `R26` for the comparison, `T26` or `A26` for the decision, or the exact grant, registration, observation or incident ID in dispute. A grant challenge appears under `mandateDisputes`. Only the ordinary authority rules can alter its effect.

Open or upheld disputes on necessary evidence can suspend every dependent choice, including later adoptions that relied on the disputed incumbent. Trace the observation citations. Independent corroboration may still support a result. Removing disputed evidence cannot turn conflict into a win. Check `reliance.holds`, `reliance.fallback`, `gaps`, `investigations` and each actor's `actions`. No automatic switch occurs. Dismissal can restore reliance only after all checks pass. It cannot undo a rollback, retirement or policy end. At the review deadline the adoption goes on hold. Silence never renews it.

Plain review reconstructs each event from its original prefix and exact evidence bindings before computing current eligibility. Compare the actor's authority at issue and now in `history`. With `--from A26`, inspect `issued.record` and `issued.finding` alongside `current` and `changes`. Follow differences by section, ID, family, old and new values and reasons. Later attachments and observations can change current reliance while the decision as issued remains intact.

## Measured cost

The [installed driver](../scripts/selection-example.js) measures fixture generation up to each first selection review. The timed review includes process startup, verification and stdout capture. It excludes parsing in the driver, the later incident, comparison and rollback, and the denied adoption in the simulated control. Bytes include the final LF. The first two samples use the installed CLI throughout.

The larger fixture generates the schedule in process before running one installed review. It sets 200 repetitions across three cases and two configurations, 400 attempts per benchmark commission and parent grant, and a policy limit of 1,240 before sealing. Three construction starts are charged. All **1,200 benchmark slots are pending** with zero starts or returns. Of 600 unresolved pairs, 400 are held out in two families. This measures replay of a schedule. It does not measure 1,200 completed executions.

| Host, Node v20.20.2 arm64 | Synthetic sample | Starts | Generation | Review | JSON bytes |
|---|---|---:|---:|---:|---:|
| macOS | Adopted | 31 | 10,299 ms | 450 ms | 311,751 |
| macOS | Simulated, blocked | 31 | 8,975 ms | 406 ms | 310,879 |
| macOS | Pending schedule | 3 | 1,057 ms | 421 ms | 4,173,530 |
| Linux container | Adopted | 31 | 13,474 ms | 584 ms | 311,751 |
| Linux container | Simulated, blocked | 31 | 12,275 ms | 521 ms | 310,879 |
| Linux container | Pending schedule | 3 | 1,201 ms | 553 ms | 4,173,530 |

Allow space for the full JSON output. These are individual runs on one machine with a temporary offline installation. Generation and replay depend on host load, file access, evidence volume and the depth of the history. These samples establish no performance guarantee.
