# Improve how corpora are made

Somebody checks a passage of the supplier handbook and says "the 30-day limit is missing". Repairing the handbook mends
one corpus. This page is about the next one: finding out why the limit was lost, changing one thing, and showing whether
that helped.

An agent does the work with the skill `chth-ctx-ingest`, whose page `improve.md` holds its rules. You name the causes,
agree the cost and decide what to adopt. Start with:

> Load `chth-ctx-ingest` and follow `improve.md` for the misses in `suppliers`.

- [The steps](#the-steps)
- [What each measurement needs](#what-each-measurement-needs)
- [What the loop may not change](#what-the-loop-may-not-change)
- [What a few cases can't show](#what-a-few-cases-cant-show)

## The steps

1. **Name the causes.** The agent proposes a cause for each miss, with its reason, and you confirm it. The Chthonios
   server's page `/iac/documents/eval/index.md`, under "Spot checks", says what each cause means. `explain_miss` adds it
   to the `SpotCheck`.
2. **Export the cases** to a private folder. A miss that you later corrected isn't a case.

   ```sh
   chth-ctx corpus cases suppliers --out ~/cases/suppliers --developing supplier-handbook
   ```

   `--developing` names a document that the change is written from. Every other document is held out.
   The command exports one namespace, and a corpus with one source can have no held-out document.
3. **Change one thing:** a rule, a prompt or a model.
4. **Measure both versions** on the same cases, as [below](#what-each-measurement-needs). This makes model calls.
5. **Compare.** The agent shows each kind of damage, or each pair of attempts, with held-out documents apart.
6. **Decide.** Adopt the change only if it helps on held-out documents and no kind gets worse. An agent publishes a draft
   at most. [You release it](kit.md#improve-a-skill), and the earlier version stays, so you can go back.

> **Keep the folder private.** The cases and the results hold text from your sources and your own words. Don't commit them.
> Give an agent that is being measured only its file from `inputs/`, never `expected/`.

## What each measurement needs

| Cause | Measured by |
|---|---|
| `lost-in-extraction`, `lost-in-modelling` | A benchmark of the ingest on the cases |
| `lost-context` | The same, in part: a case gives the heading and context lines, which an ingest must find for itself |
| `missed-by-checker` | The judge on its cases |
| `not-loaded`, `not-split` | Not the cases, whose inputs are passages already cut from the stored document. Ingest the document again into a new namespace, and compare the two yourself |

**The judge.** The script is `measure/corpus-damage.ts` in the repository `chthonios-context-agents-server`. You need:

- A profiles file, named by `CHTHONIOS_AGENT_PROFILES`, and the profile's key. "Configure a profile" in that repository's
  `docs/live-agents.md` says how.
- A Chthonios server where the judges are released. To try a changed rule, use one kept for measuring and release the
  draft there.
- For the two existing damage sets, `context-bench-supplier-handbook-r4` and `context-bench-library-lending-r1` on that
  server. No document says how to copy them to another one, and a new ingest won't do, because the sets name Statements
  of those two graphs. Without them, you can't tell whether another kind of damage got worse. The handbook isn't held
  out, because the checks were written against it.

**The ingest.** [Export misses as test cases](cli.md#export-misses-as-test-cases) says how to complete
`benchmark-cases.json`. You need:

- A `reason` and a commission for each case, a source for each in the review, and a [scorecard](scorecard.md).
- At least one document in each partition. `benchmark define` refuses a design with none held out.
- A checker: you, or an agent that did none of the attempts and isn't the assessor. The checker compares each result with
  `expected/<id>.json`, and records whether it holds what was missing and how many claims say more than the passage.

## What the loop may not change

- What the figures mean, such as completeness.
- The splitter, which cuts a source into units. A `not-split` miss therefore goes to a person.
- Which documents are held out.
- How the sample is sized and drawn.

A change to one of these could make the figures better without making a corpus better. Only a person changes them, and
outside this loop.

## What a few cases can't show

- **That a change works.** With five cases, one more caught can be chance. A model's answers vary between runs.
- **Anything about other documents,** if none was held out. The comparison then shows only that the change fits the
  documents it was written from.
- **How much is still missed.** The cases are only what somebody noticed in a sample.
