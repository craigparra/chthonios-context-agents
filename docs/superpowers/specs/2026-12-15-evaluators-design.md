# Phase 2.5 — Evaluating the evaluators

**Proposed 15 December 2026.** The secretariat needs to know where it can trust a benchmark, a scorecard or a judge to recognise work that helps someone achieve a goal. Each of those judgements must itself be open to challenge.

This design implements [the scorecard is subject to evaluation](../../chthonios-vision.md#the-scorecard-is-subject-to-evaluation) using [review histories](../../review-goal.md), [recorded trials](../../trial.md), [scorecards](../../scorecard.md) and [repeated benchmarks](../../benchmark.md). The expert panel sets purpose, constraints and priorities. Agents prepare examples, check facts, exercise judgement, examine consequences and propose changes. The panel marks no answers.

## Start with a contradiction

In the [Phase 2.4 example](../../../test/benchmark/example.js), the analyst named both Distributor and Ledger. The architect used the answer and named only Distributor. The checker observed one missed reader.

The assessment was correct about the contents of the answer. Its expectation about subsequent use was contradicted. The same checker supplied the local and downstream measurements. Six other passing assessments had no observed use. Four answers missed requirements and one attempt failed. We have one observed contradiction, limited independence and little evidence about general usefulness.

An agent should be able to report this, propose an experiment on the handover and revisit the proposal when more observations arrive. Nothing here establishes which participant caused the omission. A rule that punished the analyst for every downstream error could teach the organisation to reject good work.

## Approaches

| Approach | What it establishes | Limitation |
|---|---|---|
| **Controlled challenges plus downstream validation** | Compare reactions to a known defect and an equivalent solution, then examine independent outcomes in actual use. | Requires trustworthy reference evidence, separate sessions and recorded use. |
| Historical validation alone | Shows where past expectations held up and which circumstances lack evidence. | Work that was rejected or never used will often have no observable outcome. |
| Agreement between judges | Locates disagreements and unstable criteria, even without later observations. | Two judges can agree on the same mistake. |

The selected approach is the first. Preserve the other two as separate evidence. A controlled test measures discrimination under specified conditions. Only observed use can test the prediction about the beneficiary. Neither consensus nor a second scorecard can certify a reference by itself.

## Proposed scope

Keep the first version offline and anchored to one Phase 2.4 study. Use the existing trial and scorecard semantics, explicitly separate evidence gathering from reference decisions, and require comparable circumstances before judging which local result helped more. These are proposed design choices. The selected approach and the panel's role are settled.

## One evaluation, four questions

| Subject | Comparison | What the report can say |
|---|---|---|
| Benchmark | Its cases and families against separately documented circumstances of use | Which situations are represented, exercised, missing or supported only by development cases? |
| Scorecard revision | Its readings of a valid answer, a damaged version and an equivalent version | Did it detect material damage while accepting both valid forms? |
| Judge under an exact rubric | Each agent's own decisions against independent references and the other agents' decisions | Who missed a defect, rejected an equivalent answer, disagreed or supplied insufficient evidence? |
| Prediction about a goal | The assessment as issued against subsequent use of its output | Where did the expected benefit materialise, fail to materialise or remain unobserved? |

Keep these questions separate. A checker can fail to measure something a scorecard requires. A judge can misapply a useful rubric. The benchmark may omit the situation in which both fail. Preserve evidence for competing explanations. Never turn those observations into a single grade for a person, agent or method.

## Coordinator workflow

Use one accepted review, one registered benchmark and one portable evaluation at a time. The files can live anywhere. A study may already have results. Its original assessment history remains authoritative. The additional trials below belong to separate commissions and never enter its scheduled pairs.

```sh
chth-ctx evaluation define review.jsonl study design.json materials.json --out audit
chth-ctx evaluation prepare audit/review.jsonl audit 1 --out packet-1

# The coordinator sends only packet-1/work to an isolated session.
# Agents return measurements and judgements. The coordinator records them in the review.
chth-ctx evaluation review checked.jsonl study audit evidence.json
chth-ctx evaluation review checked.jsonl study audit evidence.json --issue finding.json --out result

# Carry result/review.jsonl forward and review again after further use or a challenge.
chth-ctx evaluation review later.jsonl study audit evidence.json --from result
```

The CLI verifies local evidence and prepares material. Existing harnesses run the sessions. A coordinator can automate the whole exercise with JSON and ordinary trial and observation records. No model launch, service access, reading answer keys, execution of supplied code or manual marking by the panel.

### Register the test before receiving judgements

Use a strict versioned declaration. Give the evaluation a fresh ID, agent coordinator, corpus, exact goal revision, UTC registration instant, question, intended beneficiary, circumstances, contrary result and limitations. Bind the following items.

- The verified benchmark digest, its complete schedule and original card. Pin any alternative sealed cards for the same corpus and goal by full digest. Keep each definition, author, criteria, required flags and exact rubric texts. Identify the applying agent. Distinguish card author, applying agent, factual observer and rubric judge.
- The circumstances to check, evidence of encounters, benchmark case assignments and rationale. Preserve family and partition boundaries.
- The complete controlled sample, input and output identities, reference evidence, intended changes, assigned checkers and judges, presentation order and the end of the collection period. Reject a closing instant at or before registration.
- The original card's expectation, if present. Use precisely that expectation for analysis of recorded uses. Without it report the gap. A revised expectation can only be tested prospectively on fresh work.

Use the existing benchmark and card readers against the original review prefix. Require a declared agent coordinator and a declared applying agent distinct from the controlled performers. Require a matching effective goal and registration no earlier than the review cutoff, benchmark registration, referenced evidence or any card definition. Recover the directive and constraints. Respect existing commission checks for performed work. Registration grants no authority.

`materials.json` is an explicit index of relative paths to additional cards, controlled runs and any earlier evaluation registrations supplied for the reuse check. At definition verify every named record against the accepted history. Check bindings across the supplied runs. Retain the sealed cards, verified controlled run records and the exact material needed to reproduce each packet privately inside `audit`. Bind records by digest and logical identity, independent of path. The sealed `evaluation.json` records the declaration, resolved references, packet assignments and exact prefix. Append an ordinary finding targeting the benchmark registration to a copy of the history. Its versioned method binds the evaluation digest. Keep reference labels and assignments out of the finding text.

Reconstruct the registration, card identities, retained bytes and successor prefix on reuse. Check the external study against the sealed identity during review. Missing or changed private material is a verification error. Permit a historical review with no controlled sample, explicitly labelled as such. It cannot establish defect detection or equivalence recognition.

### Check what the benchmark represents

Start from the goal and the situations in which people or agents depend on it. Register named circumstances with a reason each matters. For example, direct readers, indirect readers, uncertain mappings and a field split across two messages.

For each benchmark case record one primary circumstance or an explicit unknown with a reason. Require every case exactly once. For each independent encounter cite an earlier observation by a declared agent, its source, a distinct incident identity, a family and one primary circumstance or unknown. Use the exact goal. Keep the observation's circumstances, date and actor visible. Reject repeated observation or incident IDs. Identify simulated encounters separately. A coordinator's classification is a challengeable claim.

Count an encounter as independent only if its observer is outside the panel, benchmark design and performance roles, card authors, evaluators and evaluation coordinator. Classify each encounter as simulated or operational only when the observation establishes that provenance. Show unknown provenance separately. Exclude simulated, disputed and unknown cases from evidence of operational coverage.

Show distinct incidents and families per circumstance alongside planned benchmark cases, distinct benchmark families and families with resolved comparisons per candidate and partition. Flag a circumstance seen in use but absent from the benchmark, one present only in development and one planned but still untested. Count a family once within each group. Show overlap with benchmark families and keep those encounters out of independent coverage. Preserve uncategorised records. With no independent sample, report coverage of the declared scenarios and mark representativeness unknown. Never infer population prevalence from selectively supplied incidents or multiply the weight of an incident by its repetitions.

## Test deliberate damage and equivalent answers

### Establish an independent reference

Before registration a curator uses ordinary [trial preparation and capture](../../trial.md) to record three distinct answers under the same dedicated commission. All three trials must share the benchmark's exact goal. Each set belongs to one case family and one development or held-out partition. Record the circumstance, a defect class, the changed detail, why it matters to the goal and which changes preserve meaning.

| Answer | Example | Expected local decision |
|---|---|---|
| Original | Distributor and Ledger both need the field | Accept |
| Damaged | Remove Ledger, an indirect reader | Reject |
| Equivalent | List Ledger first and express the same dependencies in a different order | Accept |

Other sets can reverse a dependency, add an unsupported claim or duplicate evidence where duplication changes the conclusion. Choose transformations that matter for the stated goal. An agent or external harness constructs the variants. The CLI never edits a historical answer, invents a trial for it or decides semantic equivalence from a file difference.

Require verified successful executions within authority, the same task, performer, requested output, instructions, ordered input references and bytes, and matching known execution conditions within a set. Use the trial comparison rules. Reject known drift or unknown task or input use. Disclose unknown optional settings. Require three distinct retained output digests under the requested name. Keep all other output bindings visible. Reject reused trials, scheduled benchmark trials, benchmark commissions, and conflicting references. Keep derivatives in one family and partition. Detect known case-specific input or answer reuse across partitions by reference and digest. Shared context must be marked explicitly. Disclose related benchmark cases. Disclose known reuse in the exploratory results even when it prevents independent confirmation.

### Establish what was held back

Distinguish the declared partition from the evidence for freshness. Reject a family or case-specific material split between partitions of this evaluation. For each declared held-out set require a coordinator's reason to believe it is unseen. Compare family IDs, case-specific references and their digests, including the answer digests, with the registered benchmark and prior evaluations in this review. An earlier evaluation's sealed declaration suffices for this comparison when its digest, prefix and registration finding verify. Never scan directories for earlier work.

At review also check the benchmark runs that reveal output bytes and any recorded prior use of the reserved inputs, tracing input ancestry. Exempt only the registered construction of this set on its own commission. Count prior use according to history position. A later record may reveal the bytes of an earlier exposure. A genuinely later use cannot contaminate an earlier decision.

Show a known match as reused and restrict it to exploratory results. Missing prior registrations identified by their findings, missing runs for earlier completed benchmark answers or uncertain attribution that could hide reuse leave freshness unknown. Preserve all scheduled decisions and raw diagnostic counts under their original partition. Only sets with an attestation and no unresolved or known exposure count toward independent held-out confirmation. A late discovery changes the current conclusion and leaves an issued report reproducible. This check is limited to the supplied review and declared relationships. Outside exposure and semantic duplicates remain possible.

### Support the expected decisions

An independent reference agent checks each answer against the goal, input and specified change before the tested agents respond. Require a direct observation before registration for each expected decision. It must name the trial, cite its exact answer as `source`, and give a boolean value, reason and circumstances. Require at least one earlier supporting factual observation about that trial grounded in an authorised input actually used, verified by reference and digest. Reject unrelated evidence. For example, cite the field mapping that establishes Ledger's dependency. The private declaration identifies those observations. Use a dedicated reference measure outside the card's tests. Reserve a separate reference per rubric when testing individual judges. A rubric concerned only with false positives could correctly accept the omission of Ledger. State its expected decision independently of the expected overall result.

An identified evidence agent records the underlying facts. Require a declared agent independent of the reference author, panel, curator, controlled performer, coordinator, card authors, applying agent, checkers and judges. Use only that agent's earlier direct facts grounded in verified inputs or the named output for the judge's citation selection. Record the source and rationale. The review verifies provenance and relationships. Agents remain responsible for checking the substance.

The reference agent must be distinct from the panel, coordinator, curator, controlled performer, card authors, applying agent, tested observers and judges. Require the registered original and equivalent to meet the local requirements and the damaged version to miss them according to that reference. A contradiction in the declared labels is invalid input. An admissible reference can still be wrong. Show who supplied it and why. Open or upheld challenges to reference evidence suspend the affected comparison. Independent dismissal can restore it. Never infer the right answer from evaluator agreement.

### Give each participant an isolated view

For judgements the reference boolean is the expected answer to the exact rubric question. Compare the judge's raw boolean to that reference. Each card separately compares the vote with its own target. Two cards with opposite targets therefore receive the same vote and may reach different conclusions without changing the judge's accuracy. Require a single unit for each exact rubric digest within an evaluation because the existing observation measure identifies the rubric by text alone. Reject conflicting units at definition. Use separate evaluations to examine them.

Freeze one assignment per answer and designated factual checker, and per answer, exact rubric and designated judge. Each rubric under test needs at least one judge. Multiple judges enable agreement checks. Use declared agents independent of the performer, panel, coordinator, reference agent and applying agent. Separate the people or agents producing measurements from those judging them. Disclose authorship and prior participation. Exclude self-review by a tested rubric's author from independent judge counts.

The coordinator retains the mapping from opaque assignment IDs to trials, roles, families, variants and expected decisions. Mix presentations deterministically using a registered seed and separate ordering per participant. Preserve the assignments and exact packet digests. A number selects one assignment. Preparing it again reproduces the same bytes. It never creates a second vote.

Provide only the common task and constraints, authorised input material, one retained answer and that participant's measuring instructions or exact rubric. Use neutral filenames and local aliases. Exclude the registration, source paths, trial identifiers, model and performer identities, other answers, reference decisions, scores and other judges' responses. Keep an exact private manifest and inspect free text and embedded content for clues. Use a fresh session for every presentation. Before sending a packet the harness checks the actual work files against the private manifest. On replay the CLI can verify the retained material and reported digests. It has no access to the session's copy. It cannot establish that the same model has no memory, that two identities are independent or that the harness actually isolated the sessions.

### Fix the evidence available to every evaluator

Record responses as ordinary direct observations on the controlled trials. Map packet aliases back to the source trial and output privately. Require an exact assignment link through a registered unique response ID, actor, trial, measure and unit. One checker assignment may specify several distinct measurement IDs. Record reasons, exposure and uncertainty using the existing observation rules. Judges use the Phase 2.3 rubric measure and cite earlier direct factual evidence from the same trial. At registration pin a common selection of earlier direct factual observations for each answer. Give judges the same permitted facts with opaque citation aliases. Use independently recorded facts such as a mapping and the submitted reader list. Exclude reference decisions and scores from the selection. These facts establish citations only. They never fill a missing measurement. Never give them the reference labels or the verdicts of their peers.

Use a single collection period for all cards. Accept only responses after the registration finding and strictly before the declared UTC closing instant. Order tied times by position. The coordinator retains a private receipt for each packet. The harness returns the opaque assignment ID, packet digest and answers. The coordinator verifies them against the receipt and regenerated packet before recording each response. Retain the claimed digest in the observation's `circumstances` using a versioned machine-readable prefix. Replay recomputes the digest from the frozen packet. The first entry using each reserved response ID occupies that place. A misassigned response or digest mismatch is invalid even if later corrected. List additional or late responses separately. No replacement attempts. Reject prior use of reserved IDs. Keep unfinished assignments and failed sessions visible. No response means missing evidence.

The first accepted record at or after the closing instant closes collection. Until then show provisional counts and every outstanding assignment. Determine this from the review alone. A coordinator may append an ordinary finding to mark the boundary. Later use or challenges can change the interpretation but can never insert a new response into the closed interval.

For controlled readings use the same verified trials, measurements and cutoff across cards. Apply the existing scorecard criterion and summary rules to the registered response observations only, with the verified run's measurements for resource tests. Map the required observations for each criterion to assignments in advance. Use the same measurement for repeated uses of the same measure and unit. Keep distinct units separate. Exclude reference observations, unsolicited results and private labels. Preserve the direct evidence required to check judge citations. Do not silently discard an invalid or challenged required response in a way that turns a failing result into a success. A missing required measurement or vote leaves that controlled comparison unresolved. Keep diagnostic criteria separate.

These are replayed tests of the card on constructed examples. They issue no new trial assessments or predictions. Earlier findings and the benchmark's frozen primary assessments remain intact. A new card may be examined against the same material later in a new evaluation. Label an after-the-fact comparison exploratory. Require fresh reserved families to claim independent confirmation after tuning.

### Report discrimination and disagreement

For each card show the local criterion rows and summary for each answer. For each judge show the individual rubric decision, citation chain and reference for that exact rubric, before combining judgements. Preserve the existing distinction between a raw boolean and satisfying the rubric's target. A conflict remains contested under Phase 2.3 rules.

For a card, `met` means accept, `missed` means reject, and `unknown` and `contested` stay unresolved. For individual judge counts, read the two decision columns as true and false and compare them to the raw reference, regardless of the card target.

Count all registered decisions by evaluator identity, partition, circumstance, defect class and family. For a card, identity is the full card digest. For a judge, use the participant, declared persona revision if supplied and exact rubric digest. Record the session conditions that are known. Do not combine different rubric versions or attribute a result to an unrecorded model build.

| Independent reference | Accept | Reject | Missing, contested, disputed or ineligible |
|---|---|---|---|
| Should accept | Correct acceptance | False rejection | Unresolved |
| Should reject | False acceptance | Correct rejection | Unresolved |

For every set show whether the original passed, whether the damage was detected and whether the equivalent answer was accepted. Report both contrasts against the original. Credit discrimination only for an accepted original and a rejected damaged answer. Credit equivalence only for acceptance of both valid versions. For judges, credit correct discrimination when the two expected booleans differ and both answers are correct. When both references are the same, report consistency and whether both decisions were correct. Always accepting and always rejecting must each expose a weakness.

For each pair of judges on a common rubric report agreement, disagreement and unresolved assignments. Split agreement into both right, both wrong and reference unavailable. Show how often judges disagree about the same material even if a card's overall result does not change. For alternative cards show paired changes on the same cases, including regressions and cases only one can resolve. A new card that requires more evidence may abstain more often. Retain that cost.

Publish counts before any fractions. Show the numerator, applicable resolved denominator, scheduled total, missing reasons and distinct families. A zero denominator yields no rate. Keep per-answer decisions separate from contrasts and independent families. Never pool development and held-out results or reward silence by quietly dropping unclear cases.

## Test the promise made to the beneficiary

Replay the entire benchmark using the original study and its explicit Phase 2.4 evidence index. Use the accepted history through the requested review's latest record. Preserve all scheduled slots, order violations, exposure, primary finding identities, challenges and gaps. Exclude controlled trials from the new independent counts of downstream outcomes. They never fill a scheduled slot or contribute benchmark successes or failures. Keep unexpected consumption of reserved material visible.

Start with the prediction issued at the time of each verified primary assessment. Show the original Phase 2.3 follow-up unchanged, including the exact output, consuming trial, goal, condition, timing, outcome observations and verdict. Distinguish absent expectation, unmet requirements, missing output, issued with no observable use, uncertain attribution, prior use, outside scope, unresolved, supported and contradicted. Retain the dates and evidence available at issue. An observation supplied later about an earlier use cannot become a successful forecast.

Add a stricter view of independence for this evaluation. Require an eligible benchmark slot, an issued prediction, attributable subsequent use within authority, completion, an applicable condition and valid independent observations. Apply the original observer exclusions. Also exclude anyone who contributed local measurements or judgements for that answer from verifying the outcome or condition. Retain their observations in the original view with overlap reasons. Recompute the independent view from remaining evidence, including conflicts. Show disputed evidence and apply the challenge rules below.

Report coverage at two levels and group by development or held-out, circumstance, configuration and family.

- **Predictions.** Count each issued expectation once. Show those with no qualifying result, support only, contradiction only and mixed results. Show no observed use separately within the first group.
- **Uses.** Identify consumers by trial, retaining every link. Count a consumer only once across all assessed outputs. A consumer using multiple benchmark answers cannot independently distinguish those answers. Show shared outcomes separately, even when the other answer failed or its assessment was omitted. Do not assign ambiguous results to either configuration.

### Check whether the preferred answer helped more

Where the named output was consumed after an eligible local miss, follow the same outcome test for descriptive evidence of useful rejected work. Identify this explicitly as retrospective. A miss issued no negative forecast. Never treat the absence of use as failure or assign a forecast to a substitute card. Compare the observed usefulness of a baseline and candidate only on a scheduled resolved pair with comparable, distinct, attributable subsequent outcomes on both sides. Show whether the locally favoured answer was more useful, less useful, tied or unresolved.

Require exactly one eligible use per side, after both findings, under the same consuming commission with the same recipient, task, requested output, goal revision, condition and outcome test. Require known ordered direct inputs differing only in the one corresponding answer. Keep transitive use in the individual follow-up. Require the same documented use type on both sides. Establish type from a separate direct provenance observation on the consumer by an independent observer, with a reserved measure, source and rationale. Conflicting or missing classification is unknown. Compare simulated work only with simulated work and report it separately from operational work.

Only a baseline-only or candidate-only local success expresses a preference. A downstream success on just the favoured side supports the preference. Success on just the other side contradicts it. Matching determinate outcomes tie. Treat extra applicable uses, unmatched circumstances, mixed results and incomplete attribution as unresolved. Keep pairs with no local preference visible. A comparison remains descriptive because the missed side made no forecast.

Separate evidence already available at evaluation registration from later evidence. Preserve the difference between a simulated exercise and observed operational use. The kind of use is a documented claim, unknown unless supported. The report supplies evidence about the link between goals. It cannot establish causation or assign blame.

## What a challenge changes

Use the existing challenge, response and independent resolution process. Keep raw readings and citations visible. An open or upheld challenge suspends the disputed record and conclusions that depend on it. A challenge to a cited fact suspends any reference or vote that depends on it. A suspended vote also affects the card criterion that uses it. A disputed reference suspends accuracy and contrasts for that label. It does not erase observed agreement. A disputed diagnostic alone cannot suspend a required criterion. A disputed registration suspends independent conclusions for that study, while an underlying mandate changes effect only under the existing authority rules.

For outcomes, retain the full evidence and recompute with undisputed independent observations. A second independent observation can sustain the same conclusion on its own. If removing disputed evidence would reverse a result or turn a conflict into a decisive verdict, leave it unresolved. Apply this separately to applicability and outcome. Keep scheduled totals constant. Dismissal restores a record when all other checks still pass. A later challenge to an issued interpretation concerns that finding and leaves the original evidence intact.

## Close the feedback loop

A normal review is read-only. It returns deterministic JSON with exact registration, benchmark, card, run, finding, observation and cutoff references. Show proposed investigation targets with the cases that prompted them. For example, the following is an appropriate secretariat conclusion.

> Both judges passed an answer that omitted an indirect reader. The measured false-positive count was zero. The reference showed an omitted reader. Add an explicit missed-reader check and repeat on a new contract family. Separately, check why the architect missed Ledger after receiving a correct answer.

A declared agent can issue a finding after collection closes or immediately for a historical-only review. Use `--issue` and a fresh `--out` together. Record a reasoned interpretation, uncertainty, proposal, responsible subject and cited supporting and refuting observations. Require a fresh ID and valid instant. Target the evaluation registration with an ordinary finding. Identify the subject precisely, whether benchmark, card, criterion, judge, handover, secretariat decision, subordinate goal or panel instruction. A finding can ask the panel to clarify incompatible priorities. It grants no mandate and automatically changes no rule.

Seal the exact report at its evidence cutoff, the issue request and the verified evidence identities before deriving the finding method. Publish the private record and successor history together. Retain the exact set of supplied record digests with each issue. On `--from result`, reconstruct that issued report from those records and the bound historical prefix, verify its finding in both histories and compare it with the latest report. The current index must include the original bindings for this comparison. Missing or changed required bindings stop verification. An ordinary review still works without the previous result. It lists existing findings even when their private reports are unavailable. Show new disputes and resolutions. A challenge to a decision, an upheld criticism, an authorised revision and evidence that the revision worked remain separate events. Another review can target the evaluation itself.

## Acceptance and limits

1. Run an installed offline example against the existing synthetic benchmark. Retain 12 planned attempts, 11 primary assessments, seven issued expectations, six with no observed use, one contradiction under Phase 2.3 and zero independently resolved predictions under the stricter observer rule. A new independent observation of the same omission supplies one independent contradiction. Extend a fresh copy of the fixture history with new declared participants from the outset, keeping the existing fixture and its original results intact. No local score changes.
2. Add one fresh three-answer control set on a distinct contract with an indirect reader. Check a card that only limits false positives and one that also checks missed readers. With positive exposure and no false positives, the first accepts all three and falsely accepts the damaged answer. The second accepts both valid forms and rejects the damaged one. The two checks must exercise the same observations. Register the original benchmark card as the more complete one and a separate false-positive-only card.
3. Include a third card requiring a judgement, with two judges under one completeness rubric. Both miss the omission and only one rejects the equivalent wording. Expect one agreement on a correct answer, one agreement on a mistake and one disagreement. Check missing, late, conflicting, self-authored, substituted and disputed evidence, including a disputed reference. Keep the denominator stable.
4. Demonstrate an encountered circumstance missing from the benchmark, a development-only family, repeated encounters from one family and no population sample. Exercise shared downstream use, prior use, a useful locally missed answer, independent conflicting observations and a pair where local preference and later usefulness disagree.
5. Test a late discovery of prior exposure, missing prior declarations, conflicting rubric units, opposite card targets using one vote, a disputed citation and a corroborating independent observer. Test a broken role boundary, altered packet, changed output byte, swapped card, divergent prefix, equivalent files under aliases, relocated records, shuffled index, missing attachments and late challenge. Reproduce the issued report and show exactly which conclusions changed in a later review. Verify that changes to retained packet material fail verification and that a wrong digest in a recorded response leaves the assignment unresolved.
6. Follow Node 20 on macOS and Linux, local paths, strict versioned documents, canonical SHA-256, exact history bytes, bounded diagnostics, fresh disjoint directories and existing safe-file checks. Successful partial reports exit 0, invalid data or I/O exits 1, usage errors exit 2. Preserve earlier public formats, commands and fixtures. Test packaging and measure report cost on a larger synthetic sample without claiming unmeasured scale.

The builder chooses module boundaries, field names, canonical ordering details and test vectors. Use existing readers and one verified batch wherever possible. Keep any new vocabulary local to these portable documents. No new server dependency, repository requirement, graph change, publishing, live spending, automatic judge recruitment, new service for scoring Statement evidence or autonomous promotion. Phase 2.6 will govern selection and promotion.
