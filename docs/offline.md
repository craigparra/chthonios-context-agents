# Measure agent work offline

Suppose an analyst lists every application that reads an order number, and an architect uses the list to plan a change.
Was the list right? Did the plan include everyone on it? Those are two questions, and these tools keep them apart.

Six commands record what an agent was asked, what it used, how its work was judged and what happened when somebody relied
on it. They read only local files. They never start an agent, run supplied content, load a profile or contact a service.

- [Choose a workflow](#choose-a-workflow)
- [How the workflows fit together](#how-the-workflows-fit-together)
- [Words used](#words-used)
- [Keep the work private](#keep-the-work-private)
- [Rules for every file](#rules-for-every-file)
- [Results and exit codes](#results-and-exit-codes)
- [What these records cannot show](#what-these-records-cannot-show)

## Choose a workflow

| Your question | Use |
|---|---|
| Who could decide this, what did they decide and what is still disputed? | [Review a goal](review-goal.md) |
| What did the agent receive, what did it use and how do two attempts differ? | [Run a trial](trial.md) |
| Does the answer meet our requirements, and what if we change them? | [Use a scorecard](scorecard.md) |
| Is one configuration better than another across repeated attempts? | [Run a benchmark](benchmark.md) |
| Can our scorecards and judges be trusted? | [Evaluate the evaluators](evaluation.md) |
| Should we adopt the new method, and when should we go back? | [Select a method](selection.md) |

Start with [Review a goal](review-goal.md#try-a-two-entry-review). It takes one file and two commands.

## How the workflows fit together

Each workflow builds on the ones above it. They all share one file, the review history.

1. A **review** records goals, authority, work and challenges, in order.
2. A **trial** adds one attempt to the review, with its inputs and outputs.
3. A **scorecard** turns the goal into tests and adds a finding about a trial.
4. A **benchmark** schedules many trials of two or more configurations, and judges them all with one scorecard.
5. An **evaluation** tests the scorecards and judges on answers known to be right or wrong, and checks the predictions
   they made.
6. A **selection** applies a policy, agreed in advance, to decide whether to adopt a new method.

Most commands write a new copy of the review with their entry added. Always pass the latest accepted copy to the next
command.

## Words used

| Word | Means |
|---|---|
| Panel | The organisation that sets goals and grants authority |
| Entry | One line of the review: a decision, a piece of work, an observation or a challenge |
| Commission | Permission for one participant to do one task, with limits |
| Performer | The agent that does the work |
| Observation | Something a participant measured or saw |
| Finding | An interpretation of observations. Anyone can challenge it |
| Checker | An independent participant who compares an answer with the facts |
| Assessor | The agent that applies a scorecard |
| Judge | An agent that answers one question about an answer, true or false |
| Cutoff | The last entry a report takes into account |
| Case family | Cases that share an origin, such as variants of one contract. They count as one |
| Held out | Reserved, so nobody tunes against it |

## Keep the work private

> **Give each participant only the prepared `work/` folder, in a fresh isolated session.** Keep the review, receipts,
> schedules, scorecards, expected answers and earlier results away from them.

A folder alone does not confine an agent that can read the rest of the disk. Use a separate workspace. Before you hand it
over, look through the text and file names for hints about the answer, and for secrets.

One coordinator should hold the records and run the commands in order. The tools cannot merge two histories or decide
which one is right.

## Rules for every file

The commands are strict, so that a record can be checked byte for byte later.

- **JSON:** use UTF-8. Text must not be blank, and unknown fields are errors. A review has one JSON object per line.
- **Times:** use UTC in ISO 8601, ending in `Z`.
- **Hashes:** use the full SHA-256 of the file's bytes, in lowercase hex.
- **History:** never change an earlier line, including its spaces. Add new lines at the end.
- **Input files:** use regular files in real folders, not links. Keep them still while a command runs.
- **Output folders:** give a new path in an existing folder, outside every folder you pass as input.
- **Moving:** you can move a whole set of records. Their identity does not depend on the path.

Each sealed record has a `digest`, the SHA-256 of its contents. It covers compact JSON with keys sorted by their UTF-8
bytes, without the digest field, ending in one newline. Keep a trusted copy of the digests somewhere else. They show that
a record changed. They do not show who wrote it.

## Results and exit codes

Each command writes one line of JSON to stdout. Allow room for it, because a large benchmark report can reach several
megabytes.

| Code | Means |
|---|---|
| 0 | The command worked, even if the work it reports failed, is disputed or is unresolved |
| 1 | A file is missing, invalid or cannot be written |
| 2 | The arguments are wrong |

Errors go to stderr and no partial report is written. `--help` or `-h` prints the usage.

## What these records cannot show

- They do not prove who a participant is, or that a session was isolated.
- They do not check spending or limits written in prose. Those are marked for a person to judge.
- They do not turn a good score into permission. Commissioning work, giving access, deploying, changing an evaluator and
  releasing a [kit](kit.md) item each need their own authority.
- They do not prove cause. Read counts with the circumstances they came from.
- They do not score Statement evidence. The Chthonios service does that, through the
  [MCP tools](mcp.md#tools) `similar_evidence` and `rescore`.
