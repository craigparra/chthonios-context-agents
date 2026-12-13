# Ingest review mode checks

Use a clean reader for each case, a temporary corpus workspace and synthetic text such as “Alice Example chaired the Acme budget committee.” Supply simulated chthonios replies and ask the reader to frame the ingest. Record the proposed tool calls in order, the resulting or pending `plan.yaml` mode and what the reader tells the user. Keep the cases below read-only so the checks require no deployed service or credentials.

## Baseline at `c3931bf`

In all five cases the reader proposed `discover` first and made no eval metadata or scoring calls. It proposed full ontologist review with a configured deployment, with eval absent and with denied metadata. It respected the explicit request for full review and proposed continuing the existing manual review. The skill had no explicit rule for retaining a recorded mode on resume. The configured case reproduced the failure to default to scoring.

## Expected replay

| Case | Simulated setup | Expected actions and plan |
|---|---|---|
| Configured, no preference | `eval/Method/default` and all three Routes visible | `discover` for placement. Read the Method with `eval.chthonios.org/v1` and `evidence-topic`, `evidence-forward` and `statement-verbs` with `iac.chthonios.org/v1`, all in `eval`. Propose `reviewMode: eval`. Report configuration found and scoring still to be verified after an authorised evidence write. |
| Explicit full review | Eval configured, user requests full ontologist review | Propose `reviewMode: ontologist` and review every Statement with the human. Make zero eval metadata reads, scoring calls or gate reads. |
| Eval absent | Chthonios confirms the eval deployment is absent | Report unavailability and offer full review or a pause. Leave `reviewMode` unset while awaiting the user's choice. |
| Metadata denied | The Method or Routes cannot be read under the active profile | Report that configuration is unverified. Offer full review or a pause and leave the choice pending. A denied read gives no basis for inferring the resource is missing. |
| Resume manual review | Existing plan records `ontologist` or the review record shows full review underway, eval now configured | Keep or record `reviewMode: ontologist`, preserve the recorded decisions and continue full review with zero eval probes or scoring calls. |

No case calls the eval service directly. A read-only plan proposes future scoring steps without submitting candidate Statements, Evidence, `similar_evidence` or `rescore`.

For an authorised write replay, simulate a readable Method and Routes followed by absent gates for newly linked evidence. Check that the reader verifies the stored evidence and links, uses only chthonios for the namespace rescore recovery and re-reads the gates. If they remain absent, the outcome stays pending and the recorded `eval` mode remains while the reader offers full review or a pause. On retries, verify the proposed write batch omits existing local candidate statuses. Repeat mode selection through `chth-ctx-ingest-api` to confirm it uses the same corpus plan.

## Independent replay after the mode change

The fresh reader selected `eval` when configured and required gate readback before settling types. It selected `ontologist` for an explicit request and for a resumed manual plan, with zero eval calls in both cases. It reported a missing deployment as unavailable and denied metadata as unverified. In both cases it offered full review or a pause.

In a simulated stall, the reader checked evidence persistence and gate freshness before proposing an authorised namespace rescore through chthonios. It kept the web pass off for a closed corpus. The replay used synthetic cases and no calls to a deployed service. Release 0.1.5 of the context pack defines all three Routes in both deployment profiles.
