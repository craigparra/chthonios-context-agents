# Phase 2.3 — Versioned scorecards and reassessment

**Proposed 14 December 2026.** The owner chose to make the scorecard an artefact with its own revisions, provenance and performance history. The commands, scoring rules and evidence boundaries below are design proposals.

This phase builds on [goals and delegated authority](2026-12-14-goals-and-delegation-design.md) and [execution records](2026-12-14-execution-records-design.md). It implements the scorecard step in the [Chthonios vision](../../chthonios-vision.md#the-scorecard-is-subject-to-evaluation).

## What should the secretariat learn?

An analyst returns an empty list of affected consumers. A check for false positives alone gives that answer full credit. Billing actually reads the field. Which part failed? The analyst missed a dependency. The scorecard rewarded the omission. A review should be able to show both failures, revise the criteria and reassess the original answer without paying for another execution.

The panel names the intended outcome, acceptable trade-offs and constraints. Agents translate that guidance into criteria, apply them and challenge conclusions. The secretariat can take ambiguous guidance back to the panel with concrete examples. The panel never marks individual answers.

The secretariat asks two questions at different times.

1. Given the evidence available through a stated point, which requirements did this work meet? What remains uncertain?
2. When another participant used this output, did the expected benefit materialise? Preserve evidence either way, even when it contradicts a favourable assessment.

## Approaches

| Approach | Benefit | Limitation |
|---|---|---|
| Embed a grading rule in each trial | A single record explains one run | Revising the rule across old runs obscures exactly which method produced each judgement. |
| **Keep an independent scorecard and issue a finding each time it is applied** | A new interpretation can be tested against the same observations. Its predictions can be followed into later work. | The coordinator must retain the card, its applications and the evidence they cite. |
| Put grading inside a benchmark runner | One operation can launch and rank variants | It couples the meaning of a result to the experiment harness before we can test that meaning on existing work. |

Use the independent scorecard. Start with a small set of explicit tests and recorded agent judgements. Keep non-negotiable requirements separate from diagnostic measures such as cost. An advantage on one dimension cannot cancel a missed requirement. A later selection policy can say when cost matters enough to choose between acceptable alternatives.

## An example we can replay now

The [synthetic orders review](../../../test/review/fixtures/orders.jsonl) already separates a local success from its eventual use.

| History through | What we can assess locally | What the analyst subsequently did |
|---|---|---|
| 9 | Graph A identified both subscribers, 2 of 2 (`OA`). | Unknown at this point. |
| 13 | The same coverage result stands. | The analyst also flagged Volume Metrics, which ignores the field. One false positive (`OA1`). |
| 21 | Graph B classified field use correctly for both consumers (`OB`). | No recorded use of B yet. |
| 25 | The field-use result stands. | The checker found zero false positives in the second analyst's answer (`OB1`). |

The graph goal changed from `S1` to `S2`, and a different analyst used each graph. The review contains no measurement of production failures and no advance scorecard predictions. Replaying the earlier positions today is a retrospective exercise.

For the same-goal test use the [Phase 2.2 trial pair](../../../test/trial/fixtures.js) under impact goal `I1`. The same analyst worked with two graphs. The first card asks only whether there were zero false positives among the consumers checked. The second requires an additional check for missed actual readers.

| Work and cutoff | Card 1 | Card 2 | Reason |
|---|---|---|---|
| A1 through 30 | Missed | Missed | One false positive. The second card also reports missing evidence about missed readers. |
| B1 through 33 | Met | Unknown | Zero false positives. No independent count of missed readers. |
| A separate synthetic empty answer with both counts measured | Met | Missed | It names nobody and misses Billing. |

The last row is a new test case. Keep the existing fixtures unchanged. Reassessing B1 after a checker supplies the missing count creates a third finding. A reviewer can distinguish a changed rule from new evidence. Neither card alone checks the whole guidance, including the quality of citations.

## Coordinator workflow

Use ordinary files outside the performer's workspace. The following commands are proposed for the installed agents CLI.

```sh
chth-ctx scorecard define run-b/review.jsonl coverage.json --out card-1
chth-ctx scorecard assess run-b/review.jsonl card-1 first.json --run run-b --out first
chth-ctx scorecard define first/review.jsonl completeness.json --from card-1 --out card-2
chth-ctx scorecard assess first/review.jsonl card-2 second.json --run run-b --out second
chth-ctx scorecard review second/review.jsonl first second --run run-b
chth-ctx review-goal second/review.jsonl I1
```

Both requests select trial B1 and evidence through position 33. Give each finding a fresh ID and a time at or after the latest record. The coordinator passes the latest accepted history forward. No operation edits an input. Preparing the next trial uses the latest successor review. No shared database or particular repository is required.

The review should make this difference legible. This sketch abbreviates the JSON output.

```text
Trial B1     Goal I1     Evidence through 33     Same execution
Requirement                         Revision 1    Revision 2    Evidence
No false positives                  met           met           obs-B1, 0 of 2
No missed readers                   absent        unknown       no measurement
Required criteria overall           met           unknown
Next check   Compare the named consumers with an independent list of actual readers.
```

Here `absent` means revision 1 never asked the question. Revision 2 asked and could not answer it. The next check comes from the agent's proposal.

### Define a revision

A strict JSON definition supplies a stable family name, corpus and exact goal revision, authoring agent, UTC instant, reason, ordered criteria and an optional downstream expectation. Resolve the effective historical goal, ancestry, directive, guidance, priorities and constraints from the review. Preserve the original terms even after replacement. Reject an ineffective goal, an undeclared author or an author who is not an agent.

Each criterion has a unique stable key, the question it asks, the part of the guidance it interprets, why it matters, whether it is required or diagnostic, and a test. Each card must include at least one requirement. Show which constraints still need judgement. The author explains omissions and trade-offs in the rationale. The CLI cannot establish that the card covers the goal.

Write a sealed `card.json` with the resolved terms, original definition, review prefix at definition and parent digest or null. The definition time must be at or after the supplied history and any parent definition. A new family starts at revision 1. With `--from`, verify the preceding card and its prefix, keep the family, corpus and goal fixed, increment the revision and record the reason for change. Use the full content digest as the identity. Two forks can have the same revision number. A changed goal requires a fresh family. Preserve the prior card independently. A card can be used for many trials under the same goal.

### Assess a finished trial

The request supplies the trial ID, evidence cutoff position, fresh finding ID, assessing agent, UTC instant, reason, uncertainty and proposed follow-up. The assessor must be a declared agent distinct from the performer. Report any overlap with the card author or observers. Participant IDs establish recorded roles only. A different persona on the same participant does not provide independence.

Validate the complete accepted review and the card against it. Require the same corpus and exact commissioned goal, and a finish by the evidence cutoff. Keep three points distinct.

- **Definition** records the history supplied when the agent wrote the rule.
- **Evidence** binds the exact history prefix used for the tests. Rebuild trial state and evidence from that prefix alone.
- **Issue** binds the full history immediately before appending the finding. Append at the next available position, after both the definition time and the history time, allowing ties. A late assessment cannot be inserted into the past.

Use Phase 2.2 byte lengths, positions and SHA-256 hashes at record boundaries. The definition prefix must be part of the issue history. It may be later than the evidence cutoff. Label assessments using an earlier cutoff than the issue history as retrospective. Retain the three positions even when equal. Never infer blindness from timestamps or a file hash.

When supplied, verify the complete `--run` with the [trial reader](../../../src/trial/run.js). Require the matching trial, corpus and finish binding, and the run's review to be a byte prefix of the accepted history. Bind the execution digest and retain its authority check, output references, resource measurements and gaps. Otherwise label the assessment as based on review records alone. Never infer verified bytes, runtime settings or costs from prose.

Retain failed executions, missing inputs and adverse authority findings. Report execution result, authority and quality separately. A failed execution with no evidence cannot earn success from an empty set of checks. A finding grants no permission and never promotes an agent.

### Test the criteria

For this first version a test examines one measure. Use exact names, types and units. No executable expressions, supplied scripts, model calls, inferred values or conversions.

| Test | Evidence | Rule |
|---|---|---|
| Observed value | Direct observations attributable to this trial and goal | Compare a finite number with a stated minimum, maximum or exact value, or check exact boolean or string equality. |
| Proportion | Direct observations with a numerator and denominator | Test a stated minimum or maximum proportion between zero and one. Require a positive denominator and a numerator from zero through that denominator. |
| Independent judgement | A direct observation by another agent using a rubric revision named in the measure | Compare a boolean judgement. Preserve the rubric, actor, reason, circumstances and evidence links. |
| Resource use | A reported execution measurement with the exact unit | Compare a numeric value against a bound. Preserve its reporting source. No run or no measurement leaves it unknown. |

An observed count may explicitly require positive exposure. Use this for the two error counts above. Zero errors among zero inspected consumers cannot satisfy it. A reported cost of zero is a known value.

Use the existing observation-to-trial resolution. A source reference, shared goal or matching output name alone gives no credit. Collect every direct observation of the named measure through the cutoff in position order. Preserve original values, denominators, periods, circumstances, reasons, source references and actors. Keep conflicting and excluded evidence visible with reasons. Do not select a favourite record, average repeated observations or count a duplicate as additional confidence.

For quality checks exclude the panel and the performer as observers. For independent judgement also require a declared agent distinct from the assessor. Keep the judge's instructions in the card. Derive the observation measure as `judgement/` followed by the full SHA-256 of the exact UTF-8 rubric text. Show this name when defining the card. Always recompute it when reading the card. A changed rubric requires a fresh judgement, even if the criterion key is unchanged. Reserve that measure prefix for judgement tests.

The judge gives a reason and cites at least one earlier observation through `supports` or `refutes`. Every citation must resolve to direct evidence about the assessed trial. For example, a judge assessing a citation can point to an observation quoting the answer and identifying the source. An unsupported verdict or an unrelated citation leaves a measurement gap. A judge who cannot decide can leave the measure unobserved and record the uncertainty in a finding. No one needs to grade a result by hand.

Report each criterion as `met`, `missed`, `unknown` or `contested`. List the tests and evidence behind every result. Excluded actors cannot affect the result. Among the remaining records, a wrong unit or type, invalid proportion, missing required exposure or unsupported judgement is a gap. Apply these rules in order.

1. Both passing and failing measurements give `contested`.
2. Any failing measurement with no passing measurement gives `missed`.
3. No usable measurement, or any remaining gap, gives `unknown`.
4. Otherwise all measurements pass and the criterion is `met`.

For the summary apply this precedence to required criteria only, from highest to lowest — missed, contested, unknown, met. Show the full breakdown even when one result settles the summary. A formal challenge remains a separate review event. It neither erases a measurement nor silently changes a criterion. There is no universal points total or ranking.

### Keep a finding open to challenge

Write a sealed `assessment.json` retaining the complete sealed card, request, three history bindings, execution binding when supplied, reported conditions and gaps, criteria with raw evidence, summary and any expectation. Derive an ordinary Phase 2.1 `finding` from this record. Append it to a copy of the full issue history in `review.jsonl`. Verify the successor with the existing reader before publishing the directory.

The finding targets the trial start. Its method identifies the exact card and assessment digests. Its interpretation summarises the requirements and any prediction. Its uncertainty and proposal include the assessor's explanation and the unresolved checks. Populate both evidence lists in history order with the distinct observation IDs supporting and refuting the tested requirements respectively. Keep diagnostic evidence, unavailable checks and execution measurements in the assessment. They need no invented observation IDs.

Any participant can challenge the finding, citing a faulty rule, missing counterexample, assessor conflict or misguided directive. The existing reviewer and resolution rules apply. A new card can cite the challenge in its rationale. Preserve every original finding, later response and remedy. To examine the authorship or evaluation process itself, the coordinator can also record that work as an ordinary commissioned trial.

### Follow the result into use

A card may state one falsifiable expectation for work meeting all its requirements. Specify an output name, an existing consuming goal revision and one observed-value or proportion test. For example, if a graph meets its requirements, an analyst using it to assess orderNumber will report no false positives among the consumers checked. This narrow prediction leaves missed dependencies and production incidents open.

By default the expectation covers every traceable use of that exact trial output under that goal revision. To narrow the circumstances, the author may require one separate boolean observation about the consuming trial, such as whether the analyst received the full mapping. Use the same independent observer and evidence rules as the outcome test. A false condition puts the use outside scope. An absent or disputed condition leaves applicability unresolved. Neither can confirm or contradict the prediction. The condition and outcome must use different measures. Free text explains the circumstances and never acts as a filter.

Issue the expectation only for a `met` assessment with the named output present. Otherwise show why the card makes no prediction. The absence of a prediction never predicts failure. Record the expectation before examining later observations. It cannot contribute to the assessment it is testing.

`scorecard review REVIEW ASSESSMENT... [--run RUN]...` replays specified assessments against an accepted history containing their exact findings. Verify seals, prefixes, supplied runs, recomputed results and derived findings. Order by finding position. Support two views using the same records.

- **One trial across cards** shows changes in criteria, cutoffs, assessor, execution binding and observations. Identify comparisons on the same evidence only when both the evidence prefix and execution binding match. Highlight when only one assessment includes a run. Preserve changes of judge and newly available observations.
- **One card across trials** lists the individual applications of the same card digest and their later outcomes. Show which finding IDs for this digest occur in the history without a supplied assessment. Leave those unverified. Never imply the supplied set is a complete sample.

Require a common trial or a common card digest. Match each distinct execution binding to exactly one supplied run. Reject missing, extra or contradictory bindings, including two execution digests for one trial. When different trials are supplied, use the Phase 2.2 checks for inconsistent input and output bindings across their runs.

For each assessment show challenges and the outcome of every recorded use matching the expectation through the supplied history. Follow exact consumed output links, including intermediaries, using the trial comparison rules. Keep the consuming trial, goal, input references, observations and any gaps visible. Count each consuming trial once even if several paths reach it. For an applicable, completed use, a met test supports the prediction and a missed test contradicts it. Keep contested and unknown results unresolved. Distinguish absent use, unknown inputs, zero exposure and mixed results.

Separate already known uses from trials started strictly after the finding. Only the latter can supply a subsequent test. Require an independent observer distinct from the panel, both performers, card author and assessor for that test. Disclose overlaps and other evidence separately. A retrospective assessment can inform a fresh future use. It cannot claim to have predicted the case that prompted its revision. History order alone cannot prove that a case was unseen or that the scorecard caused the outcome.

This gives a card a performance history through its linked findings and observations. A review reports individual cases only. Repeated experiments, held-out populations, calibration, aggregate comparison of evaluators and promotion belong to Phases 2.4–2.6.

## Acceptance and boundaries

- Demonstrate both readings of B1, the empty-answer counterexample and reassessment after an independent observation. Replay the first result unchanged after later evidence and a challenge. Distinguish a revised rule from a revised goal.
- In a separate synthetic continuation issue an expectation before the consuming trial begins. Exercise a contradictory outcome, a supporting outcome, an unverified condition, a late observation about a previously started consumer and an unused output. Only genuine later use can test the recorded expectation.
- Apply one card to multiple trials, verify the supplied runs and identify omitted applications. Reject contradictory execution digests for a single trial. Show that changing the rubric leaves earlier verdicts attached to their original rubric and that a bare assertion cannot satisfy a requirement.
- Reject mismatched trials, rewritten prefixes, changed cards, altered results and fabricated finding bindings. Preserve unknowns, disagreements and all contrary observations. Test a failed run, an unauthorised start, a self-assessment attempt, a disputed finding and a diagnostic that cannot rescue a missed requirement.
- Run offline under Node 20 on macOS and Linux from outside a checkout. Follow Phase 2.2 conventions for strict versioned JSON, deterministic hashing, regular files, disjoint fresh destinations, atomic publication, JSON output and exit codes. Moving the directory changes no identities. Keep trusted digests separately. A hash cannot authenticate a participant.
- Keep review and trial formats and existing reports compatible. No changes to graph vocabulary, services, permissions, installer, agent runtime or other repositories. Semantic evaluation of Statement evidence remains exclusively through Chthonios. These local tests read supplied observations only.
- Leave internal module boundaries, field spelling, help layout and test organisation to the builder. Document the exact formats and a reproducible offline walkthrough with the implementation.
