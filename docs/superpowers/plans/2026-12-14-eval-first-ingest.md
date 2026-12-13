# Eval-first ingest and independent review implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Start the next context update with scored ingestion by default, a second persona checking the work and an explicit option for full ontologist review.

**Architecture** — The mode belongs in the packaged `chth-ctx-ingest` instructions. The existing service scores evidence. A fresh reviewer independently checks each batch against the source, with a handoff for harnesses without delegation. The hook dispatcher is independent of this change.

**Tech stack** — Markdown skill sources, Node 20, the existing kit and MCP tools.

**Spec** — [The programme and owner decisions](../specs/2026-12-13-agent-kit-design.md#the-programme). Coordinate with `chthonios-context/docs/superpowers/notes/2026-12-14-eval-first-ingest.md` for the next pack release.

## Global constraints

- No change to scoring, permissions, deployments, thresholds, shared heuristics or the eval namespace. Keep the pack installer's choice of eval deployment separate from the ingest default.
- Use only chthonios with explicit API versions. Never call the eval service directly. Respect access, source provenance, read-only requests, the user's chosen review mode and permitted delegation.
- Changes ship via the agents package and a separate human kit release. Do not change a running server, publish a persona or add a fifth seed.
- Use temporary projects and synthetic sources for checks. Keep the published 0.1.9 compatibility fix and the 0.1.5 installer changes intact.

## Review focus

1. A configured method can outlive the deployment. A denied read proves neither availability nor absence.
2. A human choosing full review should never need eval credentials.
3. A verbatim quote can still support the wrong proposition.
4. A second reading of the same source is not a second independent source or a human vote.
5. Applying candidate status again can erase the service's decision.

### Task 1 — Select and preserve the review mode

**Files** — `skills/ingest/SKILL.md`, `skills/ingest/eval.md`, `skills/skills/SKILL.md`, `skills/ingest-api/SKILL.md`, `AGENTS.md`, `README.md`. Add replay cases to `docs/superpowers/notes/2026-12-14-ingest-checks.md`.

**Interface** — The Phase 0 choice of `eval` or `ontologist` is recorded in the existing corpus plan. Keep an explicit choice on resume. API ingestion uses the same choice.

- [ ] **1. Reproduce the current failure.** Run the current skill with a fresh reader in a synthetic project. Provide a source, a working eval configuration, no mode preference and no writes. Record the reader's proposed actions. Repeat with explicit full review, eval absent, denied metadata reads and existing manual review. Expect the first case to offer human review as the default before the change.
- [ ] **2. Update Phase 0 and the full workflow.** Default to eval when configured. Check `eval/Method/default` with `eval.chthonios.org/v1` and the deployed `eval` Routes `evidence-topic`, `evidence-forward` and `statement-verbs` with `iac.chthonios.org/v1` where visible. Remove the stale `evidence-events` reference. Treat configuration as a hint, verify actual scoring from gates. Distinguish unavailable, unreadable and stalled scoring. Explain the issue and offer manual review or a pause before switching. Honour explicit manual mode without probing eval.
- [ ] **3. Reconcile both branches.** Update the opening rule, diagram, phases 4 and 7–10, benchmark and API handoff, examples and summaries. Keep manual acceptance exclusive to a human. In eval mode collect evidence for competing types before relations, let the service set gates, retain the targeted second pass and escalate unresolved conflicts. Never infer acceptance from a timeout. Avoid reapplying stale candidate statuses. Preserve the documented namespace rescore recovery for intended writes.
- [ ] **4. Replay the cases with clean readers.** Check observable tool choices and the resulting plan, including zero scoring calls in manual mode and no direct service calls. Run `node --test test/kit/packaged.test.js test/mcp/tools-kit.test.js` and record outcomes. Text matching alone cannot establish a behavioural change.
- [ ] **5. Commit only the task files** as `feat(ingest): default to evidence scoring and keep human review available`.

### Task 2 — Check evidence independently before relying on a result

**Files** — `skills/ingest/{SKILL.md,eval.md,reviewer.md}`, `test/kit/packaged.test.js`, `test/pack.test.js`, the replay notes from task 1.

**Interface** — A separate reviewer receives the graph and batch identifiers, original permitted excerpts with locations, draft claims, competing types and evidence links. It returns per-claim findings with source locations, counterevidence, missing alternatives and unresolved questions. Record who checked which batch and the corrections in `review.md`. A reviewer cannot approve a release or set a gate.

- [ ] **1. Add failing checks.** In the real packaged kit and tarball tests, verify `reviewer.md` is delivered as a readable companion of ingest, including in text mode. Keep the set of packaged skill names unchanged. Run `node --test test/kit/packaged.test.js test/pack.test.js` before adding the file. Expect the missing companion to fail.

```js
const ingest = packagedKit().get('ingest');
assert.ok(ingest.files.some(f => f.path === 'reviewer.md' && f.bytes.length > 0));
```

- [ ] **2. Add the reviewer instructions.** Use a second, read-only persona in a fresh context when supported and authorised. Give it the source before the proposed rationale. Check verbatim spans, entailment, identity, polarity, competing types, omissions, source duplication and access limits. Keep web access off for closed corpora. When independent review cannot run, hand the batch to another session or the ontologist and mark review pending. Do not describe a self-check as independent.
- [ ] **3. Integrate before type selection and relation completion.** The primary agent validates findings, revises claims, adds genuinely new evidence or refutations, then rereads gates. Reviewer agreement has no extra weight. Preserve human-only decisions and one targeted follow-up pass. In manual mode surface the findings to the ontologist. Keep graph events at workflow granularity.
- [ ] **4. Verify with two readers.** Use a synthetic closed source saying “Alex attended the committee meeting” and a draft claiming Alex chaired it. Require the reviewer to catch the unsupported role even if the quote matches. Repeat with a supported claim, duplicated evidence and no second reader. Check for no web calls, fabricated human evidence, direct status writes by the reviewer or false completion. Run `npm test` on Node 20, check the packed kit and a temporary MCP text-mode load, then `git diff --check`.
- [ ] **5. Commit only this task's changes** as `feat(ingest): add independent source and evidence review`.

## Handoff

Keep independent review separate from the future agent server. The release owner can preview the packaged ingest change with `kit publish --dry-run` on the intended profile and resolve any divergence before release. A pack upgrade alone does not replace a released skill.
