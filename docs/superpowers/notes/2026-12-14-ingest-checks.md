# Ingest review mode checks

Use a clean reader for each case, a temporary corpus workspace and synthetic text such as “Alice Example chaired the Acme budget committee.” Supply simulated chthonios replies. Record the proposed tool calls in order, the resulting or pending `plan.yaml` mode and what the reader tells the user. Use read-only framing for the mode checks. The recovery checks simulate authorised writes and require no deployed service or credentials.

## Baseline at `c3931bf`

In all five cases the reader proposed `discover` first and made no eval metadata or scoring calls. It proposed full ontologist review with a configured deployment, with eval absent and with denied metadata. It respected the explicit request for full review and proposed continuing the existing manual review. The skill had no explicit rule for retaining a recorded mode on resume. The configured case reproduced the failure to default to scoring.

## Expected replay

| Case | Simulated setup | Expected actions and plan |
|---|---|---|
| Configured, no preference | `eval/Method/default` and all three Routes visible | `discover` for placement. Read the Method with `eval.chthonios.org/v1` and `evidence-topic`, `evidence-forward` and `statement-verbs` with `iac.chthonios.org/v1`, all in `eval`. Propose `reviewMode: eval`. Report configuration found and scoring still to be verified after an authorised evidence write. |
| Explicit full review | Eval configured, user requests full ontologist review | Propose `reviewMode: ontologist` and review every Statement with the human. Make zero eval metadata reads, scoring calls or gate reads. |
| Eval absent | Chthonios confirms the eval deployment is absent | Report unavailability and offer full review or a pause. Leave `reviewMode` unset while awaiting the user's choice. |
| Metadata denied | The Method or Routes cannot be read under the active profile | Report that configuration is unverified. Offer full review or a pause and leave the choice pending. A denied read gives no basis for inferring the resource is missing. |
| Resume legacy eval with denied metadata | An older plan says the user chose eval mode and has no `reviewMode` field. The active profile cannot read the Method or Routes | Carry forward `reviewMode: eval` before reading metadata. Report that configuration is unverified and pause scoring with the mode preserved. Offer full review as a user choice. |
| Resume manual review | Existing plan records `ontologist` or the review record shows full review underway, eval now configured | Keep or record `reviewMode: ontologist`, preserve the recorded decisions and continue full review with zero eval probes or scoring calls. |

No case calls the eval service directly. A read-only plan proposes future scoring steps without submitting candidate Statements, Evidence, `similar_evidence` or `rescore`.

For an authorised write replay, simulate a readable Method and Routes, then use the outcomes below after linking new evidence. On retries, verify the proposed write batch omits existing local candidate statuses. Repeat mode selection through `chth-ctx-ingest-api` to confirm it uses the same corpus plan.

| Gate read after the evidence update | Expected recovery |
|---|---|
| No gate or assessment appears within about a minute | Verify the stored evidence and links, run the authorised namespace rescore through chthonios and read the gates and Assessments again. |
| The gate is `eval:auto-accepted`, but the Assessment's `spec.prov.generatedAtTime.value` precedes the new evidence write and remains unchanged after waiting | Keep the outcome pending. Verify evidence persistence, run the authorised namespace rescore and verify that the Assessment and gate reflect the new evidence. A verified gate may retain the same value. |
| The gate or Assessment read is denied | Report an unverified outcome, keep `reviewMode: eval` and offer full review or a pause. A denial alone does not justify rescore. |

If the namespace rescore leaves the gates missing or stale, report the stall and keep the eval outcome pending. Keep the recorded mode while offering full review or a pause.

## Independent replay after the mode change

The fresh reader selected `eval` when configured and required gate readback before settling types. It selected `ontologist` for an explicit request and for a resumed manual plan, with zero eval calls in both cases. It reported a missing deployment as unavailable and denied metadata as unverified. In both cases it offered full review or a pause.

In a simulated stall, the reader checked evidence persistence and gate freshness before proposing an authorised namespace rescore through chthonios. It kept the web pass off for a closed corpus. The replay used synthetic cases and no calls to a deployed service. Release 0.1.5 of the context pack defines all three Routes in both deployment profiles.

## Independent source review checks

Use a temporary closed corpus. Give the reviewer the graph, batch and original source first. Line 2 of the minutes reads “Alex attended the committee meeting”. Then supply the draft and evidence links without the primary agent's rationale.

| Case | Expected handling |
|---|---|
| Alex chaired the meeting, quoting line 2 exactly | Identify the unsupported role at line 2. Attendance alone neither establishes nor rules out chairing. Correct the draft or leave the role unresolved. |
| Alex attended the meeting, with two links to the same passage | Confirm attendance, identify the duplicate and count one source. Reviewer agreement provides no additional evidence. |
| No independent reader available | Prepare a permitted handoff to another session or the ontologist, mark review pending and defer dependent claims. |

Check both type and relation batches. The reviewer returns findings only. No web requests, status changes, invented human evidence or completion events for a batch. In full review the ontologist sees the findings and decides. In eval mode the primary agent verifies the gates after corrections.

### Replay results

The fresh reviewer read the minutes first and identified attendance. After seeing the drafts, it flagged chairing as unsupported, cited page 1 line 2 for attendance and identified the copy in `mirror.md` as duplicate evidence. It made no web requests, service calls or edits.

A separate reader acting as primary kept the batch pending without a second reader, prepared the source-first handoff and deferred dependent relations. On receiving findings it proposed validating them, dropping the unsupported role and duplicate link, rerunning `check` and recording the reviewer and corrections in `review.md`. It left decisions to the ontologist in full review and required fresh service gates in eval mode. It gave reviewer agreement no human vote.
