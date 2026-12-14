# Phase 2.2 — Reconstructing and varying agent trials

**14 December 2026 · Proposed design for review.** The owner chose verified preparation and result capture. An agent performs the work in its normal harness.

This is the execution record part of [Measurement](../../chthonios-vision.md#how-we-get-there). It builds on [goals and delegated authority](2026-12-14-goals-and-delegation-design.md) and the [portable review format](../../review-goal.md).

## What should another agent be able to do?

Take a trial that helped an architect decide which consumers an order change might break. Recover what the agent was asked to do, which inputs it received, what it actually used and what it returned. Prepare a fresh attempt with the same conditions. Change one input deliberately. Later, explain any other differences before drawing conclusions about the outcome.

In the existing example the false-positive count fell from one to zero. Both the graph and the analyst changed. That history is useful evidence, but it cannot isolate the effect of the graph. The first experiment will hold the analyst and task constant and change the graph. Repeating the same conditions can still produce different answers.

The secretariat coordinates the trial. The performer receives a task and selected material. An independent observer can examine the result and record evidence. The panel's guidance remains traceable through the exact goal revision. No participant has to assign a score.

## Approaches

| Approach | What it gives us | Cost |
|---|---|---|
| Describe past runs only | An audit trail for existing work | Every subsequent agent must reconstruct its own inputs and keep hidden evidence out of sight. |
| **Prepare verified inputs and record the result** | Portable trials across ordinary agent sessions, with explicit changes and reproducible file contents | The harness must report what happened inside the session. |
| Launch the agent from the CLI as well | Direct control of process start and completion for a supported harness | Introduces credential handling, runtime adapters and execution policy before we need them. |

The owner chose the middle approach. Everything below about commands, storage and comparison is a proposed implementation choice.

## One trial, from the coordinator's perspective

The coordinator works outside the performer's workspace. The commands run offline with the installed agents CLI. Names and locations are examples.

```sh
chth-ctx trial prepare review.jsonl a.json --files material --out prep-a

# The coordinator gives only prep-a/work to the performer.
# The performer returns files and reports the actual conditions.

chth-ctx trial record review.jsonl prep-a result-a.json --files returned-a --out run-a
# The observer adds evidence to run-a/review.jsonl after its finish.
chth-ctx review-goal run-a/review.jsonl I1

chth-ctx trial prepare run-a/review.jsonl b.json --from run-a --files material --out prep-b
chth-ctx trial record run-a/review.jsonl prep-b result-b.json --files returned-b --out run-b
# The observer adds the second observation to run-b/review.jsonl.
chth-ctx trial compare run-a run-b
```

The preparation contains a private receipt, retained input bytes and a fresh `work/` directory. Recording creates a separate, portable run directory. Each run contains an `execution.json` record, the successor `review.jsonl` and the bytes for its own prepared inputs and declared outputs. A coordinator can move the run to another laptop. No parent directory, previous run directory, cache, Git checkout, service, profile or particular staging repository is required to read it.

One coordinator sequences the history for this first version. It supplies the latest accepted review on each call and uses the new review for the next trial. Preparing two directories from the same snapshot never reserves two attempts. Starting two independent histories from a common prefix creates separate histories. The CLI cannot arbitrate concurrent writers or establish which history is authoritative.

## Preparation

### Request and authority

A request names the corpus, a new trial ID, an existing commission, the intended performer, a proposed UTC start, a reason, the ordered input bindings and the intended execution settings. It can also identify an earlier run to repeat or vary using `--from`. Derive the goal, directive, applicable guidance, task, requested output and limits from the review. A request cannot replace those terms.

Validate the complete history. Test a prospective start at the next position using the Phase 2.1 rules, including the recipient, exact input references, remaining attempts, grant chain, current goals and time windows. Only a result of `within` allows release of a workspace. Reject an unknown input list, a reused ID, an unavailable or mismatched input, or an expired or exhausted commission. An explicitly empty input list is valid when no files are needed. Preserve the limits that require human judgement.

The receipt binds the request to the exact history prefix, including its header, and records the proposed check. Use full SHA-256 digests over specified bytes. Preparation is a proposal. It neither consumes a trial nor grants permission on any service. Check the actual start separately when recording.

For a history prefix, retain the last position, original byte length and hash over that many bytes. Check that the prefix ends at a record boundary when reading a longer history. Preserve the original bytes when appending, adding a newline if needed. A reformat of earlier records breaks this binding. Moving an intact file does not.

### Files and the boundary around the performer

Every staged input has one Phase 2.1 reference, a logical relative file name and an expected SHA-256 digest. A reference identifies a declared source revision or an exact earlier trial and output. Use one opaque file per reference in this phase. A group of files can be supplied as one opaque artefact. Never unpack an archive or run a script.

The coordinator supplies explicit bindings for historical references that lack hashes. Mark them as coordinator assertions. A verified match only establishes that the supplied bytes match that declared digest. For outputs the recorder produces, use its computed digest.

Keep an index of reference and digest pairs in the private receipt and execution record. With `--from`, inherit the entire baseline index, including references unused this time. Add this preparation's verified inputs, then add the outputs when recording. Keep the first binding's origin. Reject conflicting bindings during preparation or comparison. Changed content requires a new reference. For example, if A uses X and B uses Y, a variant of B still knows the digest of X. To use X again, supply its matching bytes if B no longer carries them.

The index covers the supplied chain. A standalone review from Phase 2.1 contains no file digests. Starting a separate chain from that review cannot detect bindings held only by another coordinator. Comparing the records checks both indexes for conflicts. No central registry is required.

Read only explicitly listed regular files beneath the supplied root. Verify raw bytes before making the workspace available. Retain a private copy so the performer cannot change the preparation record by editing a working file. The receipt records both reference identity and byte identity. Two distinct graph revisions can have identical bytes.

Give the performer only a small generated task file and the verified files under `inputs/`. The task file contains the commission's task and requested deliverable, plus the operational instructions and constraints explicitly selected for the performer. Retain its exact bytes and digest privately. Keep any attempt ID or variant label out of the task so equivalent repeats have the same instructions. The coordinator must check the approved text for unintended hints. Exclude the review, receipt, diagnostic notes, source descriptions, baseline identity, expected answers, judge instructions, previous results and observations. A prior output may enter as an explicitly permitted input. In the order case a graph is permitted, the previous analyst's answer is not.

The coordinator transfers only `work/` into a suitably isolated session. A directory layout alone cannot prevent an agent with broader filesystem access from reading adjacent files. The CLI never launches the session or inspects the agent's home directory.

### Settings and what can be verified

Preserve a distinction between requested settings, reported settings and facts the recorder can verify. Reuse the meanings of [session execution metadata](../../mcp.md#graph-sessions). Do not call MCP or change the existing session tools.

| Condition | What to capture |
|---|---|
| Responsibility and instructions | Corpus, trial, commission, actor, exact goal and directive revisions, task bytes and operational instructions. Keep the actor separate from any persona. |
| Harness and model | Agent or harness and version, provider and model identifier, exact model revision when known, reasoning level, applicable sampling settings and seed when exposed. |
| Kit and tools | Exact skill, handler and persona versions used, other tool names and versions, plus digests for supplied files. A published skill and its rendered instructions can differ. |
| Environment | Explicitly supplied, relevant runtime, platform and other versioned dependencies. Never capture the entire process environment or credentials. |
| Evaluation | Identify a subsequent observation method or assessor by revision when available. Keep that information in the coordinator's history, separate from what the performer saw. |

A runtime setting can be reported, unknown or explicitly inapplicable. An empty list means known absence. An unavailable model revision or unobserved tool use stays unknown. A model alias alone cannot establish that two sessions used the same model build. Do not substitute the latest release, discover a model, fetch a missing file or manufacture a setting. Preparation may proceed with disclosed gaps in runtime knowledge when the files and authority check pass. Report those gaps in the receipt and comparison.

## Recording actual work

The coordinator supplies the preparation, current history, result declaration and a directory of returned files. The declaration gives the actual start and finish times and reasons, performer, finish ID, actual input references or `null`, reported execution settings, success or failure and a list of named output files. It may include raw measurements such as elapsed time, input and output token counts and monetary cost with currency. Missing measurements stay unknown. Zero is a measurement.

### What the agent saw

Ask the harness to report the digest of the task it delivered and the digest of each input when read, if available. A performer can also report these facts. Identify who reported each value. No transcript, private reasoning or environment dump is required. Reading the working directory after the trial cannot establish which bytes were used.

| Report at capture | What the record can establish |
|---|---|
| Reported digest matches the private copy | The reported content agrees with the preparation. The recorder verified the retained bytes, and relies on the reporter for actual use. |
| A reference is reported without a digest | Preserve the claimed input link. Mark actual content unknown, even when both trials omit the digest. |
| The reported task digest differs | Preserve both digests and flag the changed instructions. Require explicit instructions on the next preparation if the actual bytes are unavailable. |
| A file was edited or replaced before use | Preserve the discrepancy. Use a distinct, already declared reference for the changed input if available. Otherwise record unknown inputs and keep the report of the mismatch with the execution. |
| The agent used a declared input outside the preparation | Check it against the commission as usual. Preserve the deviation and any reported digest. Require a fresh byte binding to supply it on a repeat. |

Never attach a known mismatch to the original producer. If a reported digest contradicts the indexed digest for the claimed reference, preserve the claim and digest as a discrepancy without changing the index. Project `inputs: null` into the Phase 2.1 start when the actual input list cannot be identified completely. Preserve any individually known uses in the execution record. An existing start must agree with this projection.

### How history advances

1. Verify the receipt, retained inputs and original review prefix. Accept a history that extends that prefix. Reject rewritten history. Check the actual start against the effective mandate at its position. Report deviations from the preparation, including unknown or unauthorised use. Never infer use merely from the files offered.
2. Emit ordinary Phase 2.1 `start` and `finish` entries with the actual data. When the start has already been entered in the extended history, require an exact match and reuse it. This allows a withdrawal between start and finish. Otherwise append the start and finish in order at the end. Never insert into earlier history or backdate an entry. Use the next available integer position for each appended entry.
3. A structurally valid failed or out-of-scope attempt belongs in the record, with the authority finding visible. Reporting a completed attempt does not authorise another. Preserve failures with no outputs, partial work and unknown inputs. Reject invalid references, conflicting starts, duplicate finishes or different finish actors under the existing rules. An attempt whose outcome is still unknown can remain an open start in the review.
4. Read only the listed outputs, hash the exact bytes and retain them under their trial and distinct output names. An absent declared file is a capture error. A failed trial with no file has an empty output list. The capture operation can succeed even if the trial failed.
5. Preserve the original history and produce a successor accepted by `review-goal` without changing the `chthonios-review/1` schema. Bind the execution record to the corpus, exact start and finish and the review prefix ending at the finish. Include the requested and reported conditions, input and output bindings, measurements, gaps and any baseline reference.

An independent observer can add normal `observation`, `finding` and challenge entries to the successor history. The bound prefix ends at the finish, so later assessment never changes the execution. Use the existing observation format for quality evidence and exact artefact links. Keep resource measurements with the execution and include their units and source. Record a later assessor's own work as a separate trial when its execution matters. No aggregate score or automatic promotion is produced here.

## Repeats, variants and comparison

With `--from`, verify the earlier run and require its bound history to be a prefix of the current review. Reuse the reported execution conditions and actually used input bindings, where known, as the starting proposal. A fresh request always supplies its own trial ID, commission, performer, start and reason. Regenerate the task from the applicable terms. Explicit replacements may change the input list, operational instructions or settings. Never inherit an allowance, output, score or success claim.

Automatically reuse a retained input only when its reported use digest matches the verified copy. Inherit operational instructions only when the reported task digest matches. A coordinator may explicitly reselect the prepared material despite a gap in reporting. Label that choice as repeating the intended conditions and keep the earlier gap visible. An unknown actual input list requires a complete explicit selection for the new attempt. Require fresh bindings for unrecorded bytes. A deliberate change to the graph should leave the analyst's filenames and task text unchanged.

Label a requested repeat or variant and retain the coordinator's stated purpose. Compare the **actual** conditions independently of that intent. An accidental change to the model, instructions or analyst must be as visible as a deliberate change to the graph. Show changes from the request to actual use separately.

```text
Comparison       A1 → B1
Held constant    analyst, impact goal, task, settings with known versions
Changed          input graph TA/graph → TB/graph
Unknown          model build
Observed         one false positive → zero false positives
Conclusion       no causal or promotion decision
```

This is a reading example. Return machine-readable JSON. Compare two verified records from the same corpus where one supplied history is a prefix of the other. Show identifiers, roles, prepared instructions, goal and guidance, selected and used file revisions and hashes, model, persona, kit, tools and environment. Distinguish equal, changed and unknown on each dimension. A reference change remains visible even if bytes match. Compare reported content only when both reported digests are known. Different attempt IDs, times, results and resource usage are separate facts, outside the list of experimental conditions.

List the two outcomes and measurements separately. Include observations explicitly about either trial from the longer supplied history, through its last valid entry, identified by their original IDs. Preserve the trial's own goal. Follow the Phase 2.1 rules for downstream evidence through consumed outputs. Never count a child outcome as evidence that the parent goal was met. Later assessment is optional. Reject divergent histories and inconsistent bindings. Identical conditions cannot guarantee identical model outputs.

## Worked experiment

Use a new synthetic continuation of the [orders example](../../../test/review/fixtures/orders.jsonl) through position 26. Leave the original fixture unchanged. At that point the impact goal `I1` is current, the first four commissions have exhausted their allowances, and the question about unknown dependencies is open.

- The secretariat issues a fresh commission to one analyst under `G1` for `I1`. Permit `TA/graph` and `TB/graph`, with two attempts and a deadline inside the grant. Keep the task and the declared conditions the same.
- Supply two small graph files with explicit coordinator bindings to the earlier outputs. Prepare A1 with graph A alone. The performer reports the task and graph digests and its answer. The observer records a false positive. Prepare B1 from A1, deliberately selecting only graph B. Record the second result and an independent observation of zero false positives.
- Under another valid commission with equivalent terms, repeat B1 with the same conditions. Allow a different answer. A failed attempt still consumes a place. A missing model revision remains visible even if everything else is identical.
- Demonstrate that the original history through position 28 cannot start those trials under the old mandate. The new directive left `I1` awaiting reconsideration. The prior decisions and outcomes remain reviewable.

Use synthetic declarations and files for automated tests. Keep expected answers outside the performer's files. No real experiment, spending or service change is implied by this example.

## Acceptance and limits

| Given | Required behaviour |
|---|---|
| The same material is moved, renamed at its root or copied to another laptop | Stable identities and comparisons, with no absolute paths, host clock, Git or profile data injected into records. |
| One byte changes in an input, saved output or bound history | Verification fails with the affected reference identified. A later appended observation is permitted. |
| The agent edits a working input and reports the altered digest | Preserve the mismatch and original bytes. Give the original producer no credit for the altered file. |
| A variant reintroduces an earlier input after a trial that skipped it | The inherited index catches substituted bytes even if the original run directory is gone. |
| A stale proposal, unauthorised input or failed trial is reported | The original proposed check and actual history remain distinguishable. Invalid attempts confer no authority. |
| An offered graph is unused, or actual use is unknown | Downstream attribution follows only the actual recorded links. |
| Only the evaluator or the scorecard changes | The execution and its raw measurements remain available for reassessment. |
| A user supplies a link, escaping path, duplicate destination, missing file or existing output directory | No traversal, overwrite or partially usable result. Leave all supplied material intact. |
| A caller repeats the case with the installed package outside a checkout | All three commands work offline. Existing review commands and historical reports remain compatible. |

Use Node 20 on macOS and Linux in this repository. Write complete results only to fresh destinations. Validate path components, reject symlinks and non-regular files, and keep input and destination trees disjoint. Emit concise diagnostics and a nonzero exit on invalid invocations or capture errors. A valid comparison or recorded failure is successful CLI work.

The builder may choose the internal modules, exact JSON field names, validation library, digest encoding details, fixture organisation and test helpers. Document the versioned file shapes, equality rules, error behaviour and an end-to-end example. Preserve original byte identities and stable ordering. Hashes detect changes relative to a trusted record. Authenticating the recorder, proving the report truthful and confining the agent belong to the execution environment.

Phase 2.3 covers scorecards. Benchmarks, statistical selection, live graph integration, agent scheduling, automatic execution and promotion remain separate. All review corpora can live anywhere. No part of this design depends on `chthonios-context-bench`.
