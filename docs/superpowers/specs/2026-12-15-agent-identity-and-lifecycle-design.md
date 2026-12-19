# Phase 3.1 — Agent identity and lifecycle

**Platform model · 15 December 2026.** For the running prototype, see the adjacent agent server’s [identity and lifecycle guide](../../../../chthonios-context-agents-server/docs/identity-and-lifecycle.md). The [Phase 3 sequence](../../chthonios-vision.md#the-agent-server), the two kinds of agent, the preference for narrow scope and coordination through Chthonios pub-sub are agreed. The distinction between defining, instantiating and commissioning is agreed. The specific grants, lifecycle details and examples below are proposals.

The companion [logical resource model](2026-12-15-agent-resource-model.md) defines the proposed relationships, ownership and versioning rules. Its [worked example](2026-12-15-agent-resource-model.md#walk-through-the-ledger-example) shows how to replay an existing grant, commission and execution after authority changes.

## Who answers for a decision next month?

A temporary analyst reports that Ledger reads the order number. The Secretariat, coordinating the review under a panel mandate, accepts the finding and undertakes to check the architect’s plan. A month later, the plan arrives. The analyst has been archived. The Secretariat’s original session has ended, its model has changed and its credentials have rotated.

Who owes the follow-up? Can they still read the plan? Who can independently review the original answer? These are three separate questions.

**An agent is a software participant that can accept responsibility for work and remain answerable for its decisions across sessions.** Its identity lets us follow those responsibilities over time. It can have unfinished business while no process is running.

## From persona to agent

The persona is part of the class definition. The class adds what the agent server needs to appoint, coordinate and oversee an agent with that persona. Choosing the class also chooses the persona for the work.

| Concept | What it contributes | Example |
|---|---|---|
| Persona profile | Instructions, expertise, judgement and standards for reporting uncertainty. | A dependency analyst distinguishes evidence that a system reads a field from evidence that it receives a message. |
| Agent class | The persona plus the role, lifetime, permitted tools, delegation limits and subscription selector. The class has its own memory graph. | A temporary dependency analyst examines supplied contracts. The class retains evidence about which techniques helped analysts identify dependencies. |
| Agent instance | A persistent identity with its own lifetime memory graph, appointments and obligations. | The analysts appointed to check Ledger and Billing share a class. Each has a separate memory graph and answers for its own finding. |

The profile can still guide someone working in an ordinary session. Loading it alone creates no appointment, credentials or mandate.

### Proposed versioning rule

Bind each class revision to one exact [kit version of its persona profile](../../mcp.md#the-kit). Record the class revision on the appointment and the revisions actually used on each execution. A new default profile release leaves existing class revisions intact. Adopting changed instructions requires a class revision under the applicable authority. A change to operational limits can reuse the existing profile version.

For example, a new analyst profile might require an explicit citation for every claim of field use. A reviewer must be able to tell which analysts worked under that instruction. A standing agent that adopts the revised class keeps its identity, outstanding obligations and earlier decisions.

### Choosing a model

**Agreed principle.** The agent can choose the model for each execution within its mandate and resource budget. The same analyst might use a lightweight model to check a direct field mapping and a stronger model to trace an alias through several contracts. Both decisions belong to the same agent.

**Model selection principles**

1. Establish which choices the class, current mandate and commission permit. Check provider, data sensitivity, processing location, tool access and remaining budget before sending any material. Honour any model or reasoning setting fixed by a registered trial.
2. Choose among eligible options using the task’s difficulty, required context, available time, expected cost and relevant [Phase 2 evidence](../../selection.md). If no permitted option can do the work, report the constraint to the commissioner.
3. Record the choice and its reason alongside the attempt. Keep the requested settings separate from the [reported provider, model, revision and reasoning level](../../trial.md#settings). Preserve measured cost, elapsed time and outcome where available. Leave unknowns explicit.

For example, a trial comparing two skill versions may fix the model to isolate the effect of the skill. If that model becomes unavailable, record the interruption. Silently switching models would leave the comparison unable to explain the difference.

**Phase 3.2 decision.** The class declares a default model and selection policy. The server chooses an eligible first model deterministically. During execution the agent can request a switch within the applicable permissions, budget and trial constraints. [Dispatch](#deterministic-event-dispatch) has already identified the recipient by then. Receiving an event incurs no model call by itself.

## Class memory

**Every agent class has a first-class memory graph in Chthonios, independent of the lifetime of its instances.** A temporary class can have no active instances and years of accumulated experience. A standing class also has a separate graph, even with a single instance. Its outstanding assignments belong to the instance. Evidence about how to perform the role belongs in class memory.

| Scope | Question it answers | Example |
|---|---|---|
| Instance | What did this participant do and what does it still owe? | The Ledger analyst traced an alias in a particular contract revision. |
| Class | What have participants doing this work learned, and under which conditions? | Tracing aliases helped analysts find indirect readers, but produced false positives when aliases were reused across namespaces. |
| Organisation | What can other roles rely on? | Analysts and architects share an agreed definition of a confirmed dependency. |

### Proposed sharing rules

Keep the class graph attached to the stable class identity. Link each contribution to the contributing instance, class and persona revisions, circumstances, outcome and supporting evidence. A later revision can reconsider earlier findings. Recording an observation leaves the authorised class definition unchanged.

Share a specific observation or finding with its provenance. Keep unrelated working material in the instance graph. If ten reports repeat one observation, a reviewer should be able to trace them to that single source. Preserve contrary evidence and later corrections alongside the original claim.

A new instance starts with its own graph. It can consult permitted class knowledge by reference. Record which revisions actually informed a decision. In a [held-out benchmark](../../benchmark.md), restrict that access to the registered inputs. A fresh identity alone cannot prevent exposure through shared memory.

### Knowledge curation

**Agreed principle.** Knowledge curation is a general agent class in its own right. The same responsibility applies across the memory graphs of different classes and the organisation’s shared knowledge graphs. Adding a class gives the curator a potential new subject of work without requiring a new curator.

**Proposed starting point.** Appoint one standing curator per agent server. Its scope is narrow in purpose and broad in application. It maintains the connection between a reusable lesson, the circumstances in which it holds and the evidence for and against it. Its mandate specifies which graphs it may read, where it may contribute and which changes require review.

For example, ten analysts report that checking aliases helped identify indirect readers. The curator traces eight reports to the same contract and finds a counterexample involving two namespaces. It can propose a narrower lesson, preserve the counterexample and ask a mapping specialist to check the domain interpretation. Other classes can benefit from the curator’s experience in recognising repeated evidence without gaining access to those contracts.

One accountable curator can coordinate many concurrent tasks. It can use change events to identify affected findings and commission temporary specialists to investigate particular claims within their permitted scope. Its instance graph tracks outstanding reviews. Its class graph records which curation methods helped later agents retrieve useful evidence and avoid stale conclusions.

The Curator’s findings remain open to independent challenge, including findings about its own methods.

### The Librarian

**Agreed principle.** The Librarian is an on-demand specialist. An agent can begin and complete a commission without consulting it. The Curator maintains shared knowledge over time. The Librarian selects context for a particular recipient, task and point in time. Each class accumulates evidence about its own methods.

**Proposed starting context.** The server assembles the appointed persona, commission, current mandate, triggering event if any and directly referenced working material by deterministic rules. The agent loads relevant skills as needed. The same starting procedure lets the Librarian begin its own work independently.

For example, a checker with a plan revision and a reference to the Ledger finding can use `chth-ctx-research` to inspect the claim, its status and its evidence directly. The persona guides how the checker weighs that evidence and reports uncertainty. If several mapping revisions use the same alias differently, the checker may delegate the search for relevant exceptions to the Librarian.

**Proposed handover for the Ledger review**

1. The checker asks the Librarian which alias exceptions apply to Ledger. It supplies the plan revision, permitted sources and context budget.
2. The Librarian returns the relevant plan extract, the original dependency finding and the evidence about reused aliases. It identifies the exact revisions supplied. The checker remains responsible for deciding whether the plan covers Ledger.
3. If the mapping is missing or disputed, the Librarian tells the checker what remains uncertain and refers the evidence gap to the Curator. The Curator can commission a mapping specialist to investigate. The checker can report an unresolved dependency while that work proceeds.
4. If the investigation changes the finding, the Curator records the correction and its evidence. A later request can use the correction. The original record still shows what the checker received at the time.

The Librarian may supply only material the recipient is authorised to use for this assignment. A referral to the Curator follows the same access rules. Keep a record of what the Librarian supplied separately from what the checker reported using.

**Evaluate the handover.** Did the Curator preserve the namespace counterexample and link it to the right claim? Did the Librarian include it within the checker’s context budget? Did the checker use it correctly? An omission at each step calls for a different remedy.

### Millions of observations

Design for millions of data points while keeping the work of starting an instance and assembling its context bounded. Phase 3.3 should test both retrieval quality and cost.

- Retrieve relevant findings by task, circumstances and applicable revisions. Use indexes and summaries that can be rebuilt from the underlying evidence. Let an authorised reviewer follow a conclusion back to individual observations.
- Test the same question against progressively larger histories, including millions of observations. Keep the context budget fixed. Add irrelevant records, repeated reports, a rare counterexample and a correction that changes the answer.
- Check whether the counterexample and correction reach the analyst. Measure records examined, bytes transferred, model input size, retrieval time and the quality of the resulting decision. Repeat after archiving the contributors and rebuilding the index.

The scale is a design target. These tests will establish what the implementation can sustain and where it needs to change.

## The lifetime of an instance

**An agent instance is a persistent identity with its own memory graph.** Instantiation allocates that graph as resources on the main Chthonios server and binds it to the agent for its lifetime. A process can end, the dispatcher can rebuild its cache and another worker can resume the task without creating a new agent.

The memory graph is a first-class context graph. Its claims follow the same rules for provenance, evidence, reconciliation, revision and evaluation as those in other corpora. Where evidence already exists in a shared graph, the agent can cite the exact revision it relied on. Access to a reference alone grants no access to its target.

### Memory and execution context

Memory accumulates across the life of the agent. Execution context is the material selected for one task from that memory, the commission and the shared resources the agent may use. A model receives only the relevant, permitted subset. A fresh task can start with very little context even when the agent has years of experience.

| Kind of memory | Example from the order review |
|---|---|
| Working | The analyst has traced an alias to a mapping and still needs to check the target field. |
| Episodic | The Ledger analyst returned a finding on a particular contract revision. |
| Semantic | Ledger reads the order number, with a reference to the supporting mapping. |
| Procedural | Checking aliases before comparing field names helped in earlier reviews. |
| Prospective | When the architect publishes the plan, check that it accounts for Ledger. |

The [memory vocabulary](../../../../chthonios-context/memory/index.md) allows several of these classifications on one recollection. For example, remembering the acceptance of a future duty can serve both episodic and prospective purposes. Phase 3.1 establishes the graph’s identity and lifetime. Phase 3.3b addresses how participants form recollections and recover missing ones.

### Resuming the Ledger review

Before the temporary analyst retires, the standing agent records its own follow-up obligation and a reference to the analyst’s finding. The analyst’s graph is then archived. A month later, the plan publication event reaches the standing agent on a different worker. It recovers the obligation, checks current authority and retrieves the relevant finding and plan revision. It records the outcome before releasing the worker. The analyst’s private working context stays in the archive.

This gives us a concrete continuity test. Shut down the agent server after the handover and discard its local caches. On restart, the standing agent must recover the same identity, graph and outstanding obligation from Chthonios. An authorised reviewer must still be able to trace the finding to the archived analyst.

## Two kinds of agent

| Dimension | Standing agent | Temporary agent |
|---|---|---|
| Instances | One instance of each standing class within a server. Restarting the server preserves the same identity. | The class is a prototype. Many instances can coexist or follow one another, each with its own identity. |
| Time horizon | An ongoing or “infinite game” responsibility. Completing one task leaves the responsibility in place. | A finite undertaking with an explicit end. The instance is archived when its undertaking closes. |
| Role | Maintain a particular outcome over time, such as following up changes to order data. | Answer a specific question, such as whether Ledger reads one field in one contract revision. |
| Mandate | Exercise continuing delegated authority within a defined scope, subject to review, expiry or withdrawal. | Exercise only the authority needed for the bounded task, within its time and resource limits. |
| Commission | An ongoing charge can generate many specific assignments and follow-ups. | A narrow assignment has a defined result, completion condition and limit. It can span more than one session. |
| Context | Retain the decisions, dependencies and obligations needed for continuity. Delegate detailed investigations. | Supply only the task, relevant evidence and permitted tools needed to complete it. |

The distinction concerns the lifetime of responsibility. A standing agent can sleep for months. Several workers handling its events still represent the same accountable participant. A temporary agent can pause for clarification and resume under the same identity while its commission remains open.

An ongoing commission expresses what the standing agent must keep attending to. In a [Phase 2 review](../../review-goal.md#authority-and-review), each concrete commission still names a recipient, an end time and an attempt limit. The standing agent can remain responsible for a goal after its authority to take the next action lapses. It must then seek renewal or escalate the outstanding work.

The platform constitution establishes enduring offices and the rules for deciding, reviewing and changing their responsibilities. The Secretariat holds one such office across panels. Coordinating work is its continuing responsibility. Following up the order change is an obligation under one panel’s mandate. Keep each office’s scope as small as possible and check access separately for each programme.

## Who can create an agent?

Three decisions can occur together, but each needs its own authority. An agent may hold any combination of these powers. None implies either of the others.

| Decision | What it establishes | Why it matters |
|---|---|---|
| Define or revise a class | A reusable description of a role, its purpose, permitted capabilities and limits. Allocate the class memory graph when the class is established. | One change can affect every future appointment. It requires higher authority than creating an instance. |
| Instantiate an authorised class | An accountable participant appointed under a particular class revision. | The appointment identifies who can receive work. The class sets a ceiling on what the instance may be entrusted to do. |
| Commission an instance | A particular assignment to a named participant under a current mandate. | The issuer must be able to entrust that work to that recipient within the applicable limits. |

Agents can propose new roles freely. The consequential decision is who can make the definition available for appointments. Class definitions alone grant no access to a service and cannot change its permission rules.

### Proposed limits on class definition

**Temporary classes.** The panel could authorise the secretariat to define new specialist classes within a named goal, permitted inputs and tools, a time window and a shared budget. Within those limits the secretariat can try a new division of work without referring each experiment to the panel. Record the class revision, its author, the reason for it and the delegation relied on. Keep the definition available for review after the last instance has been archived.

**Standing classes.** Follow the platform constitution to establish, materially revise or retire standing roles. Appointment to an approved role can be delegated separately. A panel’s power to commission work gives it no power to retire the Secretariat. Record who oversees each office and what happens to outstanding work. A successful temporary class supplies evidence for a constitutional decision. Repeated appointments cannot establish a standing mandate.

**Further delegation.** A temporary specialist can commission a narrower task when expressly authorised. Check the [whole chain of grants](../../review-goal.md#authority-and-review). Each descendant stays within the parent’s scope, deadline and remaining resources. Count work across all branches, including failed attempts. Splitting work among new classes or instances cannot multiply the original budget.

### Example of rapid adaptation

The Ledger analyst discovers an unfamiliar field alias. With commissioning authority, the analyst can ask an appointed mapping specialist to investigate. Creating a fresh instance of that specialist requires appointment authority too. If no existing class fits, the analyst can propose an alias checker to the secretariat. Under the proposed limits, the secretariat could authorise that temporary class for the current order review, restricted to the supplied mappings and the remaining budget.

The next analyst can reuse the definition while the authorisation holds. Each appointment and commission remains attributable. If alias checking becomes a recurring need, the secretariat can compare the benefit and coordination cost of occasional specialists with the case for an ongoing responsibility.

## Coordination through Chthonios

Use the underlying Chthonios server’s publish-subscribe backbone for events and messages between agents. An event reports what happened. A directed message can request work, return a result or ask for clarification. Receiving either gives an agent a reason to check its obligations. Acting still requires a current mandate, access and budget.

### Deterministic event dispatch

The agent server receives incoming knowledge events at a single logical entry point. The main Chthonios server holds the routing definitions. The dispatcher caches them locally and matches structured event fields against them. Given the same event and the same snapshot of active subscriptions, it must select the same set of recipients without invoking a model.

**Asynchronous HTTP.** Acknowledge a valid POST immediately with HTTP 202. Match subscriptions and run agents asynchronously in memory. Chthonios currently provides no event windowing or replay. Dropped events are acceptable for the first implementation.

**Phase 3.4 prototype.** A class revision selects independently approved subscriptions by label. A binding identifies the eligible appointment, programme, mandate and permitted response. The dispatcher builds a local routing table from a complete snapshot. See [selecting a response](../../../../chthonios-context-agents-server/docs/agent-dispatch.md#select-a-response).

| Step | Example |
|---|---|
| Declare an interest | The Secretariat subscribes to plan publications for the orders corpus under its review mandate. |
| Receive a fact | Chthonios reports that revision 7 of the orders change plan was published. The event carries an identifier and a reference to the revision. The publisher needs no knowledge of agents. |
| Resolve recipients | The dispatcher matches event kind and corpus against the cached table. It selects the orders agent and any other matching subscribers. A subscriber limited to payroll receives nothing. |
| Dispatch | Group matches by recipient for this POST. Combine equivalent effects while keeping separate commissions and mandates distinct. An unmatched event needs no further work. |
| Act | The orders agent checks whether the plan relates to an outstanding obligation and whether it may proceed. It can complete a routine action directly or use a model if the work requires judgement. |

A temporary class can have many instances. For example, two analysts waiting for clarifications should receive replies associated with their respective commissions. Bind each subscription to the relevant commission and end it when the instance closes. Creating a new instance in response to an event would require separate appointment and commissioning authority.

**Changing the rules.** Refresh the local table as a complete revision so each dispatch uses one consistent snapshot. Test rule changes with sample events and compare the selected recipients.

A subscription grants no access to the underlying material. The [HTTP contract](../../../../chthonios-context-agents-server/docs/agent-dispatch.md#send-a-publication) covers the raw resource body, CloudEvents headers and sender checks. The dispatcher can record an observation, request commissioning or resume an authorised wait. Only resumption can launch a worker. The existing [graph activity records](../../mcp.md#graph-sessions) describe workflow outcomes.

### Following a change across sessions

In the Ledger example, the division of work could look like this.

1. A standing agent receives an event announcing a revised order contract. It accepts responsibility for following the change through to the architect’s plan.
2. It commissions two instances of the same temporary analyst class. One checks Ledger, the other Billing. Each receives the relevant extracts and the same question about the order number.
3. Each analyst returns a finding with its evidence. The standing agent records both findings and the outstanding check on the plan. The analysts’ commissions close and their identities and work are archived.
4. A month later a plan publication event wakes the standing agent. It recovers the obligation and commissions a fresh checker to compare the plan with the two findings. The coordinator verifies independence before relying on the check.
5. The checker reports that the architect omitted Ledger. The standing agent can now identify who established the dependency, who checked the plan and who must address the omission.

For each handover, preserve enough information to trace the triggering event or message, sender, recipient, commission, goal revision and exact evidence used. A deliberately commissioned second opinion needs a distinct assignment and an account of any shared evidence.

### Test the scope preference

We favour many narrowly scoped agents working together. The performance benefit is a hypothesis. Compare one analyst checking both applications with two specialists and a coordinator. Hold the goal, available evidence and overall budget constant. Check missed dependencies and false alarms in the resulting plan, along with handover errors, cost and elapsed time. A specialist can answer correctly while a coordinator loses the finding.

The current [paired benchmark](../../benchmark.md) fixes the performer for each case. It can test the effect of narrowing the inputs given to one analyst. Comparing whole teams will also require tracing the separate commissions and counting every start, including coordination. How to group those records for comparison is an open question for Phase 3.5.

## What earlier phases establish

| Question | Existing concept | Consequence for the server |
|---|---|---|
| Who acted? | [Review participant](2026-12-14-goals-and-delegation-design.md#the-records) | Keep the accountable actor distinct from the harness reporting the result. |
| How did they approach the work? | [Persona profile](2026-12-13-agent-kit-design.md#vocabulary) | Record the version used on the action. Several agents can use the same instructions and one agent can serve in different roles. |
| What were they entrusted to do? | [Goal revision, delegation and commission](2026-12-14-goals-and-delegation-design.md#the-records) | Identify the particular task, scope, limits and decision that assigned it. A title or persona confers no authority. |
| Whose credentials did the service see? | [Graph session attribution](../../mcp.md#graph-sessions) | Establish the relationship between the authenticated principal and the participant. An agent name in a transcript or runtime setting is insufficient. |
| What actually happened? | [Trial record](../../trial.md) | Preserve each attempt, including failure, and distinguish requested conditions from reported use. A conversation can cover several activities. |
| Who can check the work? | [Independent review and selection](../../selection.md#define-the-mandate) | Check involvement in the work and evidence. Changing persona or starting another session cannot make an actor independent of their own decision. |

## Proposed identity rules

Give each agent a stable identity when an authorised participant appoints it. Keep its name, roles, credential history and appointments distinguishable from that identity. Preserve who made each change, when it took effect and why.

An offline review identifies participants within its own history. For live action, require a verified association between the participant in that history and the agent acting now. Matching names across two reviews cannot establish that association. Keep the original review readable without consulting the agent server.

| Change | What carries forward | What needs a fresh check |
|---|---|---|
| The standing agent adopts a class revision with a revised persona. | The same agent owes the follow-up. The original analyst remains responsible for the finding. | Who authorised the change, when did it take effect and which revision governs the outstanding work? |
| The standing agent’s credential rotates. | Earlier actions retain their original attribution. | Does the new credential identify the appointed agent, and can it access the plan? |
| The standing agent’s mandate expires before the plan arrives. | The outstanding obligation remains visible. | Refer the blocked work for renewal or reassignment. The arrival of the plan grants no authority. |
| A successor takes over the task. | The original analyst remains accountable for the answer. | Record who reassigned the work and what the successor may do. Check the successor’s access separately. |
| The analyst is proposed as a reviewer of its own finding. | Its participation in the original work remains visible across class revisions. | Assign an independent reviewer where required. A second identity alone cannot establish independence either. |

## Proposed lifecycle

Keep the state of the participant separate from the progress of any one task. An active agent can be idle, waiting for evidence or working on several authorised commissions.

| Transition | Effect |
|---|---|
| Appoint | Allocate the instance’s identity and memory graph. Record the class revision, who appointed it and who oversees it. Record grants separately. |
| Suspend | Keep the same identity and graph. Prevent new starts and further actions under the suspension. Account for work already in progress and keep open obligations visible. |
| Reinstate | Recheck identity, current authority, access and remaining budget before continuing. An expired grant stays expired. |
| Retire and archive | End further action by that identity. Transfer, close or escalate outstanding work. Archive the instance and its graph together so authorised reviewers can follow decisions and challenges under the original identity. |

For a temporary appointment, record how the commission ended, including cancellation, failure or expiry. Archive the instance even when it failed. A later instance of the prototype receives its own identity and mandate. It inherits no access, private working context or independent standing from a predecessor.

For a standing appointment, completing a delegated task leaves the standing responsibility intact. Suspension preserves the single instance. Retirement needs an explicit decision about the ongoing responsibility and any work still owed.

For the Ledger example, a reviewer should be able to recover who made the claim, who owed the follow-up at each point, whether they could act when the plan arrived, and who ultimately checked the outcome. That explanation must survive the original agent’s retirement.

## Decisions still open

1. **Standing succession.** A standing class has only one instance over its lifetime within a server. If that instance retires, who may close the responsibility or transfer it to a different class? How should the handover preserve unfinished work?
2. **Class governance.** Which constitutional procedures govern changes to standing offices? How far may the Secretariat pass on authority to define temporary classes?
3. **Appointment and oversight.** Who may appoint, suspend, reinstate or retire an instance, and who oversees the secretariat itself?
4. **Continuity across reviews.** How should an authorised coordinator establish that two local participant records refer to the same agent while respecting each corpus’s access restrictions?
5. **Interruption.** If an agent is suspended during an external operation, how do we establish what already happened before permitting a retry or handover?
6. **Curator authority.** Which observations can an instance contribute directly? When may the curator revise shared guidance itself, and when must it refer a proposal to a domain specialist or an independent reviewer?

The first test of continuity is whether the Ledger follow-up survives the archive of both analysts, a server restart and a subsequent notification about the plan. The first test of accountability is whether a reviewer can still trace the omission to the correct handover.
