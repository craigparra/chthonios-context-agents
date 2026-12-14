# Phase 2.4 — Repeated benchmarks and held-out cases

**Proposed 15 December 2026.** The secretariat needs to know whether changing the way an agent works helps the next participant achieve a goal, how often the change helps, and where it makes things worse.

This phase connects the [Chthonios vision](../../chthonios-vision.md#regenerate-the-work-and-compare-alternatives), [delegated work](../../review-goal.md), [portable trials](../../trial.md) and [versioned scorecards](../../scorecard.md). The CLI and comparison rules below are proposals.

## What the secretariat should be able to say

> We replaced the analyst's dependency skill. Both configurations answered the same questions in fresh sessions. The candidate met the requirements more often on the examples we developed it against. On unfamiliar contracts it helped in one case and hurt in another. The evidence for a third comparison is incomplete. Here are the original answers, the assessment of each one and what the architects subsequently did.

An agent should be able to challenge that account. Did we repeat a single easy question often enough to dominate the result? Did a model revision change during the experiment? Did the reviewer omit the run where the candidate failed? Did the benchmark reward a distinction that made no difference to the architect?

The board owns the purpose and constraints. Agents organise trials, gather evidence, assess the work and raise challenges. Nobody on the panel needs to mark the cases.

## Approaches

| Approach | Benefit | Limitation |
|---|---|---|
| Collect old assessments and compare their totals | Useful for discovering hypotheses immediately | A coordinator can select the sample, rules or best attempts after seeing the outcomes. |
| **Register a paired experiment, prepare each attempt and replay the evidence** | Defines the comparison before results exist. Missing trials remain visible and ordinary harnesses can participate. | A coordinator must sequence the review and isolate sessions. |
| Launch and judge agents inside a benchmark runner | Can automate large batches on a supported runtime | Requires credentials, execution policy and runtime adapters. The evaluation method becomes harder to use with a different harness. |

Use the second approach. An existing review can motivate a benchmark. Its old results cannot become fresh independent trials by changing a label. Keep the execution boundary from Phase 2.2 so the future agent server can coordinate the same process.

## A first experiment

The [existing A1/B1 fixture](../../../test/trial/fixtures.js) changes the graph given to one analyst. It records one false positive and then zero. Under the [second scorecard](../../../test/scorecard/fixtures.js), B1 remains unknown because nobody measured missed readers. The model build is also unknown. Both permitted attempts were used. That history is a reason to investigate.

Use a separate synthetic review with fresh authority. Ask whether changing one skill revision improves consumer impact analysis. Keep the exact goal, directive, scorecard, analyst, question, graph bytes and declared model settings fixed within each pair. Check both false positives and missed readers with positive exposure. Have a checker collect the observations independently. Include at least one case where naming nobody falsely appears attractive.

For a small demonstration use three case families, one case each, two repetitions and two configurations. The development family covers the familiar Billing and Volume Metrics distinction. Hold back two independent contracts, one with an indirect reader and one with an uncertain mapping. This gives 12 planned attempts. Each case has its own commission for four attempts under a grant that allows that many. Keep expected results and adjudication material outside the supplied files.

Here is an illustrative report. These numbers specify a test scenario.

```text
                                       Both   Baseline   Candidate   Both
Partition       Families    Pairs       met   only met    only met   missed   Unresolved
Development            1        2         0          0           2        0            0
Held out               2        4         1          1           1        0            1

Unresolved pair    Candidate attempt failed before returning an answer
Later use          One met assessment contradicted by an independent observation
```

Use both repetitions of the indirect-reader case for the candidate-only and both-met outcomes. Use the uncertain-mapping case for the baseline-only outcome and the failed attempt. In a separate, later trial an architect consumes one passing analysis. The registered expectation was that the architect would identify all affected readers. An independent observation records a missed reader.

The development improvement did not repeat consistently on the reserved cases. Four held-out pairs represent two families. Repeating a case tells us about variation within it. It does not give us another independent contract. The later observation remains a separate result.

## Coordinator workflow

```sh
chth-ctx benchmark define review.jsonl card experiment.json --out study
chth-ctx benchmark prepare study/review.jsonl study 1 --at 2026-12-15T01:00:00Z --files case-a --out prep-1

# Transfer only prep-1/work to an isolated session. The harness returns files and a result.
chth-ctx trial record study/review.jsonl prep-1 result-1.json --files returned-1 --out run-1
# The checker appends independent observations to run-1/review.jsonl.
chth-ctx scorecard assess run-1/review.jsonl card request-1.json --run run-1 --out assessment-1

# Carry assessment-1/review.jsonl forward for the next preparation.
chth-ctx benchmark review assessment-1/review.jsonl study evidence.json
```

The last command works during an experiment. With only the first attempt recorded, the other eleven are still in the report. The CLI never launches a model, runs supplied code or fetches a reference. It neither calls an evaluator nor introduces another route for scoring Statement evidence.

### Define the comparison before work starts

The coordinator supplies a strict, versioned JSON declaration and a sealed Phase 2.3 card. Bind the following decisions.

- **Purpose.** Give the experiment a fresh registration ID, the authoring agent, UTC instant, hypothesis, intended beneficiary, circumstances and a result that would count against the hypothesis. Name the corpus and exact goal revision. Recover guidance, constraints and ancestry from the review. Verify the card and keep its full digest and definition fixed.
- **Cases.** Give each case a unique ID, a family ID, a development or held-out assignment, a reason it represents the intended use, an existing commission and an ordered list of inputs. Each input has the reference, logical path and SHA-256 used by `trial prepare`. Mark the material that distinguishes this case from shared context. Require at least one case-specific input per case.
- **Configurations.** Give one baseline and one or more candidates distinct IDs. Declare the baseline's complete operational instructions and requested settings. Each candidate replaces named settings, the instructions or selected input bindings at existing logical paths. A changed graph can therefore be tested in one study and a changed skill in another. Resolve replacements explicitly for every case. List the actual planned differences for each comparison. Reject a candidate with no effective difference on a case. Report multiple changes as a combination.
- **Repetitions.** Supply a common integer count of at least two and a schedule seed. An optional list of one runtime seed per repetition applies equally to every configuration in that repetition. Keep the schedule seed separate from any model seed.
- **Evaluation.** Name the assessing agent in advance. Require a declared agent distinct from every performer. Use the same assessor and scorecard throughout. Preserve overlaps, independent judgement requirements and observer exclusions from Phase 2.3. No expected answers, credentials or private checker instructions belong in a case or task.

Require the registration time to be at or after both the latest review entry and the card definition. Apply the existing mandate checks at registration. A case uses one dedicated commission for the card's exact goal across all configurations and repeats. Derive the same performer, task and requested output from that commission. Verify that its permitted references cover every variant, and that remaining attempts cover the schedule under the existing per-commission rules. Reject duplicate commissions across cases. Require each reference to identify the same bytes throughout the schedule. Registration grants no authority and reserves no attempt.

Write a private `benchmark.json` with the original declaration, verified card, resolved conditions, schedule, exact review prefix and digest. Append one ordinary `finding` to a copy of the review, targeting the goal. Its versioned method identifies the benchmark digest. The finding records the hypothesis, its limitations and the proposed test, with empty evidence lists. It makes the registration visible and challengeable before any attempt starts. Generate it after sealing the benchmark to avoid circular hashing. Save the successor as `review.jsonl`. Reconstruct and verify both records before reuse.

### Reserve unfamiliar cases

Keep all cases from the same underlying incident, contract family or derivative source in one partition. Require at least one family per partition. A family label is a coordinator assertion. Reject a family present in both partitions. Require case-specific references and digests to belong to a single family, including after candidate substitutions under different names. Reject declaring the same material as both shared and case-specific. Shared tools and genuinely common context may cross the boundary.

Reject held-out case material already recorded as consumed before registration in the supplied review. Check actual input references and trace earlier outputs back to their inputs. Never infer use from a commission alone. Keep unobservable prior use explicit. Phase 2.1 history alone cannot establish byte identity for unrelated references.

After registration, the only planned exposure is use of the assigned material by the registered attempt in its scheduled turn. An extra rehearsal counts as exposure even on the correct commission, by the same analyst and within the same family. An attempt that accesses a reserved case early also exposes that family. A scheduled attempt that executes correctly but fails its task still counts as a planned exposure.

For any such unplanned exposure, mark later starts in the affected family as compromised. Their pairs stay in the scheduled totals as unresolved. A later use cannot retrospectively expose an earlier session. Stop tracing an input path for exposure when it reaches an answer produced by an assigned trial. Ordinary consumption of that answer is downstream use. A consumer that separately reads the original reserved material still exposes it.

The coordinator holds the files, schedule, scorecard, observations and reference answers separately from the performer. Supply a fresh isolated workspace and session per attempt, including repeats. Before releasing a task, check the commission text, instructions, filenames and permitted inputs for clues. The CLI can check declared identities and observed use. It cannot establish that a participant has never seen a case elsewhere, detect an undeclared semantic duplicate or prove that a session has no memory.

Once a held-out result has informed a change, use a fresh reserved family to test the revision. Subsequent use of the revealed case is useful development evidence. Reusing the original card or benchmark digest cannot restore independence.

### Schedule and prepare

Expand the design into one slot per case, repetition and configuration. Each slot has a one-based number, a unique trial ID fixed before registration, and a complete initial trial request apart from the proposed time. Use a deterministic, versioned ordering based on the schedule seed. Run the development partition first. Within each partition vary case order between repetitions and rotate the starting configuration for each case across repetitions. With two configurations and two repetitions each gets to go first once. Preserve the schedule itself so the order remains auditable. The builder specifies the byte encoding and fixed test vectors.

`benchmark prepare` verifies the registered study against the latest accepted history. Require the next scheduled slot and a proposed time at or after the latest record. Reuse the trial preparation engine with the slot's explicit inputs, settings and instructions. Every attempt begins from its own declaration. Never inherit a previous answer, actual configuration drift or a performer's session. The slot ID belongs only in the private receipt and coordinator records. The performer receives the ordinary `work/` tree.

Use one coordinator and sequenced attempts initially. The next slot is the lowest numbered slot with no recorded start. Wait for all starts on the study's commissions to finish before preparing it. A failure consumes its slot. Preparation alone consumes nothing. Rebuilding a lost preparation before a start cannot create a second trial. Recheck remaining authority for the individual attempt at preparation and retain the actual start check at capture. Report intervening withdrawals or additional starts against a designated commission.

If the coordinator bypasses the schedule, keep the evidence and resume where authority permits. A start that precedes a required earlier finish disqualifies both the premature slot and each displaced slot from controlled comparisons. If slot 3 runs before slot 2, finish 3, prepare 2 and then resume at 4. Slots 2 and 3 remain unresolved. An extra start outside the schedule consumes the usual allowance, fills no slot and triggers the exposure check. Unaffected work stays eligible. Running out of authority leaves the remaining work visible as incomplete.

Before preparing the first held-out slot require every development slot to have finished. The registered candidate, card and cases stay fixed. Any adjustment requires a new registration. Missing assessments remain visible and never unlock a replacement attempt. The study can always be reviewed in a partial state, including when authority expires. These controls govern the coordinator workflow. Detect departures in recorded histories even when somebody used `trial prepare` directly.

### Capture and assess

Keep `trial record` and `scorecard assess` unchanged at their public boundaries. Each performer reports what it actually used and returned. The checker supplies measurements. The assessor issues a finding using the pinned card, exact execution and the latest accepted evidence at issue. Follow normal challenge and resolution procedures.

For each assigned trial the **first finding targeting its start with the registered card digest** is the primary assessment. Identify it in the accepted history by the exact Phase 2.3 method format and position, independently of which attachments are supplied. Verify that exact record by replay. A later reassessment may illuminate a mistake and stays visible. It cannot take the first one's place, even if the first attachment was omitted, its assessor differed, its evidence was retrospective or the run was missing. Flag those cases as unresolved for the controlled comparison.

Treat any open or upheld challenge targeting the primary finding directly as a dispute that makes the pair unresolved. Keep an independent dismissal visible and restore eligibility if every other check passes. Report challenges to the registration, underlying mandate or observations separately. Preserve the existing distinction between challenging a decision and changing its effect.

## Review the evidence

Supply an explicit index of run and assessment directories. Resolve its relative paths under the index directory using the existing safe file rules. Keep paths out of persistent identities and reports. This allows a large experiment to travel without putting every path on a command line. Accept an empty index for an initial status report. No directory search, automatic downloads or privileged service access.

### Verify the records and the design

1. Verify the complete accepted history, original registration prefix, sealed card, schedule and exact registration finding. Reject a changed definition, divergent review or substituted finding. Later changes of authority never rewrite the registered terms.
2. Match each supplied run by trial ID and execution digest and each assessment by its exact finding. Verify retained files, cross-run bindings and assessment reconstruction with the existing readers. Include failed and unassessed runs in binding checks. Require the corresponding run when supplying a run-backed assessment. Reject duplicate, unrelated, ambiguous or corrupted supplied records. A missing directory named in the index is an error. A scheduled record omitted from the index is a visible gap.
3. Compare the accepted history with the entire schedule. Validate start and finish order, including actual preparation prefixes containing the registration and earlier required finishes. Identify unplanned starts on the dedicated commissions, early held-out use, wrong commissions, reused IDs and substitutions. Never fill a planned slot with a nearby trial. Do not create extra repetitions from unsolicited attempts.
4. Compare each preparation with the frozen request and each reported execution with the preparation. Show exact expected and reported actor, task digest, inputs and digests, settings and their differences. Require matching task and actual input use, including bytes. A matching alias alone leaves an unknown build unknown. Preserve unknown, inapplicable and explicitly empty settings separately. Report deviations even when execution succeeded.

Keep valid but out-of-design work in the report with reasons. A wrong planned setting, unknown use of a required input, missed scheduled order, invalid actual authority, unverified run or unresolved required control prevents a controlled comparison. A supplied record that fails verification stops the command. This separates unreliable evidence from a reliably recorded unsuccessful attempt.

The study commits to explicitly fixed and varied settings. For a deliberate change require known values on both sides at registration. An optional per-repetition seed replaces the seed for all configurations and cannot also be a candidate change. A missing or null setting cannot serve as a declared control. Every declared control must match the report.

For unspecified settings, compare both actual reports using the trial rules. Explicit inapplicability and an empty list are known states. For example, an inapplicable persona on one side and a named persona on the other is an unplanned difference and makes the pair unresolved. Omission or null on either side leaves a gap. Disclose that limitation without disqualifying the pair on an unspecified field. Never report that all conditions were identical when some are unknown.

### Report planned work before summarising outcomes

Show one record per slot in schedule order. Keep separate fields for execution state, authority, record availability, control checks, scorecard status, challenges and later use. Include trial, commission, card, execution and finding identities where available. Distinguish unstarted, unfinished, failed, completed without a supplied run, unassessed and assessed work. List missing primary assessments by finding ID when known. Report supplied per-run costs and durations with unit, source and coverage. Never turn unavailable costs into zero or add different currencies.

Form one comparison for each candidate against the baseline on the **same case and repetition**. A shared baseline counts once in the execution inventory. One invalid candidate need not invalidate a different candidate. A missing or invalid baseline affects all its comparisons.

| Baseline | Candidate | Paired result |
|---|---|---|
| Met | Met | Both met |
| Met | Missed | Baseline only met |
| Missed | Met | Candidate only met |
| Missed | Missed | Both missed |
| Any other combination or an ineligible attempt | Any | Unresolved, with reasons |

Require successful, conforming, verified executions and eligible primary assessments on both sides for the first four rows. A failed execution remains an operational failure even if a partial output received a favourable assessment. Report the failure counts by configuration alongside the quality comparisons. Missing work never improves a denominator.

For each partition and candidate show the five counts, planned pairs, resolved pairs, represented cases and distinct families. Break them down by family and case. Show the distribution of required criterion results across repetitions, including variation on the same case. Keep diagnostic measurements separate. All five counts must sum to the scheduled pairs, including when no trials ran. Report the baseline and each candidate separately for execution totals, failures, gaps and measured resources. No combined development and held-out score, weighted ranking, statistical confidence claim or automatic winner.

### Follow the outcome beyond the benchmark

For every verified primary assessment, preserve its expectation and use the Phase 2.3 follow-up rules through the latest accepted history. Show subsequent independent support, contradiction, unresolved observations and out-of-scope use separately from prior use and missing attribution. Keep exact links to the consuming trial and evidence. Flag a consumer shared by several assessed outputs so one downstream outcome cannot appear to be several independent successes.

Label a use as observed downstream work. The history may describe another synthetic exercise. Do not infer a production effect from a successful simulation. If the card made no prediction or there has been no observable use, say so. A later review can add downstream evidence and surface challenges without changing the issued local assessment. The goal, registration and individual findings remain open to challenge under the existing process.

## Acceptance and limits

- Reproduce the example from a temporary installed package with synthetic records. Verify slot order, balanced starts for two repetitions, registration before preparation, all 12 attempts, the five counts per partition and a later contradiction. Demonstrate a report before the first attempt and after a failure.
- Check that case aliases, identical bytes under new names, effective input substitutions, accidental holdout exposure, omitted findings, alternate scorecard revisions, a stale grant, unexpected setting drift and a repeated baseline cannot manufacture an improvement.
- Replay after relocating the complete experiment and permuting the evidence index. Expect deterministic JSON with stable evidence references. A single changed byte in bound history or retained output must fail verification. Preserve previous review, trial and scorecard formats and command behaviour.
- Use explicit local files, strict versioned records and Node 20 on macOS and Linux. Follow the existing safe file, fresh output, digest and bounded diagnostic conventions. Successful reports, including unresolved experiments, exit 0. Invalid data or I/O exits 1. Usage errors exit 2.
- Keep one accepted history. Avoid reopening the same run for every pair. Measure report cost on a generated larger schedule and disclose limits before claiming support for thousands of full executions. No public release, model spending, persistent scheduler, graph vocabulary or other repository changes.
- The builder owns module boundaries, exact field spelling, deterministic ordering details and internal reuse of existing readers. The implementation plan must include executable examples and explicit tests for the failure modes above. Phase 2.5 will evaluate the evaluators. Phase 2.6 will govern selection and promotion.
