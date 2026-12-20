# The Chthonios vision

**Chthonios becomes a goal-directed, continuously improving organisation of agents, with an institutional memory of what works, under what circumstances, and why.**

**The next milestone is a working agent people can use.** Run a real model through the AI SDK, let a Chthonios event trigger useful work, then talk to the Secretary in your own CLI session. Each increment should leave someone able to run the software and inspect what happened. See the [live delivery plan](../../chthonios-context-agents-server/docs/live-agents.md).

The measure of the organisation is what it helps people and agents achieve. A goal may be as broad as delivering business change safely or as narrow as identifying which consumers depend on a particular field. The same question applies at every scale. **What became possible, safer or more reliable for whoever depended on the work?**

Chthonios remembers the goal, the choices people and agents made, the circumstances in which they made them, and what happened afterwards. It keeps enough evidence for a future participant to challenge an old conclusion, try another approach and explain why the organisation changed its mind.

## People and agents share responsibility

Agents are first-class participants alongside the expert panel. They can hold delegated authority, exercise judgement, commission work and challenge decisions. A decision carries the identity of its maker, the authority under which they acted and the reasons for acting. The delegation itself can be challenged.

The **platform constitution** establishes the standing offices through which Chthonios operates. It defines who can make which decisions, the procedures and rules of order they must follow, how decisions can be challenged and how the constitution can be amended. Expect the set of standing agents to evolve during the platform’s initial development and to remain fairly stable thereafter.

Each **expert panel** is responsible for the outcomes of its programme. Within the constitution it sets intent, priorities, constraints, resource budgets and the rules for delegation and promotion. It writes guidance on what good work should achieve. It leaves the scoring of individual results to the evaluation process.

The **Secretary** is the standing agent you speak to in your own CLI session. It is a persona, a skill and a session hook from the kit, spoken by the session's own model. It works only through Chthonios, so requests and findings persist after you close the terminal. You can ask it to arrange work, pick up a previous request or explain a result. It represents the Secretariat to you and identifies who actually did the work.

The **Secretariat** is a standing office established by the constitution. The same Secretariat can serve several panels, each with its own mandate, permissions and budget. A panel can withdraw its mandate. The Secretariat retains its identity, its outstanding obligations and its responsibilities to other panels.

The Secretariat negotiates between each panel and those doing the work. It turns directives into achievable increments, commissions experiments, organises independent evaluation and brings the evidence back. Within its mandate it can create, revise and retire subordinate goals without seeking permission for every decision. It can challenge the panel's instructions and ask the panel to resolve a conflict in priorities.

| Responsibility | Contribution |
|---|---|
| Delivery | Use skills, models and other resources to produce an outcome. Report uncertainty and obstacles. |
| Evaluation | Examine the work independently, test its downstream effects and record evidence for and against claims of success. |
| Improvement | Explain failures, propose alternatives and test whether a change helps. |
| Secretary | Keep the conversation going across sessions. Take requests to the Secretariat and bring back progress, findings and outstanding questions. |
| Secretariat | Coordinate the work, review every contributor, account for decisions and act on findings within delegated authority. |
| Governance | Decide what matters, which trade-offs are acceptable and where authority begins and ends. Respond to challenges. |

These responsibilities can evolve. How the organisation divides the work is itself open to evaluation.

## Every increment has a purpose

Consider a team changing a field in an order message.

```text
Deliver business change safely and efficiently
├── Reduce unintended integration failures
│   ├── Improve change impact analysis
│   │   ├── Identify which consumers depend on a changed field
│   │   └── Distinguish confirmed dependencies from inferred ones
│   └── Improve the evidence available to the analyst
│       ├── Preserve field mappings when ingesting contracts
│       └── Trace each dependency to its source
└── Reduce delivery lead time
    └── Reduce the time needed to reach a defensible change decision
```

The panel might give this guidance.

> An architect must be able to determine which consumers a field change could affect, including indirect consumers, and distinguish confirmed dependencies from inferred ones.

An ingestion agent builds a graph. A second agent uses that graph to advise the architect. Billing reads the order number. Volume Metrics receives the same event but ignores that field. The useful distinction is between receiving a message and depending on a particular part of it.

We can measure whether ingestion preserved the distinction, whether the analyst reached the right conclusion and, eventually, whether the change avoided a failure. Each observation answers a different question. A successful benchmark gives us a reason to try the change. Its effect in use tells us whether that confidence was justified.

**Our belief that one goal contributes to another is itself a hypothesis.** When ingestion scores rise and impact decisions get worse, the organisation should investigate the skill, the scorecard and the assumed connection between the two goals.

## A 360° review of the whole organisation

The secretariat runs a continuing performance review. Those who commission work, those who do it and those who depend on it can all contribute evidence. The review includes the secretariat itself and the quality of the direction it received.

Each review is itself a corpus. Wherever it lives, another participant can follow its evidence, reconstruct what was known at the time and challenge the conclusions. A later review can examine how well that earlier review served the goal.

| Subject | Question for the review |
|---|---|
| Skill, model or persona | Where did it improve the outcome, and where did another choice work better? |
| Evidence or heuristic | Did it help distinguish a justified conclusion from a plausible mistake? |
| Benchmark | Does it represent circumstances the organisation actually encounters? |
| Scorecard | Did it predict which results would be useful downstream? |
| Evaluator | Did it detect significant defects and recognise equally valid solutions? |
| Secretariat | Did it commission the right work, use resources well and respond to contrary evidence? |
| Panel directive | Was the goal clear, achievable and consistent with other priorities? |
| Delegation or organisational structure | Did the right participants have the authority, information and independence to act? |

Feedback can travel all the way back to the panel. A useful finding might read like this.

> You asked us to find every potentially affected consumer and to avoid unnecessary investigations. We can identify some dependencies only by inference. Should we flag these for investigation separately, or exclude them from the change decision? The attached cases show what each choice would miss.

The panel can clarify its goal without having to mark the cases. Its response and the consequences of that response become part of the next review.

## The scorecard is subject to evaluation

Agents translate expert guidance into versioned scorecards. They combine repeatable checks, independent judgement and observations from subsequent use. They retain the underlying measurements, their sources and their uncertainty so another scorecard can reassess the same work.

Quality has several dimensions. Correctness, completeness, fidelity to sources, handling of uncertainty, consistency, maintainability, cost and elapsed time can all matter. The goal determines which matter most and which failures are unacceptable. A summary score should always lead back to the evidence and trade-offs behind it.

We can test an evaluator by removing a dependency, reversing it, duplicating evidence or introducing an unsupported claim. We can also present the same valid result in a different form. A useful evaluator detects the damage and recognises the equivalent solution.

The strongest test comes later. Did the scorecard favour the variant that helped the next participant achieve the goal? Independent observations give the review a place to settle. Where the evidence is inconclusive, uncertainty stays on the record.

## Regenerate the work and compare alternatives

An execution leaves a record of its goal and guidance, source inputs, skills, models, personas, tools, environment, evaluation method and resulting work. Future agents can reconstruct the conditions, repeat the work and vary the choices. Repeating the conditions lets us observe how much the results vary.

An experiment may involve thousands of executions. We can change one element to investigate its contribution, then test combinations to discover interactions. We compare against the current approach, reserve unfamiliar cases for independent testing and record failures as carefully as successes.

Selection is conditional. A fast, inexpensive configuration might win for routine changes. Another might earn its extra cost when a missed dependency could interrupt a critical service. The organisation remembers where each earned that confidence and what evidence would cause it to reconsider.

Under the agreed rules, a variant may be retained, revised, promoted, rolled back or retired. The same discipline applies to a proposed improvement in how we evaluate the variants.

## How we get there

The server-hosted kit gives us versioned skills, scripts, handlers and persona profiles. The offline measurement tools let us review work across ordinary agent sessions. Phase 3 extends that work to participants who retain responsibilities across sessions.

| Phase | What it makes possible |
|---|---|
| 2.1 — Goals and authority | Trace a directive through delegated decisions and subordinate goals to the outcome each is intended to improve. Challenge any link. |
| 2.2 — Execution records | Reconstruct the work, vary its inputs and preserve observations independently of a score. |
| 2.3 — Scorecards | Turn expert guidance into versioned, testable criteria. Reassess earlier work when the criteria change. |
| 2.4 — Benchmarks | Compare configurations on repeated, independent trials and relate the results to use in the field. |
| 2.5 — Evaluation of evaluators | Test whether the benchmarks, scorecards and judges recognise improvements that matter. |
| 2.6 — Selection and promotion | Adopt a better approach where the evidence supports it, under a rule agreed in advance. |
| 3 — Persistent agents | Give the Secretary and other agents continuity, individual credentials and the ability to act on events and schedules. |
| 4 — Continuous improvement | Turn experience into experiments, revisions, selection and renewed 360° review. |

## The agent server

The [agent server](../../chthonios-context-agents-server/README.md) is versioned independently of the toolkit and context pack. Its TypeScript prototype uses Node.js workers for agent execution and Fastify for asynchronous HTTP delivery. Links to other repositories here assume adjacent checkouts.

An agent class builds on a persona profile. The profile describes how the agent approaches its work. The class adds the [operating conditions](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#from-persona-to-agent) that let it take responsibility for work over time. Each instance has its own identity and answers for its actions. The [logical resource model](superpowers/specs/2026-12-15-agent-resource-model.md) links those identities to their memory, authority and work.

Each agent instance has its own [memory graph](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#the-lifetime-of-an-instance) for its lifetime. The agent server can release computing resources between executions. When work resumes, it selects the relevant, authorised context for that task. Storing the graph as resources in Chthonios should preserve history and obligations across sessions, model changes and service restarts.

Each class also has a [memory graph of its own](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#class-memory). It accumulates experience across instances, even when every previous instance has been archived. A new analyst can learn which techniques helped its predecessors, where they failed and what evidence supports each conclusion. We expect millions of observations. The amount of context needed to answer one question should stay small as that history grows.

For routine work, the persona guides judgement and the skills supply methods for finding and using evidence. An agent can call on the [Librarian](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#the-librarian) on demand when selecting context becomes a substantial task of its own. The [Curator](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#knowledge-curation) maintains the quality of knowledge across the graphs entrusted to it.

**The agent server responds only to events that Chthonios publishes, and writes its results back to Chthonios. Clients never connect to it.** It acknowledges valid HTTP events immediately. Delivery is best effort and events can be dropped. Its [deterministic dispatcher](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#deterministic-event-dispatch) then uses a local copy of routing rules maintained on the main Chthonios server. An event describes what happened. The rules determine which agents receive it. Routing requires no model call.

Chthonios owns the execution loop. A disposable worker process carries out one attempt on behalf of an appointed agent. The agent server checks permissions, mediates access to models and tools, accounts for resources and preserves the execution record when the worker exits.

When the work calls for judgement, the server applies the agent class’s default and selection policy to [choose the first model deterministically](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#choosing-a-model). The agent can change models within its mandate and resource budget. It can use evidence from comparable work to judge when a more capable model justifies the extra cost. Changing models preserves the agent’s identity, persona and obligations.

The agent server supports [two kinds of agent](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#two-kinds-of-agent). Each **standing** class has a single instance within a server. Its role, mandate and commission can continue across many assignments. A **temporary** class is a prototype for many individually accountable agents. Each instance has a narrow role, a bounded mandate and a finite commission. When its work ends, we archive the instance and its history.

Keep each agent’s scope as small as the responsibility allows. Prefer several specialists working together through delegation, events and messages over one agent handling the whole problem alone. The underlying Chthonios server provides the publish-subscribe backbone. We can measure whether the narrower context improves results enough to justify the cost of coordination.

Separate the authority to [define a class, instantiate it and commission work](superpowers/specs/2026-12-15-agent-identity-and-lifecycle-design.md#who-can-create-an-agent). Defining a class shapes every future instance, so it requires greater authority than appointing one agent. Let agents define temporary classes within delegated limits so they can try new divisions of work quickly. Creating or changing a standing class changes the organisation’s enduring responsibilities and warrants the highest scrutiny.

The following phases describe capabilities. Bring forward the smallest pieces of dispatch, delegation and conversation needed for a working service. Use the existing authority, access and spending limits. Extend them when live work exposes a specific gap.

| Phase | What it makes possible |
|---|---|
| 3.1 — Agent identity and lifecycle | Give each class and each instance its own memory graph. Preserve the links between them through suspension, retirement and archive. |
| 3.2 — Agent execution | Carry out a commission in isolation and account for the model, tools, skills, inputs and results of each attempt. |
| 3.3 — Memory and continuity | Recover obligations, share lessons across instances and select relevant evidence from millions of observations within a task’s context budget. |
| 3.4 — Events and scheduling | Route knowledge events deterministically to subscribers and resume work when evidence arrives, a deadline approaches or a recurring review falls due. |
| 3.5 — Commissioning and coordination | Delegate work through messages, follow each commission and establish who produced and reviewed each result. |
| 3.6 — The Secretariat | Extend the work people can request through the Secretary. Coordinate goals, experiments, independent evaluation and decisions using the Phase 2 workflows. |
| 3.7 — Operational governance | Give people oversight of the organisation, its resource use and failures, with ways to intervene and recover. |

In 3.6 the Secretariat will coordinate registered comparisons while the original evidence remains reviewable offline. Automatically generating alternatives and repeatedly selecting among them belongs to Phase 4.

### Where Phase 3 stands

**3.3f is under way.** A [live model call](../../chthonios-context-agents-server/docs/live-agents.md#1-make-the-first-live-call) and an [event-triggered analyst](../../chthonios-context-agents-server/docs/triggered-analyst.md) both work. Its persona and skill come from the service, and another process can retrieve its cited finding. Agents stay independent of the model provider.

**The [Secretary](secretary.md) runs live.** It records a request for a named task, and the agent server enacts it. An earlier version ran inside the agent server and was withdrawn, because clients must not connect to it. It [answered three live requests](../../chthonios-context-agents-server/deploy/README.md#live-result) from published images on 20 December 2026. Next is the second task.

1. Ask the Secretary, in your CLI session, to arrange a check. The skill records the request as an Event in Chthonios, which publishes it to the agent server.
2. Close the CLI and let the work run. In a new session, the Secretary reads the finding from Chthonios, shows the evidence and accounts for unfinished work.

Keep the rich vocabulary and the existing tests. Judge progress by what a person can run, ask and verify. Take up further modelling only where a missing capability blocks that work.

The prototype demonstrates [identity and lifecycle](../../chthonios-context-agents-server/docs/identity-and-lifecycle.md) (3.1) and [supervised execution](../../chthonios-context-agents-server/docs/execution.md) (3.2). The memory rehearsals use real worker processes, scripted model choices and an in-memory service.

| Increment | What we can demonstrate |
| --- | --- |
| 3.3a — [Memory vocabulary](../../chthonios-context/memory/index.md) | Several participants can recall the same occurrence and challenge individual interpretations. |
| 3.3b — [Formation and reconciliation](../../chthonios-context-agents-server/docs/memory.md) | A replacement client recovers an analyst’s interpretation and a separate account of a failed attempt after a lost notification. The committed duty remains discoverable independently of either recollection. |
| 3.3c — [Bounded retrieval and attention](../../chthonios-context-agents-server/docs/retrieval.md) | The Secretariat commissions the Librarian, resumes with private notes and reconsiders a recommendation. A new Ledger refutation prevents stale approval even when its notification is lost. An unrelated Billing change leaves approval eligible. |
| 3.3d — [Class memory and shared lessons](../../chthonios-context-agents-server/docs/class-memory.md) | After two Orders analysts retire, a Billing analyst learns their alias technique without seeing their private notes. A false match prompts the Curator to trace affected decisions and propose a correction. Billing verifies the dependency against the contract. An authorised decision adopts the revised lesson. |
| 3.3e — [Preservation and curation](../../chthonios-context-agents-server/docs/preservation.md) | After the analyst retires, routine search finds revision 8 and a permitted historical citation recovers revision 7. The rehearsal distinguishes failed preservation from authorised destruction. |

**In parallel,** the [lesson vocabulary handoff](../../chthonios-context-agents-server/docs/superpowers/notes/2026-12-17-lesson-vocabulary.md) carries the Ledger example into `chthonios-context`. A shared lesson has its own history. Each class records how it adopts a particular revision. Ordinary Statements can support a lesson directly. The Context project has approved designs for shared foundations, Claims and Lessons. A Claim can bring several attributable assertions together for independent assessment of a proposition.

Two parts of later increments came forward. The [HTTP dispatcher](../../chthonios-context-agents-server/docs/agent-dispatch.md) handles events (3.4), and the Librarian rehearsal exercises one bounded delegation (3.5). Scheduling and general commissioning remain open.

The context pack defines [commitments and their history](../../chthonios-context/commitment/index.md). Chthonios separately implements [policy-controlled publication](../../chthonios/docs/iac/knative.md) and [conditional operations over resource scopes](../../chthonios/docs/iac/resource-scope-contract.md). After the first live demonstrations, the [agent-server roadmap](../../chthonios-context-agents-server/docs/architecture.md#memory-and-continuity) continues 3.3f with deeper integration, recovery across Chthonios restarts and measurements of retrieval quality and cost as the history grows to millions of observations.

## Institutional memory

The graph can hold both of these claims.

> Ingest version B improves dependency discovery for enterprise integration contracts compared with version A.

> Scorecard C predicts which graphs will help architects make correct change impact decisions.

Each claim can accumulate supporting and refuting evidence. Each can be revised as circumstances change. An agent inheriting a decision can recover the alternatives, the reasons for the choice, the authority behind it and the eventual outcome.

This is the purpose of persistent agents. They can follow a decision beyond a single session, return when its consequences become observable and reopen the question when the evidence changes.

**The organisation learns how to do the work, how to recognise good work and when to ask for better direction.**
