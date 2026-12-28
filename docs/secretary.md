# The secretary

Ask the secretary for a piece of work, close your session, and collect the result later. The secretary is a skill and a
persona that your own agent speaks with. The work itself is done by an agent on the service's side.

- [Before you start](#before-you-start)
- [Ask for work](#ask-for-work)
- [Ask how a corpus is](#ask-how-a-corpus-is)
- [Add a task](#add-a-task)
- [Be greeted when a session starts](#be-greeted-when-a-session-starts)
- [How a request travels](#how-a-request-travels)
- [If something goes wrong](#if-something-goes-wrong)

## Before you start

You need a Chthonios service with the context pack and the kit vocabulary, a namespace named `context-requests` that you
can write Events to, and `chthonios-context-agents-server` receiving Events from that service. You never connect to that
server yourself.

## Ask for work

Type `secretary` to see what is open. Then ask in your own words.

> Secretary, please check which field Ledger reads.

The secretary matches your request to a named task, finds the Statement it concerns and records the request under your
login. It asks one short question if either is unclear. Asking about a task, or giving one as an example, starts nothing.

Each request can incur a model charge. Your wording is kept as a note that others on the server can read. The agent that
does the work doesn't see it.

A result is a finding with its evidence. It isn't added to a graph.

## Ask how a corpus is

Ask "how is the handbook?" and the secretary reports what needs you first, then the figures. Say "let me check some" and it
shows one passage at a time, with what the Statements say of it, and asks whether anything is missing. Your answer is
stored in your words. Stop when you like.

To find out why something was missed, and make the next corpus better, see [Improve how corpora are made](improve.md).

## Add a task

The secretary offers the tasks that `AgentRoute`s describe. An `AgentRoute` (`agent.chthonios.org/v1`), in
`context-requests` on the Chthonios server, tells the agent server what to do with a request. A route with a
`dcterms.description` is offered to people. Its `agent.task` is the task's name, and `agent.takes` lists what a request
may give it: `text`, `refs` or both, with `?` after an optional one. `agent.refKinds` limits the kinds a ref may be. A task
with a tool takes only as many refs as its `agent.args` read, which `open_work` gives as `maxRefs`. A
task offered by two routes is offered by neither, and `open_work` names both in `problems`.

`text` is what you want, in your words, up to 8,000 characters. The agent reads it. `refs` are up to 10 links to
resources on the Chthonios server, each `{apiVersion, kind, namespace, name}`. To ask about an earlier result, link
`result-<request>`, an `Event` in `iac.chthonios.org/v1`. `request_task` checks each ref before it writes: a ref that
doesn't exist, or to a result that failed, is refused. `note` stays a record, which the agent doesn't see.

A route that calls a model names a released [kit](kit.md) skill named `task-<name>`, with exactly one persona, which is
the agent that does the work. It may also require other skills, its craft skills, which the agent gets with it. A step that only runs a tool is never a skill.

1. Write `SKILL.md`, then publish and release it.

   ```sh
   chth-ctx kit publish ./ledger-field --name task-ledger-field --requires PersonaProfile/analyst \
     --change "Add the Ledger field check" --profile shared
   ```

2. Apply its route on the Chthonios server. It is on offer at once, with nothing to restart.

A Chthonios server without the `AgentRoute` kind offers no tasks, and `open_work` says so.

## Work that splits into parts

One request may split into many. Each part is a request of its own, labelled `part-of: <request>`, and never shows as a
row. `open_work` shows the request as `running`, with its `progress`, until its follow-up `<request>-final` has a result.
Then the request takes that result's state and `answer`.

A check of a corpus works this way. Install the corpus [praxis](praxis.md), then ask for `check-corpus` with a ref to the
corpus's `Corpus` resource (`eval.chthonios.org/v1`). Its answer counts the claims and units that passed and failed, and
lists each fault.

Where eval scores the corpus, new claims need this check. From eval method 3.0.0, a relation whose claim is in a ledger stays
`insufficient` until a check passes the claim. Types don't wait. The Assessment's `evidenceGate` shows that the checks hold a
Statement back, and its `rdfs:comment` gives the reason.

## Be greeted when a session starts

The [example handler](../examples/secretary-hook/arrival.cjs) asks your agent to check for results at the start of a
session. In a project that has the hooks installed, the secretary opens with one line. Under a home install, it speaks
only when there is news. The package doesn't include it. Read [Session hooks](hooks.md) first, then publish and release
it as a `HookHandler` for `SessionStart`.

## How a request travels

| Step | Event in `context-requests` | Reason |
|---|---|---|
| You ask | `request-<id>` | `TaskRequested` |
| The agent finishes | `result-request-<id>` | `TaskCompleted` or `TaskFailed` |

Chthonios publishes the first Event to the agents server. The server reads it back from Chthonios before acting on it,
loads the released task and persona, reads what the request's `text` and `refs` give, and calls the model.

## If something goes wrong

**The secretary can't tell which work is yours.** The service doesn't know who is asking. Make a
[personal access token](https://github.com/craigparra/chthonios/blob/main/docs/iam/personal-access-tokens.md) with the scopes
`iac:read` and `iac:write`, and put it in the [profile](configure.md#profiles) as a Bearer `Authorization` header. Until then it lists everyone's requests.

**A request stays open.** Delivery isn't guaranteed, and the agents server forgets waiting work when it restarts. Ask
again.

**A request failed.** `failure` names the step.

| Failure | Means |
|---|---|
| `request format` | The Event doesn't name a task |
| `task input` | The request doesn't carry what the route takes, or its text or refs are out of bounds, or it is too big for the model profile |
| `refs` | A ref doesn't exist, or links a result that failed |
| `namespace` | The agents server isn't allowed to read that namespace |
| `task release` | The task or its persona isn't released, or isn't a single document |
| `prepare` | The route's tool refused the input, such as a Statement without evidence |
| `record` | The route's record tool refused the answer |
| `daily limit` | The agents server has used its model calls for the last 24 hours |
| `model or citation` | The model failed, or its answer cited nothing it was given. It was tried twice |
