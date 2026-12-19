# Phase 3.1 — Logical resource model for the agent server

**Logical model · 15 December 2026**

Companion to [Agent identity and lifecycle](2026-12-15-agent-identity-and-lifecycle-design.md) and the [Phase 3 roadmap](../../chthonios-vision.md#the-agent-server).

An analyst discovers that Ledger reads an order number. The analyst retires. A month later a different worker must recover the finding, determine who owes the follow-up and establish whether that participant can act today. The model below makes those three questions independently answerable.

The eight names describe logical responsibilities. See [current contracts](#current-contracts) for the resources already defined. The context pack owns vocabulary and schema decisions. The [agent server prototype](../../../../chthonios-context-agents-server/README.md) exercises the remaining relationships against a controlled service.

## Relationships at a glance

```text
PersonaProfile ── has immutable versions
                         ▲
                         │ pins one
AgentClass ────── has class revisions ─── select subscriptions
    │                    ▲                            │
    ├── owns class       │ adopts a revision          │ bind to a recipient
    │   MemoryGraph      │                            ▼
    └── instances ── AgentInstance ◀──────────── Subscription
                         │
                         └── owns instance MemoryGraph

Panel ── grants Mandate ──▶ issuer ── issues Commission ──▶ recipient
                                                 │            │
                                            has attempts      │ performs
                                                 ▼            ▼
                                             Execution ◀──────┘
```

Read the upper half as identity and routing. The platform constitution governs standing offices and the decisions that establish them. Read the lower half as one commissioned attempt under one panel’s mandate. Several panels can grant separate mandates to the same Secretariat. The issuer and recipient can both be agents. A subscription identifies whom to notify. Starting work requires a separate decision under current authority.

### Identity and scope

Use a stable server context to scope class and instance identities. Workers, processes and replicas serving that context share the same registry. Restarting a worker or renaming a profile leaves the registry unchanged.

Within a service, preserve the full [resource reference](../../../src/mcp/refs.js) of `apiVersion`, `namespace`, `kind` and `name`. Across services retain the issuing server context as well. For a historical decision, retain the exact revision or a verified copy of the content it used. A name that resolves to the latest revision is insufficient for replay.

### Cardinality and ownership

Counts apply within one server context. They include archived instances. A participant can be a person, organisation or agent. The agent server executes work for agent instances.

| Concept | Relationships and limits | Who controls it |
|---|---|---|
| **PersonaProfile** | One kit item has zero or more immutable versions. Each class revision pins exactly one version. Several revisions may reuse it. | Kit authors propose revisions. Kit releasers control the default. The class authority decides adoption. |
| **AgentClass** | One established class owns one class memory graph and has one or more revisions. A standing class has zero or one lifetime instance. A temporary class has zero or more. | The participant authorised to define the class sets purpose, lifetime, capability limits, persona, model constraints and subscription selector. |
| **AgentInstance** | Exactly one stable class, one appointment and one distinct instance memory graph. One effective class revision at a time. Many historical executions are possible. | The appointing authority records the identity, oversight and authenticated principal binding. The agent answers for its actions. |
| **MemoryGraph** | Each agent memory graph has exactly one owner, either a class or an instance. It can refer to many shared resources and revisions. Shared organisational graphs retain their own ownership. | The owner determines whose history it is. Access and curation follow separate grants. |
| **Mandate** | One grantor, one recipient, one goal revision and zero or one parent grant. A participant may hold many grants. One grant can support several decisions within its limits. | A panel originates programme authority within its constitutional powers. A delegate can issue narrower grants only where further delegation is permitted. |
| **Commission** | One issuer, one recipient, one goal revision and one grant held by the issuer. Zero or more attempts. Keep any excess attempts visible as violations. | The issuer fixes the task, permitted inputs, requested result, deadline and attempt allowance. The recipient accounts for its work. |
| **Subscription** | A class revision selects independent subscription revisions. Each binding scopes a response to an appointment and mandate. Temporary and resumption bindings identify the commission. | Approval covers the subscription’s labels, conditions and response. The service checks current authority for each effect. |
| **Execution** | One started attempt belongs to exactly one commission and its named performer. One start, zero or one finish and zero or more outputs. | The server accounts for starts. The performer owns the result. Preserve the identity of any separate reporter. |

## What changes over time

### Reconstructing a decision

Keep each decision’s identifier, actor, effective time, reason, exact targets and authority references. Preserve an unambiguous order when decisions coincide. A reviewer should be able to reconstruct both what applied at the start of an attempt and what applies today.

| Change | Stable identity | New record |
|---|---|---|
| Revise instructions or limits | Class and class graph | Immutable class revision with its predecessor, exact persona version, operating rules and authorising decision |
| Adopt a revision or rotate credentials | Instance and instance graph | Effective adoption or principal binding with its applicable period. Preserve prior bindings without retaining secrets. |
| Renew or narrow authority | Participants and earlier decisions | Fresh grant with its own scope and validity. Explicitly withdraw any earlier grant that must cease. |
| Reassign a task | Original issuer, performer and attempt history | Close or account for the old assignment and issue a new commission to the successor. Link the handover and permitted evidence. |
| Change an event interest | Class and existing appointments | Revised rule and a refreshed local snapshot of active subscriptions. |
| Correct a finding | Graph and original finding | Linked correction with evidence. Earlier executions still cite the revision that informed them. |

### Definitions and appointments

1. **Define.** Establish a stable class identity, its standing or temporary lifetime, a first authorised revision and an empty class memory graph. Keep proposed revisions separate from revisions available for appointment.
2. **Appoint.** Allocate a distinct participant identity and instance graph. Record the appointing actor, decision, chosen class revision, oversight and time. Bind the service principal through an authorised identity process. Keep credential material outside memory and execution records.
3. **Revise.** Pin a new persona version or change operating rules through a new class revision. Record adoption by an existing instance explicitly. Preserve the revision used by each attempt. A model choice within existing limits changes only the execution record.
4. **Suspend or reinstate.** Retain the identity, graphs and unfinished obligations. Stop new starts and deliveries during suspension. Recheck authority, access, pending work and budgets before resuming.
5. **Retire.** Close, transfer or escalate each open obligation. End active bindings and archive the identity with its graph. A successor has a separate appointment and an explicit handover. The retired identity remains attributable.

**Proposed invariants.** A class revision never creates a second standing instance. An appointment retry with the same request and contents returns the same identity and graph. Conflicting reuse is an error. Concurrent requests for the standing slot must agree on at most one appointment. An incomplete appointment stays ineligible for dispatch until its references and principal binding are verified.

The lifetime belongs to the stable class. Turning an experimental temporary role into a standing responsibility calls for a separate governance decision and a new standing class. Cite the experimental evidence without reclassifying its instances.

### Authority and work

The standing agent’s continuing charge is the responsibility it carries between assignments. Each concrete commission remains bounded. A temporary appointment can take one finite commission, with several attempts or sessions allowed within the same undertaking. An appointed instance awaiting its commission has no work to start.

For a commission from the orders coordinator to a Ledger analyst, check four facts separately.

1. The coordinator holds a current mandate to commission this work. Follow one grant chain to its root. Check scope, actions, time, delegation and remaining resources at every level.
2. The analyst is the appointed recipient. Its class, current access and task limits allow the requested action. The issuer’s credentials never pass to the analyst.
3. The commission still applies to the intended goal revision. Its deadline and the entire grant chain still permit a start. A superseded goal, withdrawn grant or unknown binding blocks a new start.
4. Count the start once against the commission and applicable shared budgets before dispatching work. A failed start that consumed an attempt still counts. An intentional retry uses a new attempt ID. Reporting a finish twice cannot start another attempt.

Record the inputs offered, the inputs reportedly used, exact output references, settings, measurements and outcome separately. A session can span several activities. One execution may involve several model calls or none. A model call, a session and an execution have different accounting purposes.

Preserve a start with no known finish as unresolved. If authority expires after a start, retain evidence of the outcome. Recheck live authority before any further protected action. A correction or later challenge appends evidence and leaves the original decision intact.

### Memory and delivery

Keep agent memory and execution records in Chthonios. The dispatcher acknowledges each valid POST immediately and matches subscriptions asynchronously using its local cache. Group matches by recipient within that POST. Preserve distinct effects under each mandate. Pending events can be lost on restart or under load.

An event addressed to a class with no eligible instance has no recipient under this proposal. A future policy could explicitly authorise creation and commissioning in response. The event alone grants neither power.

Keep the committed duty discoverable independently of notifications and recollections. Link the responsible instance’s recollection to the occurrence it recalls. Link class lessons to the contributing instances, exact evidence and contrary findings. Keep private and held-out material within its access scope. A Curator can reconcile permitted contributions. A Librarian can select context on demand. Neither role gets universal graph access by appointment.

Creating an instance allocates its own graph and a reference to class memory. It does not copy accumulated class experience. Test startup and recovery with [millions of observations](2026-12-15-agent-identity-and-lifecycle-design.md#millions-of-observations) while keeping the task context bounded.

## Current contracts

### Chthonios resources

| Reuse | What it supplies | What the new model must add |
|---|---|---|
| [`kit.chthonios.org/v1` · `PersonaProfile`, `Version`, `Release`](../../mcp.md#the-kit) | A stable kit item, immutable content and a default version. | Pin the exact `Version` and verify its `isVersionOf` reference names the intended profile. Keep class adoption separate from kit release. |
| [Named graphs and Statements](../../mcp.md#graph-sessions) | Graph references such as `prov.chthonios.org/v1` · `Entity`. A `context.chthonios.org/v1` · `Statement` names its graph in `spec.context`. | Associate each graph with its class or instance. Keep the Statement’s [parent annotation](../../../src/mcp/graph.js) pointing to the graph. Use explicit links between graphs for provenance. |
| [Memory vocabulary](../../../../chthonios-context/memory/index.md) | A `memory.chthonios.org/v1` · `Recollection` identifies one author, graph and source revision. A `memory:recalls` Statement links it to the original occurrence. | Keep each interpretation in its own Statement. Count source revisions independently of the number of recollections. |
| [Session tools](../../../src/mcp/tools/sessions.js) | IAM subject attribution via `vcard.chthonios.org/v1` · `Individual`, transcripts and workflow outcomes via `iac.chthonios.org/v1` · `Document` and `Event`. | Bind an authenticated principal to an appointment over time. Keep historical attribution after credential rotation. A card, transcript or reported `execution.agent` value alone cannot authenticate an agent. |
| [Kit and hook definitions](../../../src/kit/version.js) | Versions of skills and session handlers. | Define knowledge event interests and effective subscriptions separately from harness hooks. The current activity log supplies no delivery or retry contract. |

### Portable evidence

Preserve the [review format](../../review-goal.md#write-a-corpus) and [trial records](../../trial.md#private-records-and-verification). The live server must verify authority independently. The offline tools must keep working from explicit local inputs with no service or profile.

| Live fact | What Phase 2 can already represent | What stays outside the current format |
|---|---|---|
| Appointment | A declared participant of type `agent`, with a corpus-local ID and reviewer. | A verified association between that ID, the exact review header, server context and live instance. Credential history and class adoption remain separate. |
| Mandate | A `grant` or `withdraw` record. The [authority reader](../../../src/review/authority.js) recognises `manage-goals` and `commission`. | Authority to define classes or appoint, suspend and retire agents needs its own policy. A grant to commission work cannot express those powers. |
| Commission | One `commission` citing an issuer’s grant, a recipient, a goal revision, limits and permitted materials. | Live access, aggregate budget reservations, suspension and cancellation checks. |
| Execution | A `start` whose ID identifies the trial and an optional `finish` by that actor. A captured run retains requested and reported settings, measurements and file digests. | Live scheduling, interruptions and the connection to the exact class revision. Keep evidence of unresolved starts. |

**A constraint on dynamic appointments.** Review version 1 fixes participants and source revisions in the header. Existing receipts bind the historical bytes. For an initial demonstration, appoint the participants before sealing the review. If a new specialist joins later, preserve the original history. Do not insert a participant into that header or reuse a predecessor’s ID. Phase 3.5 needs a decision on how to link a separate review or introduce a versioned format that can record later appointments.

## Walk through the Ledger example

Suppose the Secretariat acts as the orders coordinator under one panel’s mandate. A temporary analyst has been appointed for Ledger. These two classes and two instances have **four memory graphs**. In a protected appointment record, the coordinator and analyst are associated with the corresponding IDs in the [synthetic review](../notes/2026-12-15-ledger-review.jsonl).

| Position | Record | Consequence |
|---|---|---|
| 1–2 | The board issues directive `D1` and grants `G1` to the coordinator. | The coordinator can commission work. Passing on the grant itself is forbidden. |
| 3 | The coordinator issues `C1` to the analyst. | The analyst may use mapping revision 7 for this task. Two attempts are permitted. |
| 4–5 | The analyst starts `T1` and reports `F1`. | Refer to the finding as the output `finding` of `T1`. The report establishes that an output was declared. Verifying its contents requires separate evidence. |
| 6 | The board withdraws `G1`. | The unused attempt no longer permits a start. The earlier result remains attributable to the analyst. |

With Node 20 and dependencies installed, run these commands from the repository root.

```sh
review=docs/superpowers/notes/2026-12-15-ledger-review.jsonl
node bin/cli.js review-goal "$review" D1 --through 5
node bin/cli.js review-goal "$review" D1
```

In `decisions`, look for `C1`. Its `atDecision` stays `within` while `atCutoff` changes from `within` to `outside`. In `trials`, `T1` remains `within` with result `success` in both reports. This example exercises the existing offline reader only.

The live continuation needs additional records. The coordinator retains a follow-up obligation and a reference to the finding. The analyst is archived. When the plan arrives, a matching subscription can notify the coordinator. Commissioning a checker now requires fresh authority. The coordinator cannot spend the unused attempt from `C1` or lend the checker the analyst’s identity.

## Implementation boundaries

| Owner | Proposed work |
|---|---|
| `chthonios-context` | Map the logical relationships to existing vocabulary first. Define any missing terms, kinds, reference constraints and schemas through the pack’s normal process. |
| Main Chthonios service | Persist resources and graphs, enforce access, provide principal identity and publish events. Verify how the service can enforce uniqueness and concurrent updates before choosing a write protocol. |
| `chthonios-context-agents` | Keep the kit, MCP tools, offline review and trial contracts. Obtain vocabulary and schemas from the service. Add client support only for confirmed contracts. |
| `chthonios-context-agents-server` | Coordinate appointments, recover incomplete operations, check live authority, derive subscriptions, run work and record evidence. Keep caches rebuildable from durable state. |

### Identity and graph allocation

The [prototype scenario](../../../../chthonios-context-agents-server/docs/identity-and-lifecycle.md) uses a controlled fixture with an authorised appointer, a standing coordinator and two temporary analysts sharing one analyst class. The checks below describe the wider continuity target.

| Exercise | Observable result |
|---|---|
| Establish both classes and appoint the three participants. | Two class graphs and three distinct instance graphs. Every appointment resolves to one class revision and one exact persona version. |
| Repeat the standing appointment from two workers, then restart both. | One durable identity and one instance graph. A conflicting appointment is reported without replacing the first. |
| Interrupt temporary appointment after graph allocation and retry. | No half-appointed recipient can act. Recovery reuses or accounts for the original allocation. A separate request can still appoint a second analyst. |
| Change the default persona release, then adopt a revised class explicitly. | Release alone leaves appointments unchanged. Adoption preserves identity, memory and prior attribution. |
| Suspend one analyst, rotate the other’s credentials and archive both. | Suspended and archived instances cannot start work. Earlier actions retain their attribution. Both class graphs and all five graph identities remain available for authorised review. |
| Replay the Ledger review without a service. | The original results remain reproducible after live appointments and permissions change. |

Before live integration, settle the [appointment and oversight decisions](2026-12-15-agent-identity-and-lifecycle-design.md#decisions-still-open), identify the durable server context and verify the service’s support for concurrent appointment, principal binding and graph isolation. The [Ledger walkthrough](../../../../chthonios-context-agents-server/docs/architecture.md) distinguishes the current demonstrations from the remaining integration work.
