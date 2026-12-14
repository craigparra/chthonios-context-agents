# Phase 2.1 — Goals, delegated authority and the evidence of progress

**Approved 14 December 2026 · A review is a corpus and may reside anywhere.**

This is the first part of [Measurement](2026-12-13-agent-kit-design.md#the-programme). The [Chthonios vision](../../chthonios-vision.md) sets the direction. This design defines the first thing we can test before commissioning thousands of runs.

## What a review must explain

An architect asks which consumers could break if the order number changes. An agent answers correctly. An earlier agent extracted the field mapping. A third agent chose the benchmark. The secretariat authorised the work. Which goal did each advance, who gave them that responsibility, and how far does this result support the board's objective?

A participant must be able to follow one decision in both directions. Going back, they can recover the directive, the version of the goal, the delegation and the reasoning that applied at the time. Going forward, they can see what happened, what remains unknown, who challenged it and what changed as a result.

The hardest case is a success at one level and a failure at the next. The review must preserve both.

## Decisions already made

- The panel sets the intended outcomes, priorities, constraints, budgets and governance rules. It writes guidance and resolves questions of intent. Agents do the scoring.
- People and agents are first-class participants. Both can exercise delegated authority and challenge decisions, including the delegation itself.
- The secretariat can create, revise and retire subordinate goals within its mandate. It can commission work, negotiate clarification and organise a 360° review of any contributor, including itself and the board's direction.
- Downstream outcomes are the primary test. Each increment can also be evaluated. A local success leaves open the question of whether it helped the next participant.
- Guidance, benchmarks, scorecards, assessors and decisions are all open to evaluation. The same evidence must remain available for a later interpretation.
- A review is a corpus in its own right. Its identity, history and meaning travel with it. `chthonios-context-bench` is one optional local staging area. Nothing in the system depends on that repository.

The rules below apply to historical review. They confer no authority on a live service.

## Approaches

| Approach | Strength | Limitation |
|---|---|---|
| Compare with a reference answer | Repeatable for facts with a known answer | Can penalise a valid alternative and miss whether anyone could use it |
| Ask independent agents to judge the work | Can assess unfamiliar results against expert guidance | Agreement can reflect a shared mistake |
| **Combine checks, independent review and downstream observations** | Tests both the immediate result and the usefulness of the judgement | Requires separate records of what was seen, how it was judged and what happened later |

We chose the third approach. Start by keeping those records distinguishable. Later phases can then change the method of scoring without rewriting history.

## First deliverable

Given a review corpus, a goal revision and a point in the history, a deterministic reader produces a report for that goal. A reviewer can ask the same question before and after a challenge, a change of direction or a withdrawal of authority. No model calls, deployed agent server or live writes are needed to test the rules.

The first deliverable consists of a documented portable record format, one worked case, a Node 20 reader and automated conformance tests. Run the installed reader from any workspace with an explicit input file or stream. Omitting the cutoff uses the full history. Reading the same records from a renamed copy, a different directory or standard input must produce identical JSON. Use the corpus identity and exact record references in the report. No repository layout, Git metadata, working directory or service address defines the corpus.

Storage and transport can evolve independently. A review may later be held in the graph, exported from a service or supplied by another participant. A new transport must preserve the record identities, ordering and evidence links. The first reader only needs the portable representation.

Keep the fixture, expected findings and reviewer outside the workspace of any agent being measured. A later experiment gives the producing agent only the permitted source material. Its downstream analyst receives the graph and the task. Neither receives the expected answer or hidden checks.

## One worked case

Use a self-contained synthetic case based on the order façade example. All outcomes below are illustrative. No trial is claimed.

| Level | Intended outcome | What would count as evidence? |
|---|---|---|
| Panel directive | Reduce integration failures caused by field changes, within the agreed change window | Incidents and successful changes observed over a defined period, with the number and kind of changes exposed |
| Secretariat goal | Architects identify consumers affected by a proposed change | An independent analyst using the graph correctly identifies affected and unaffected consumers and explains uncertainty |
| Delegated increment | First identify event subscribers, then refine the goal to distinguish subscription from field use | An inspection shows which subscriber reads which field, with source references |

The source says Billing reads `orderNumber`. Volume Metrics receives the same event and ignores that field. A graph containing both subscriptions may still fail to answer the architect's question.

1. The panel issues the directive and delegates management of subordinate goals to the secretariat.
2. The secretariat establishes the analyst's goal and commissions an integration agent to identify all subscribers. It records the claim that subscription coverage should improve impact decisions. It commissions the analyst separately once the graph is available.
3. An independent check of graph A finds both subscriptions. A downstream analyst using graph A flags both consumers as dependent on the field. The first observation supports subscription coverage. The second records a false positive. The effect on real integration failures remains unknown.
4. A reviewer challenges the secretariat's use of subscription coverage as a sign of impact accuracy. The secretariat supplies its rationale. An independent reviewer upholds the challenge. The secretariat revises the increment to require evidence of field use and a separate category for unknowns. It commissions fresh work against that revision.
5. The next analyst uses graph B, produced under the revised increment, and flags Billing only, with the source trace. Record this success against the new revision. Preserve the earlier miss. A comparison of two examples alone cannot establish that the revision caused the improvement.
6. The secretariat asks the board how to treat unconfirmed dependencies under a tight change window. A clarification that changes the intended trade-off creates a new directive revision. Earlier trials retain the original instruction.

The case should also let the board ask whether its clarification helped. Later observations can challenge the instruction, the assessor or the decision to revise the increment.

## The records

Use stable identities for participants and for things that persist across revisions. Give every historical record its own immutable ID. References to versioned things name an exact revision. Record the author, when they acted, what they relied on and their reason. A later correction identifies the record it corrects. Never edit the original in place.

| Record | Minimum information |
|---|---|
| Participant | Stable actor ID, person, software agent or organisation, and display name. Record any persona version used on the particular action. |
| Directive | Panel, desired effect, beneficiary, scope, priorities, constraints, budget, guidance, and the decision that adopted this revision. It is the root goal. |
| Subordinate goal | Parent goal revision, intended effect, beneficiary, scope, responsible participant, expected sign of progress, constraints and the decision establishing it. |
| Contribution claim | Which increment is expected to help which goal revision, in what circumstances, why, and what observation would count against it. |
| Delegation | Grantor, recipient, exact goal revision, permitted decisions, limits, validity period, right to delegate further and any parent grant. |
| Decision | Actor, action, exact targets, time, reason, directive or delegation relied on, and any supporting or contrary evidence. |
| Commission | Issuing decision, recipient, goal revision, named task, permitted input revisions, output requested, trial limit and end time. |
| Work and use | Unique trial ID, commission, actor, goal revision, exact input and output artefact revisions, and trial outcome including failures. |
| Observation | Goal revision, specific subject observed, observer, time, circumstances, source or run reference, measure, value and unit. Preserve the denominator and observation period where applicable. |
| Finding | Target revision or decision, reviewer, interpretation, supporting and refuting observation IDs, method or guidance version, uncertainties and proposed response. |
| Challenge and response | Exact target, challenger, grounds, evidence or example, requested resolution, designated reviewer, reasoned decision and any resulting revision or withdrawal. |

The same actor may perform different roles in different sessions. A persona describes how an agent acted. A reference to a persona never identifies the accountable actor or entitles the holder to exercise a mandate.

Use one parent for responsibility in this first case. Additional contribution claims can connect an increment to several goals. A useful contribution to another goal carries no authority over it. Reject cycles in the parent chain. Support a contested contribution without invalidating the underlying goal.

### Following evidence across tasks

Give each output an immutable reference to the producing trial and its particular output. A downstream trial records the exact references it consumed. Attach an observation to the trial it describes. In the example, trace the analyst's answer through the input graph revision to the producing trial and the increment revision that commissioned it. Include these references in the report. A shared goal, similar content or nearby timestamps cannot establish use.

If a trial's inputs are unknown, retain the analyst's observation and label the contribution unknown. If it used several outputs, preserve all the links without dividing credit between them. A later observation about graph A still belongs with A after graph B is available. These links demonstrate exposure. Estimating a causal effect requires a comparison in a later phase.

## Reconstructing a decision

The case declares the participants, the governing panel and an independent review assignment for each participant. Those declarations are fixed test inputs. A real deployment will need authenticated identities and protected appointments. An agent's own assertion of identity or a successful replay cannot satisfy that requirement.

Use one ordered sequence of entries. Each has a unique increasing position, a UTC time and an actor. Times never decrease. Position settles ties. A decision and the records it creates form one entry. Other references must resolve to earlier entries. Evaluate only the requested prefix. The cutoff time is the time of its last entry. This makes a historical answer independent of today's date.

For each decision, report whether the actor was within their mandate **at that point**, the chain used and the reasons for any failure. Separately report whether the mandate still applies at the cutoff.

1. The panel alone adopts, replaces or retires a directive and makes the initial grants against it. The panel may amend its own direction following a challenge.
2. A delegate names one grant for the action. Check the actor, action, scope, time window and the complete chain to the directive. Authority can cover the named goal's descendants. A grant to manage subordinate goals allows creation beneath its scope and revision or retirement of descendants. It cannot change the goal from which that authority derives.
3. A commission lets the named recipient undertake only the stated task using permitted inputs and report results. It conveys no power to change goals, issue grants or commission others. Each attempted trial consumes one place, including a failed trial. A retry with the same ID is a duplicate. At trial start, check the commission, its goal and the issuer's complete authority chain again. Expiry, withdrawal or supersession stops further starts. Work already begun can still report its outcome. Observations of past work remain admissible.
4. For this first case, use explicit permitted actions, goal ancestry, a start time inclusive and end time exclusive, and a maximum number of trials per commission. A grant can restrict further delegation. Carry the directive's other constraints and budget through the report for examination. Flag prose conditions as requiring judgement. The reader cannot authorise expenditure or prove that a cumulative budget has been respected.
5. Further delegation requires express permission. Every grant narrows or preserves the parent's scope, permitted actions, time window and limits. Combining unrelated grants to obtain a wider mandate is invalid. A grantor or the panel can withdraw a grant. Withdrawal or expiry also ends its dependent grants.
6. A replacement goal supersedes the current revision of that same goal. A retirement ends it. Neither transfers an old grant or silently moves descendants to a new revision. Show affected descendants as awaiting reconsideration. A delegate with a valid grant higher up the tree may explicitly renew them against a current parent.
7. A correction adds an annotation to the earlier entry. It cannot retroactively grant or remove authority. Changing a mandate requires a new authorised decision, effective from its position onwards. For example, extending an expired grant requires a fresh grant. An intervening trial remains outside the original window.
8. Preserve out-of-scope attempts and explain them. They produce no effective decision or downstream authority. Missing or ambiguous information yields an indeterminate finding and cannot justify further authority. Preserve the original history even when an earlier decision is subsequently criticised.

### Challenge and 360° review

Every participant can submit an observation, a finding or a challenge, including a challenge to a grant, an assessor, a previous resolution or the board's guidance. No grant to manage the target is needed to question it. The person or agent responsible can respond and supply evidence. The subject of a challenge cannot settle it alone.

An open challenge flags the affected decision for review. It does not by itself withdraw authority. A grantor or the board can explicitly withdraw a mandate while the issue is examined. The review should show both facts side by side.

Route the challenge by the actor who made the challenged decision. A challenge to a goal goes to the goal author's reviewer, a challenge to a grant goes to the grantor's reviewer, and a challenge to delivery goes to the performer's reviewer. An independent reviewer may be an agent. If the designated reviewer is the challenger, the decision maker, the assigned performer for the disputed work or unknown, leave the challenge open and flag the conflict.

The reviewer can uphold or dismiss a challenge with reasons. A finding against a board directive goes back to the board for a reasoned response. A finding against the secretariat follows the same route to its accountable decision maker. Only the participant with authority to implement a remedy can change the goal or mandate. Track the finding, the remedy and the later observation of its effect separately.

## Reading the result

Show the goal as it stood at the cutoff, its intended beneficiary, parent chain, claims about contribution, accountable participants, decisions and their authority, direct observations, downstream observations, disputed findings and unresolved questions. Include references to original records. Order histories by position. Never average a child's results into a parent's outcome.

For the example, a reviewer should be able to recover the following after the secretariat asks for clarification and before the panel replies.

```text
Goal            Identify consumers affected by an order number change
Responsibility  Panel → Secretariat → Integration agent and analyst
Earlier case    Graph A. Billing and Volume Metrics flagged. One false positive.
Revised case    Graph B. Billing alone flagged. Field use traced to the source.
Review          Subscription coverage was an inadequate test of field use.
Open question   How should analysts treat an unconfirmed dependency?
Parent effect   Unknown. No incident observation is available yet.
```

An absent result differs from a measured zero. Distinguish an observation about the work, a judgement about that observation and a claim that the work caused a later outcome. For example, zero incidents with no exposed changes provides no estimate of the incident rate. Repeat observations retain their case and source identities so later scoring can detect duplicate evidence.

## Place in Chthonios

The case exercises the meaning of records before we settle their representation in the pack. The local service already exposes PROV terms for people, software agents, organisations, delegation, acting on behalf of another and revision history. It also exposes kit persona profiles and OSLC test results. Use those where their meanings fit. Acting on behalf of someone in the past is evidence about an action. Permission to act in the future requires a mandate.

The production design will need to map these records into the graph and verify identity, permissions and completeness of history. That mapping is a separate decision before live use. Preserve exact version references, the service's access boundaries and the distinction between an agent and its persona. Never infer a missing grant from an inaccessible resource. Retrieve vocabulary from the service and include `apiVersion` in resource references and requests by kind.

The current eval service assesses evidence for Statements. A Statement's gate alone cannot establish success at a downstream task. The benchmark may eventually use that assessment as one observation. Any eval operation goes through chthonios. The existing human approval boundaries for deployments, permissions, shared eval methods and promotion policy remain in force.

## Acceptance examples

| Given | The review must show |
|---|---|
| The same corpus moves between unrelated workspaces and is also supplied as a stream | Identical output at the same cutoff, including the same corpus identity and evidence references |
| An authorised secretariat revises a subgoal | The new intent, reason and delegation, with the old result still attached to the old revision |
| An agent and a person hold equivalent grants | The same authority result for the same action regardless of actor type |
| A delegate tries to change the directive, exceed its trial limit or grant more power than it holds | An ineffective attempt, the failed condition and no new authority |
| A grant expires or is withdrawn after valid work | The work was within scope then. New work relying on the same chain is out of scope. |
| The grantor corrects the end date after expiry | The annotation is visible. Only a new grant can authorise future work. |
| A commission is still within its trial limit when its issuer loses authority | The recipient can report the last trial but cannot start another. |
| A goal helps two other goals | Both contribution claims are visible. Only the authorised path confers responsibility. |
| The secretariat reviews its own failure | Its evidence is visible. A self-issued resolution leaves the challenge open. |
| The secretariat sets a goal for another agent | Challenges to the goal and to the agent's work reach their respective reviewers. |
| The board clarifies a contested priority | A trace from the challenge to the response and new directive. Earlier answers are reproducible. |
| A local check succeeds and a downstream decision fails | Both observations survive. The report makes no unsupported claim about the board's goal. |
| Two analysts use different revisions under the same goal and a third has unknown inputs | Each known observation traces to its own production history. The third is unattributed. |
| An assessment changes with a new method | The original observations remain intact, with the previous interpretation still retrievable. |
| An unknown actor, duplicate ID, invalid time order or cyclic parentage makes the case ambiguous | A diagnostic identifies the offending entry. No successful review is inferred from invalid input. |

## Scope and builder choices

This increment ends with a replayable example and tests. Leave the exact fixture encoding, module layout, validation library and report formatting to the builder. Keep input and output documented and deterministic. Use temporary synthetic data for negative cases. Do not edit the order façade sources or expected answers. No checkout of the staging repository is required to build, test or run the reader.

Phase 2.2 will describe actual runs, pinned inputs and the conditions needed to regenerate work. Scorecards, statistical selection, production access control, autonomous execution and persistent personas are later work. Passing the example never promotes a skill, changes an agent's permissions or triggers a live experiment.
