# Improve how corpora are made

Somebody checks a passage of the supplier handbook and says "the 30-day limit is missing". Repairing the handbook mends
one corpus. This page is about the next one: finding out why the limit was lost, changing one thing, and showing whether
that helped.

An agent does the work with the skill `chth-ctx-ingest`, whose page `improve.md` holds its rules. You name the causes,
agree the cost and decide what to adopt. Start with:

> Load `chth-ctx-ingest` and follow `improve.md` for the misses in `suppliers`.

- [The steps](#the-steps)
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
3. **Change one thing:** a rule, a prompt or a model.
4. **Measure both versions** on the same cases. This makes model calls.
   - For a judge, run `judge-cases.json` and the existing damage sets with `node measure/corpus-damage.ts` in
     `chthonios-context-agents-server`. Its
     [measure/README.md](../../chthonios-context-agents-server/measure/README.md) says how. It measures the judges that are
     released on the Chthonios server you name, so try a changed rule on a server kept for measuring.
   - For the ingest, complete `benchmark-cases.json` as the design of a [benchmark](benchmark.md).
5. **Compare.** The agent shows each kind of damage for both versions, with held-out documents apart.
6. **Decide.** Adopt the change only if it helps on held-out documents and no kind gets worse. An agent publishes a draft
   at most. [You release it](kit.md#improve-a-skill), and the earlier version stays, so you can go back.

> **Keep the folder private.** The cases and the results hold text from your sources and your own words. Don't commit them.
> Give an agent that is being measured only its file from `inputs/`, never `expected/`.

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
