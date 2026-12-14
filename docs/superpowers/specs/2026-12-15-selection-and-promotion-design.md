# Phase 2.6 — Selection and promotion

**Approved 15 December 2026.** Which approach should the secretariat use for this goal in these circumstances? What evidence would justify changing its mind?

The panel sets the outcome, limits and rule for changing course. An authorised agent can act on that rule, explain the choice to a successor and reverse it. The panel never has to mark an answer. This is the selection step in [the Chthonios vision](../../chthonios-vision.md#regenerate-the-work-and-compare-alternatives).

## A decision we can defend today

In the [benchmark example](../../benchmark.md#run-the-example) the revised research skill won both development comparisons. On the reserved cases each side won once, both met the requirements once and one pair remained unresolved. The [evaluation](../../evaluation.md#run-the-example) found seven forecasts. Six had no observed use. The one independently corroborated outcome contradicted its forecast. The analyst listed Ledger and the architect omitted it from the plan.

Keep the incumbent. Investigate the handover. Was Ledger being migrated separately? Would explicitly carrying the evidence for each indirect reader into the plan help? Neither the omission nor a second observer of that same omission tells us which skill would have served the architect better. We also saw these results before choosing a promotion rule. Use them to design the next comparison.

A later decision might read like this.

> For indirect dependencies in routine order changes, prefer research B to A until the next review. B passed every reserved requirement. In four new families the plans met the architect's goal only with B twice and with both versions twice. No plan was worse with B. The change stayed inside the cost limit. A remains the fallback. Reopen the decision if a plan misses a confirmed reader. Critical migrations have their own mandate.

The four-family trial is illustrative. The evidence about Ledger comes from the existing example.

## Approaches

| Approach | What changes | Trade-off |
|---|---|---|
| **Staged, delegated promotion** | A reserved comparison can earn a bounded trial. Evidence of benefit in use can earn adoption. An authorised agent makes each decision. | Takes longer and requires comparable use of both alternatives. |
| Benchmark-led promotion | The benchmark winner becomes preferred immediately. Monitor the consequences afterwards. | Quicker, with greater exposure to a misleading scorecard or unrepresentative benchmark. |
| Recommendation only | An agent submits a recommendation for a separate approval each time. | Preserves central control and limits the secretariat's ability to act within its mandate. |

The first approach was chosen, including challenge and rollback. Apply it to work configurations, scorecards and judges. Preserve the existing boundary between offline adoption and changing a live system. The specific rules below are proposed design choices for the first version.

## What adoption means

The portable [review](../../review-goal.md) records a preference for the next matching commission. A coordinator can ask what is preferred, which exact alternative was displaced, why, under whose authority, what remains uncertain and when to reconsider. A preference neither creates a commission nor authorises a start. The coordinator still checks the actual assignment, permissions, budget and safety of the work.

Use one scope per combination of corpus, exact producer goal revision, stable circumstance key and role being filled. Roles distinguish producing the answer, assessing it with a card and judging one specific rubric. Include the rubric digest in the last role. Bind the beneficiary, consuming goal revision, circumstance definition, inclusions, exclusions and outcome test to the policy for that scope. Reuse the same key and definition across comparisons. A different goal revision needs a fresh mandate. A child success never becomes a parent success.

Look up an exact scope only. Report the definition with the answer. A coordinator must establish that the new work belongs there. Unknown or overlapping circumstances require judgement. Never resolve them by recency, a broad match or a global ranking. Changes to a definition require an explicit replacement policy. The CLI cannot detect two differently worded names for the same situation.

One accepted history orders all events. The following three records answer different questions.

| Record | Responsible participant | Question |
|---|---|---|
| Policy | Panel | What may change, who may decide, and how much evidence and risk are acceptable? |
| Registered comparison | Secretariat agent | Which exact alternative, cases, controls and counterexample will test that rule? |
| Decision | Authorised agent | Given what we knew then, what did we choose to do and why? |

A rule can cover several successive comparisons. Only one comparison can be open in a scope. An agent may explore thousands of variants in development. Nominate one challenger against the current incumbent before revealing any confirming results. Record the explored alternatives, earlier study references and reason for nomination in the private comparison. A new challenger, a tuned revision or a second attempt after a loss requires fresh reserved families. Carry earlier losses and withdrawals forward. A succession of attempts supplies no statistical guarantee.

## How the coordinator works

Use explicit local paths. Here a coordinator has already assembled a review, the proposed policy and an empty index. After each write, add the resulting directory to the index and carry its successor history forward. The filenames below identify successive accepted histories.

```sh
chth-ctx selection define review.jsonl index.json policy.json --out mandate
# Register a fresh benchmark and its evaluator audit on mandate/review.jsonl.
# Add the study and audit to the index before collecting answers or votes.
chth-ctx selection register audit/review.jsonl index.json comparison.json --out round

# Run the registered work through the existing tools and an isolated harness.
chth-ctx selection review checked.jsonl index.json POLICY_ID
chth-ctx selection decide checked.jsonl index.json trial.json --out pilot

# Collect the bounded operational comparison on pilot/review.jsonl.
chth-ctx selection review observed.jsonl index.json POLICY_ID
chth-ctx selection decide observed.jsonl index.json adopt.json --out choice
chth-ctx selection review later.jsonl index.json POLICY_ID --from DECISION_ID
```

The read-only report gives the current incumbent, fallback, outstanding obligations, eligibility for each action and reasons. A favourable report leaves the choice to the delegate. A delegate can decline a qualifying change. A delegate cannot override a failed requirement by writing a persuasive explanation.

### Panel policy and authority

Require a fresh ID, panel as actor, reason, approval reference to an earlier panel directive or declared source revision, scope, exact initial incumbent, outcome and constraints. Give the rationale for that starting point. Call it the starting assumption and keep it distinct from an earned adoption. Pin these terms before registration.

- Name the declared agents and their permitted actions individually. Use separate rights to register a comparison, open a trial, adopt, close without adoption, roll back and retire. Set UTC validity windows inside the policy window, including the start and excluding the end. No onward delegation in this version. The panel can withdraw a policy at any time. Changing delegates or rules requires replacement.
- Set explicit positive integer minima for distinct confirming families, families showing improvement, independent control families per required defect class, operational families and operational family wins. Specify the defect classes and consequence of each. Require at least one class. Set maximum comparisons per policy, families per operational trial, total attempts per policy and a latest review date. Reject inconsistent limits. No universal sample size or confidence claim.
- Specify the local requirements, permitted changes and protected conditions. For work, pin the independent card and its expectation. For evaluator changes, fix the decision being tested and an external beneficiary test. Require an explicit account of why comparing both sides is safe and what would require stopping. Record cost or time ceilings as exact measure, unit, source and maximum per applicable execution when needed. Report unmechanised constraints and require the deciding agent's reasoned statement about each before advancement.
- Fix what operational success means using a Phase 2.3 value or proportion test, optional applicability condition, exact recipient task and requested output. Declare any additional non-negotiable beneficiary safeguards as tests on the same use. A time saving can be the goal if quality is independently protected. Savings on an unrelated measure never compensate for missing a requirement.

Use an explicit, panel-approved selection policy as a narrow offline mandate. The ordinary finding linking it to the goal is only a pointer. Reconstruct the policy and verify its panel actor and scope before recognising any power. Leave Phase 2.1 grants and their historical meaning intact. Neither `commission` nor `manage-goals` carries a selection right. Commissioning every trial still requires the ordinary grant chain.

**One attempt budget spans all comparisons under a policy.** Count each distinct start on a dedicated construction, benchmark or operational commission once, including both producers and consumers, development work, failures, extra starts and unauthorised attempts. Charge construction starts already recorded when registering the comparison. Require dedicated commissions to be disjoint across rounds. A vote or an assessment without a separate start adds no execution. Show independent exploration and later monitoring separately. The policy cannot account for off-record work.

Before registration or opening a trial, check that recorded starts plus the entire remaining scheduled work for that stage fit the allowance. For an evaluator comparison the parent benchmark need not run, but any actual starts still count. Debit attempts as they occur, even on a closed commission. Closing a round frees unused capacity and never refunds a start. A new comparison consumes one comparison place even when later abandoned. Only a new policy resets the counters. Hitting a limit prevents further allocations. Exceeding it blocks advancement. Neither prevents a protective stop, rollback or withdrawal.

Recheck actor, action, scope, current goals and ancestors, time and remaining limits at each event, including the requested event's own timestamp. Show authority then and at the latest cutoff. An expired agent appointment prevents new acts. A valid earlier act remains on record. Ending the policy ends reliance on its preferences. No two active policies for one scope. A successor must name the latest policy, its closing state and the basis for continuing or changing the starting assumption. Never transfer an old win to a different rule.

The coordinator may register the test with an explicit appointment. The agent opening a trial or adopting must be independent of the compared performers, tested judges, card authors, assessors and the people or agents supplying decisive measurements, references or votes. Check both sides and the supporting evidence, including cited facts. Disclose overlapping roles. A new persona on the same participant gives no independence. The review records the claimed panel approval and identities. It cannot authenticate them.

## Register before seeing the results

Use a newly registered [benchmark](../../benchmark.md) and [evaluation](../../evaluation.md) on the same accepted prefix chain. The benchmark fixes the cases, schedule and primary card. The evaluation fixes the circumstances, controlled material, references, alternatives and respondents. Construction trials and reference evidence necessarily precede the audit. Keep the answers, labels and assignments private. Register selection before any scheduled benchmark preparation used for the comparison, start, assessment or reserved response, and before the audit closes. Check history positions, reserved IDs and actual receipts as they become available. A missing attachment cannot hide an earlier start or response.

Bind policy and predecessor state by digest, the verified study and audit by ID and digest, agent, instant, hypothesis, contrary result, exact identities and differences, nomination rationale, closing instants, family assignments and freshness attestations. Set a fixed close for qualification no earlier than the audit close. Require a later trial deadline and a review date within policy limits. Use the first accepted entry at or beyond each deadline as the boundary. An ordinary dated finding can mark it. Within an interval, history position orders tied instants. A record at the closing instant is late. The closing record must already be present in the supplied history before an advancement decision. Never use the wall clock or stop early on a favourable subset.

Use every reserved case and control in the declared circumstance. Freeze the mapping and rationale before seeing results. A relevant family cannot straddle circumstances or partitions. Show all other cases, unmapped material, development results, operational encounters and gaps separately. Unclassified reserved material that could belong to this comparison prevents confirmation. Explain the evidence for representativeness and any uncovered risks. A selected sample cannot establish prevalence.

Check family, case-specific references, digests and input ancestry against prior registrations and known uses in the supplied history. Include earlier rounds, controlled construction and reported actual inputs. Preserve the existing exemptions for genuinely shared context and the planned use of each set. Count derivative cases together. Require fresh, attested, independent held-out controls under Phase 2.5. Reuse, unresolved exposure or an unavailable earlier declaration needed to check freshness blocks confirmation. A later discovery can undermine an old conclusion. Genuinely later use cannot cause prior exposure. Report the limits of detecting semantic duplicates, off-record use and session leakage.

Old work can motivate a policy or an investigation. Never backdate a rule or reclassify an already observed result as confirmation. The existing example remains available through benchmark and evaluation review.

## What earns a limited trial

Rebuild the reports from source records. Evaluate the following rules at the registered close. Keep every relevant scheduled item in its denominator. Report pending items until close. A missing, failed, disputed, invalid or unresolved required comparison blocks advancement. A second attempt cannot fill its place. Diagnostic gaps alone do not invalidate required checks.

Use a conservative first rule. All required candidate checks must pass. Each family earns at most one win. It needs at least one strict improvement and no regression across all its scheduled comparisons. Report ties, losses, mixed families and gaps separately. A single adverse comparison remains visible and prevents advancement even if the family also has a win. Meet both the minimum number of distinct families and the minimum number with wins. The rule is deliberately demanding. A panel can revisit its suitability prospectively.

### A skill, model, persona or other work configuration

Require a dedicated two-configuration study with the incumbent as baseline, the exact challenger and the policy's fixed card. Identify each configuration by its resolved instructions, settings and shared material, including kit revisions, model revision, persona and tools. Pin any seed schedule. Keep case inputs separate from the method. Verify the same change applies across cases. Only permit reusable changes expressible on fresh cases. An improvement from replacing a particular contract in one case remains evidence about those bytes. A bundle of changes earns credit as a bundle.

Require the registered card to accept the original and equivalent answers and reject the damage on every relevant fresh held-out control. Require independent correct decisions on the corresponding rubric references for judges whose individual decisions the policy relies on. Use the closed ledger, registered responses, citations and verified independent contrasts. An inaccurate instrument cannot qualify work using its own marks.

Use the Phase 2.4 scheduled pairs. The first finding with the registered card in each slot must itself be eligible. Require actual settings and input use sufficient to verify the protected conditions and intended differences. Unknown versions cannot establish an exact match. Check each required criterion and execution ceiling independently. Require `met` on the candidate side throughout. A candidate-only success improves the pair, both meeting requirements ties it. A baseline-only success, both missing or an unresolved pair prevents progression. Show the separate Phase 2.5 forecast and preference evidence, including contrary operational results. An independently established candidate breach of a protected outcome blocks the trial. Missing downstream evidence at this point is the reason for running the trial.

### A scorecard or an individual judge

For a card compare the incumbent and challenger by complete sealed digest on the same registered controlled answers. For a judge compare the exact agents and declared personas answering the same rubric digest, unit and question. Pin both identities before collection. Compare each raw boolean with its own independent rubric reference. The target used by a card can differ from that boolean.

Use the Phase 2.5 held-out sets as the paired benchmark for this change. Count each original, damaged and equivalent answer once. Require both readings to resolve independently against a valid reference. Correcting an incumbent error is an improvement. Introducing an error or failing to resolve a required decision prevents progression. Require a correct challenger throughout, including acceptance of valid variations where the reference requires it. Apply the same family rule and defect coverage minima. For judges, insist on examples of both reference values on the chosen question. Agreement alone earns nothing.

The parent study supplies context and cases for examining coverage. For evaluator comparisons its scheduled configuration trials need not run. Their gaps and outcomes remain visible and carry no weight in the family counts. A controlled reading issues no forecast. The organisation must still find out whether receiving this advice changes the quality of the subsequent decision.

## What earns adoption

### Bound the trial before anyone starts

A `trial` decision records why qualification passed, the exact candidate, the incumbent and a private, fixed schedule of new operational cases. The incumbent stays preferred. Use fresh families separate from development, confirmation and controlled material. Register one paired comparison per family. Give every case a real circumstance, family, rationale, known input references and hashes, planned order, responsible actors and reserved trial, commission, finding and observation IDs. Identify future outputs by reserved trial and output name. Bind their hashes from verified runs when they exist. Declare all participants and external source revisions in the review header from the outset. Reserve both sides and all necessary roles. Establish the number of executions and use the operational close fixed at registration. Counterbalance order across families. A party must be able to decline unsafe use. Preserve the unfilled slot.

The schedule describes intended work. Use ordinary commissions, [trial preparation and recording](../../trial.md) and [scorecard assessments](../../scorecard.md). A consuming commission can only permit an output once that output exists. Reserve its ID and terms in the schedule, then issue it after the producer finishes. Use dedicated commissions and count every start on them, including extra starts and failures. Require preparations, starts, observations and finishes in the proper order after the trial decision and strictly before close. Use the first reserved return only. Detect earlier consumption, substitutions, hidden extra attempts and overrun. Keep unused reservations visible. Authority at the actual start, allowed inputs and commission limits are independent checks.

Run the two uses in isolated sessions with the same recipient, task, instructions, goal revision, conditions, requested result and ordered inputs except for the tested contribution. Require distinct successful consuming trials under one commission per pair. Compare verified receipts, retained bytes, reported actual use and settings. Use a single fixed order of inputs and identical filenames to avoid revealing the side. A harness must control access to previous results and confirm isolation. Give participants only the prepared work. The CLI launches nothing.

### Vary exactly the contribution under review

**Work configuration.** Commission two fresh executions on the same case with the registered configurations. Apply the pinned card to both under its ordinary first-finding rules. Require both to satisfy the local requirements for operational use before handover. Never commission deliberate reliance on a known defective answer to obtain a favourable comparison. An unsafe or missing side blocks the pair. After both findings, each recipient session must consume its own exact named output directly. Use the registered expectation for both.

Both local answers can pass while only one helps the architect. On a scheduled benchmark pair Phase 2.5 would report `no-preference`. Phase 2.6 compares the two subsequent outcomes for its own preregistered question. Leave the original assessments, forecasts and preference report unchanged.

**Scorecard or judge.** Give both evaluators the same fresh work. Measure the downstream effect of the advice they actually give. For example, the next agent receives the analysis and a recommendation to accept it or investigate further. Can it produce a defensible change plan within the permitted time? Both alternatives must be safe to try with the same independent safeguards. Never grant either method the power to release the work.

- Record one verified common work trial per case. For cards, require the first application of each pinned card to that run by the same independent assessor, with the same exact evidence prefix. Issue them consecutively with no intervening evidence. Preserve the retrospective flag on the second application. Both must precede either use. Require determinate summaries. Map `met` to accept and `missed` to investigate.
- For judges, reserve one direct observation per judge on the common answer with the registered rubric, unit, persona, earlier factual citations and separate session accounts. Use Phase 2.5 citation and independence checks. Pin the interpretation of the boolean against the rubric target. Require one valid vote from each before either recommendation is used. Keep the votes separate even if a combined card would report a conflict.
- For both, fix two neutral advice files in advance, one for each possible recommendation. Bind each to its own header source revision, exact bytes and digest. Supply the same common work plus just the applicable file at a fixed path. Verify from the recorded finding or vote which file each session actually received. Keep method names, votes, answer keys and other results private. Identical advice cannot earn a comparative win. Different outcomes on identical advice show variability and block a claim of improvement on that pair.

This tests a particular use of advice. A card may help decide when to investigate without earning any authority to certify its own accuracy. Neither method chooses the beneficiary test or judges the result. A shadow reading that nobody used can motivate a later trial.

### Count what happened to the beneficiary

Apply the fixed outcome and safeguard tests to independent direct observations of each consuming trial, citing its retained result after completion. Require independent evidence of applicability where specified. Follow Phase 2.5 rules for attribution, provenance and disputes, extending observer exclusions across both sides of the pair to include both evaluators, authors, local contributors, assessors, performers and deciding agents. Verify the source, timing and positive exposure where required. Require separate, independent `evaluation/1/provenance` observations for both uses. Retain conflicting observations and cited facts, including those under challenge.

Check all recorded uses starting before the operational close and their input ancestry for each contribution. Require exactly one eligible direct operational use per side. For advice, match the common work and recommendation together in the two scheduled sessions. The deliberately common work is the only shared answer allowed there. Reusable advice bytes alone never establish exposure. An additional applicable use, untraceable input, another competing contribution, controlled material, incompatible conditions or possible shared exposure prevents attribution. Report simulations, unknown provenance, prior use, out-of-scope cases and unfinished work separately. None earns operational credit. Never treat absence of an outcome as a failure by the beneficiary.

Determine when a use occurred from its start. A second applicable use begun before close invalidates the match even if a later attachment first reveals it. A genuinely new use starting at or after close stays outside the comparison. Report it separately for follow-up. Reuse alone cannot overturn the decision. A subsequent adverse incident can put it on hold.

Compare the exact bytes the recipient received. If identical work or identical advice led to different outcomes, the pair is unresolved and blocks adoption even when other families already supply enough wins. Preserve both measurements. Two successes with identical inputs tie. Two misses still fail the outcome requirement.

| Incumbent outcome | Challenger outcome | Effect |
|---|---|---|
| Missed | Met | One win if the contribution bytes differed, otherwise unresolved |
| Met | Met | Tie |
| Met | Missed | Regression for different contributions, otherwise unresolved. Stop in either case. |
| Missed | Missed | Beneficiary still failed, stop |
| Unresolved | Any | Insufficient evidence, keep the incumbent |
| Any | Unresolved | Insufficient evidence, keep the incumbent |

Require every scheduled pair to resolve, every protected safeguard on both sides to pass and every challenger outcome to meet the goal. A disputed requirement, an overrun or an unmet bound blocks adoption. All registered families count, including tied families. Require the policy's minima for families and improvements separately. Count each incident once regardless of the number of corroborating observers. Show absolute counts, thresholds, reasons and links to the evidence before any rates. A zero denominator gives no rate.

After the fixed closing boundary an authorised agent can adopt if both stages still pass. A favourable result justifies this scoped preference under this policy. It does not prove causation, general superiority or success at a more distant goal. A recipient's failure could still call for revising the directive, circumstances, handover or scorecard.

## Change course without rewriting the decision

Each action names the policy and exact latest state, actor, time, reason, uncertainty, evidence for and against, the alternative considered and proposed follow-up. Record any relevant challenge or remedy. Compute the allowed transitions from the verified history. Require a fresh event ID, the current predecessor digest and a current evidence cutoff. Advance one step at a time.

| Action | Permitted effect |
|---|---|
| Register | Open a comparison from the current uncontested incumbent within the policy's comparison limit. |
| Trial | Open the bounded trial once, after qualification closes and passes and before the trial deadline. |
| Retain | Close an open comparison at any stage with reasons. Keep the incumbent, even if the challenger qualified. |
| Revise | Close and request a specified change or investigation. A revised contender needs its own identity and comparison. |
| Adopt | After the operational close and before review is due, make the challenger preferred here. Bind the previous incumbent as fallback. Close the comparison. |
| Roll back | End the latest standing adoption, including a suspended one. Restore its predecessor only if still eligible. Preserve the failed change and its evidence. |
| Retire | Remove the named alternative from consideration under this policy. Close an affected comparison. Retiring the incumbent requires an explicit rollback first or a recorded stop with no preference. |
| Withdraw | The panel ends the policy, its delegation and any open comparison. Retain all records. |

Rolling back or retiring is a distinct protective decision. A delegate can act on credible risk without demonstrating a fresh winner. A rollback invalidates any open comparison against the displaced incumbent. Keep explicit retirements and reversals in force. Dismissing an old challenge cannot undo either. When no acceptable fallback exists, report no preference and refer the gap to the panel. Never select the next highest score.

### Follow an adoption in use

At adoption record a review deadline no later than the registered date, an independent observer and instructions for identifying subsequent work. Monitor the outcome, safeguards and resource limits. For example, an agent might report that a later plan missed an indirect reader.

Use a direct review observation with the adoption finding as subject, the later consuming trial, its exact goal and retained result as source. Reserve the measure `selection/1/incident` with unit `use` and value `adverse` or `favourable`. Identify the producer, any advice finding or vote, and circumstance in a versioned first line of the session account. Cite direct outcome evidence. The named observer or another independent agent can report an incident. Anyone can raise an ordinary challenge. Count each consuming trial once and retain all accounts.

Show subsequent incidents separately. Check actual configuration or advice, reported use, scope, provenance, independence and original tests against the supplied records. A verified breach suspends reliance even when first reported as favourable. An unresolved adverse report puts reliance on hold. The following rules govern that hold.

- Clear the hold if verified evidence establishes that this particular use was outside scope, involved a different method or met all requirements without a conflicting result. Keep the original report and why it ceased to apply.
- An independent reviewer can uphold a challenge to the incident's attribution, for example on evidence that the plan used another version. Exclude the discredited claim and recheck the remaining evidence. Dismissing that challenge leaves the report standing. Neither outcome cancels a separately established breach.
- Restore reliance only when every hold has cleared and the decision remains valid. A later success, annotation or response alone cannot clear a breach. A delegate can roll back while the question is open. At the review deadline suspend reliance pending a fresh comparison under a successor policy or a protective decision. Silence never renews an adoption.

Use [ordinary challenges and independent resolutions](../../review-goal.md#authority-and-review) on policies, registrations, decisions, panel guidance, delegations and evidence. A participant can challenge the policy itself for rewarding the wrong thing. Preserve the distinction between the following.

- A challenge leaves a grant intact. Show mandate disputes separately. Only the normal authority rules can change the effect of a grant. The panel can end its selection mandate. An out-of-scope start cannot be repaired after the fact.
- An open or upheld challenge to the policy, relevant registration, decision or necessary evidence suspends reliance on its dependent conclusions. Trace cited observations transitively. Apply Phase 2.5 corroboration rules. Losing disputed evidence cannot turn a conflict or an adverse result into a win. An unrelated diagnostic or a challenge to interpretation alone cannot erase a measurement.
- While suspended, report the recorded choice, reason, last eligible fallback and who can act. Return no actionable preference for that choice. Do not silently switch. A dismissal can restore reliance after rechecking all conditions. A later rollback, retirement, policy end or expired review date takes precedence. A changed goal or stranded ancestor requires an explicit new mandate.

Apply these checks to the whole predecessor chain. A challenger cannot qualify against a baseline whose own adoption has lost support. Show which upstream choice needs review. A deadline, challenge, late attachment or new observation can change the current view. It never changes the decision as issued. Use the latest accepted history time throughout and display it prominently. An old file cannot establish that a mandate is still current today.

## Portable records and replay

Follow the existing strict versioned JSON, SHA-256 seals, UTF-8 and safe file conventions. A local selection index names explicit relative directories for policies, registrations, decisions, studies, audits, runs and assessments. Validate the index as a set of logical identities. Subdivide the verified records for the existing readers so that a pilot run never enters a benchmark slot or an evaluator control. Merge reference and byte bindings across the whole set. Reject duplicates, collisions with reserved IDs, conflicting content, unverifiable prefixes and unrelated substitutions. No directory search, mutable winner file or acceptance of pasted report totals.

Each write publishes a sealed private record and a successor `review.jsonl` atomically in a fresh disjoint directory. Append one ordinary finding to the exact supplied bytes. Target the goal for a policy, the policy for comparison registration or withdrawal and the comparison or affected decision for subsequent actions. A retirement of the starting incumbent targets the policy. Include a versioned method with event type, stable scope digest and record digest so replay can discover all relevant events in history order. Keep challenge targets stable and assignments private. A bare finding never suffices to enact a choice.

Record the declaration or request, historical prefix, evidence identities and digests, complete decision inputs, computed checks and reasons, actor and predecessor. Check every issued event against its historical prefix and exact supplied bindings. Rebuild its successor and verify the finding in both histories. Recompute the current view from the extended history. Require all earlier sealed dependencies for a verified chain. Missing listed material or a missing bound event is a verification error. Uncollected evidence in an open round produces gaps. Require explicit closure before advancement. Missing evidence at close cannot be filled by a new late response.

A plain review reports policy, scope and cutoff, ordered choices, present state and authority, all scheduled counts by stage and family, measurements, outstanding limits, exclusions, disputes, fallback, next actions and investigation targets. With `--from`, show the original decision, current position and changes with reasons and evidence IDs. Preserve refutations, ties, failures and unknowns. Distinguish the result of applying the rule from the delegate's judgement. Use a single accepted successor at a time. Detect forks and stale requests in the supplied chain. Offline records cannot adjudicate two independently maintained histories.

All commands use local paths on Node 20, macOS and Linux. A successful operation writes one JSON line, including a read reporting an inconclusive or suspended decision. Return exit 1 with a bounded diagnostic for invalid data, I/O or a forbidden write, exit 2 for usage. No partial writes. Preserve existing formats, example results and command behaviour. Keep private evidence outside participant workspaces. No dependency on a particular corpus repository, new graph vocabulary, service, profile, answer key, execution of supplied content or model launch.

## Acceptance

1. Show the existing mixed benchmark and lone independent contradiction as useful historical evidence. Refuse a retrospective registration. Demonstrate a new comparison registered before any reserved result. Show that a second comparison cannot silently use an exposed family.
2. Exercise the installed CLI on a fresh synthetic example. Demonstrate the illustrative two wins and two ties across four families with both local answers acceptable in use. Test the operational path with explicitly labelled test fixtures representing reported operational provenance. Show the same outcomes with provenance declared simulated, unknown or conflicting cannot earn adoption. Claim no real-world benefit from the example.
3. Prove that repeated wins within one family, a disputed reference, an absent protected measurement, a cheaper failure, an unresolved pair, a single regression, a late response and a switched incumbent each prevent advancement. Check cumulative budgets across abandoned and subsequent rounds. Verify that no earlier tool's result changes.
4. Test a fuller card against one that misses omissions and a judge against a peer using the same rubric. Show a controlled improvement followed by no benefit in use. Also demonstrate a successful change in advice with verified consumption and a better downstream result. Reject self-certification, inconsistent evidence cutoffs, mismatched votes, leaked alternatives detectable from the inputs and unconsumed recommendations. Test differing outcomes on identical contributions even after the win threshold is met.
5. Exercise stale state, absent rights, commissioning alone, over-delegation, conflicting roles, expired assignments, budget exhaustion, withdrawal, a revised goal and identical names in different scopes. Test retain, revise, decline after eligibility, adoption, a later adverse incident, suspension, independent dismissal, rollback, retirement and absence of a safe fallback. Distinguish a misattributed incident from a corroborated breach. Compare late discovery of an earlier use with genuinely subsequent reuse.
6. Reproduce a choice from its exact prefix after moving material, shuffling the index and adding evidence. Test changed bytes, missing bound records, reusing an ID, an omitted loss, forked histories and a broken pipe. Verify packed installation and measure review cost on a larger schedule with many repetitions. Report actual timings, bytes and limits.

The builder chooses module boundaries, strict field spellings, deterministic ordering details, fixture values and ways to reuse verified batches efficiently. Keep policy, evidence and decisions inspectable without an agent server. Publishing a kit, changing a shared evaluator, deploying software, changing access and spending resources retain their existing approval boundaries. Persistent identities and scheduled action belong to Phase 3. Automatic generation and repeated selection of variants belong to Phase 4.
