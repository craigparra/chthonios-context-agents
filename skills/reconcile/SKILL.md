---
name: chth-ctx-reconcile
description: Compare a changed corpus snapshot against a graph’s accepted ingestion baseline, detect requirements drift, and propose evidence-backed Statements and revision relationships. Use for repeat ingestion or an independent agent checking for change.
---

# Reconcile a corpus revision

Start with the service profile, full graph reference, and new source snapshot or retrievable revision. Read the baseline contract in the installed chth-ctx-ingest skill's `baseline.md`. Recover the accepted manifest from the service. If the caller specifies a baseline, verify it belongs to the graph and report if it has since been superseded. Use the caller's explicit historical comparison for reporting only unless they authorize a branch decision.

Capture the agent or harness name, model identifier and configured reasoning level from the active host or run configuration. Pass the known values as `execution` (`agent`, `model`, `reasoningLevel`) to transcript saves and workflow outcomes. Omit unavailable fields. Use the actual settings for each checkpoint or outcome and retain them on retries. Include the same execution metadata in the comparison record so an independent reviewer can identify the run that produced it.

## Compare the same scope

Verify each source digest. Identify each source by its logical identity across revisions. Record an explicit rename when known. Determine which sources the new snapshot covers and whether it is complete there. Derive the comparison ID with SHA-256 over a UTF-8 JSON array containing the full graph index key, baseline digest, coverage description, completeness flag and sorted pairs of logical source ID and new content digest. Preserve the input values and comparison ID across retries.

Compare changed passages against the baseline claims and their verbatim evidence. Align by the governed action, actor, conditions, modality and effective scope. Clause numbers and line offsets are locators. A moved clause retains its identity. Check definitions, exceptions and referenced sections even when the requirement sentence itself has unchanged bytes. Account for split and merged claims by retaining all substantiated predecessor references. Leave competing matches open for review.

| Finding | What to propose |
|---|---|
| Same meaning, new wording or location | Carry forward the accepted Statement and record the new evidence locator in the proposed manifest. |
| New obligation | Add a candidate Statement with new-revision evidence. |
| Explicit replacement | Add the successor Statement and a candidate relationship to the predecessor. Check applicability and effective dates. |
| Explicit deprecation | Record the deprecation, its stated scope and effective date. Link the affected prior Statement even when no successor is named. |
| Incompatible obligations | Keep both claims. Propose a contradiction only where their actors, conditions and effective periods overlap. |
| Prior passage missing | With complete comparable coverage, propose an observation that the prior claim disappeared from this source revision. Cite the old passage and the new snapshot inventory. A withdrawal of the obligation itself requires affirmative evidence. For partial coverage record an unresolved match. |

For example, moving “must respond within 30 days” from §4 to §7 changes the locator. An amendment replacing 30 with 15 days creates a successor. A separate 15-day policy still in force alongside the 30-day policy warrants examining applicability and whether both deadlines can be met before asserting a contradiction.

## Write and review

- Reuse chth-ctx-ingest for extraction, entity resolution, evidence, graph context and candidate status. Discover predicates and their direction, domain and range using `{{CLI}} terms search`, `terms get` or MCP. Use predicates that relate the actual endpoint types. If the service lacks a suitable relation for supersession, deprecation, contradiction or source removal, preserve the finding and proposed direction in the review record as a vocabulary gap.
- Give new claims, change observations and relationship Statements distinct deterministic names derived from the comparison ID, stable claim ID, record type and endpoint identities. Keep historical Statements, status decisions and source bytes intact. Persist a comparison record under a stable Document name derived from the comparison ID, including old and new locators, quotes, classifications, candidate references, unresolved matches and progress. Resume from that record on retry. Check existing candidate content and review decisions before applying missing items so a retry preserves subsequent human edits.
- Run the corpus checker on new source-backed claims using the matching revision text. For a relationship or absence finding, separately verify both endpoint references, the evidence on each side, and the scope inventory. Never fabricate a new-source quotation for an absence. Apply entities before the Statements that reference them, then verify the stored graph children.
- Present one row per material change with the prior claim, proposed change, evidence from each revision and decision needed. Record candidate findings independently of acceptance. After review, assemble the entire accepted manifest using the baseline contract. Deferred candidates stay in the comparison record. Keep the previous accepted baseline in place while decisions about the new baseline are outstanding.
- If input and coverage are identical to the accepted snapshot, return unchanged. If only locations or wording changed, report that result and preserve updated source bytes and locators for the next approved baseline. For a material comparison, use one graph-level revision workflow outcome with counts and outstanding questions. Use the comparison ID for both the session and workflow identifiers on an unattended run, and reuse the recorded outcome time on retry. A repeated completed comparison returns its existing result. An unchanged check produces no Event.

Once a revision is accepted and applied, run `index_corpus` on the corpus namespace so its `index.md` and the server's map match. Omit the prose to keep it, or revise it when the revision changes what the corpus covers.

Return the graph, baseline and comparison identifiers, a concise change summary, the comparison record when written, review state and any evidence gaps. An independent run can stop at pending review and hand those references to the ontologist.
