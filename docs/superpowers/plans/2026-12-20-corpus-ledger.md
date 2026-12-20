# Corpus ledger implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `check` fail when an ingest leaves any part of a source unaccounted for.

**Architecture:** Code splits each source into units with stable IDs. Claim files name the unit they quote and the context they depend on. `check --ledger` compares the two, reports what is missing, and writes a ledger to upload beside the source.

**Tech stack:** Node 20, no new dependencies.

**Spec:** `chthonios-context/docs/superpowers/specs/2026-12-20-corpus-fidelity-design.md`, stage 1.

## Global constraints

- The same bytes always give the same units, on any Node version. Don't use `Intl.Segmenter`, whose rules change with ICU.
- Code never decides that a claim is complete. The best state it can give is `claimed`.
- `check` without `--ledger` keeps its present errors and exit codes. It gains one warning.
- The ledger holds positions and states, never source text.
- Graph-by-graph work stays possible: a segment is checked once its claim file exists.

## Review focus

1. Text the splitter doesn't recognise. It must stop with an error, never drop the text.
2. An unmatched bracket or quotation mark. It must not hide the splits after it.
3. A source edited after extraction. Old unit IDs must fail, not point at different text.
4. Windows line endings, and characters outside the basic plane. Ranges count Unicode code points.
5. Two sources with the same file name. Stop, because their ledgers and IDs would collide.

## Interfaces

Unit: `{id, kind, range: [start, end], lines: [first, last], parent, text}`. `id` is `u<n>-<4 hex of the text's SHA-256>`.
Kinds: `heading`, `header`, `lead-in`, `sentence`, `clause`, `item`, `row`, `code`, `unreadable`.

Claim file:

```yaml
segment: s02
source: report.md              # needed only with several sources
units: [u10-3fa9, u24-81bc]    # first and last unit of this segment
claims:
  - id: s02-c01
    unit: u12-77de             # where the evidence is
    context: [u11-0c4e]        # lead-ins and other passages it depends on
skipped:
  - {units: [u20-aa10], reason: worked example, out of scope}
gaps:
  - {units: [u21-bb20], reason: two reasonable readings}
```

States: `structure`, `claimed`, `skipped`, `gap`, `unexamined`. `captured` waits for the forward check in stage 3.

### Task 1: Split a source into units

**Files:** create `src/ledger/units.js`, `src/commands/units.js`, `test/ledger/units.test.js`; modify `bin/cli.js`, `test/cli.test.js`.

**Produces:** `splitUnits(text: string) → Unit[]`, `SPLITTER = 'units/1'`, `plain(text) → string` (a unit's text without quote markers, whitespace collapsed).

- [ ] Write failing tests: the supplier sentence gives a lead-in and three clauses with that parent; the same text as a Markdown list gives the same shape with items; nested lists; tables; abbreviations and initials; semicolons inside brackets, quotations, code and URLs; unmatched bracket; images are `unreadable`; CRLF and emoji ranges; every letter of a mixed document falls in a unit; IDs change with the text.
- [ ] Implement `splitUnits`. Scan blocks, then sentences, then semicolons. Throw if a letter or digit is in no unit and no recognised marker.
- [ ] Add `chth-ctx units FILE...`, which prints `id  kind  lines  <parent>  text` for each unit.
- [ ] Run `node --test test/ledger/*.test.js test/cli.test.js`. Commit.

### Task 2: Account for every unit

**Files:** create `src/ledger/ledger.js`, `test/ledger/ledger.test.js`; modify `src/tools/check.js`, `test/tools/check.test.js`.

**Produces:** `account({sources: [{name, bytes}], claimFiles: [{file, doc}], complete}) → {ledgers, errors, warnings, summary}`.

- [ ] Write failing tests. Errors: a unit in a segment with no claim or reason; a unit that is only cited as context, unless it is a lead-in or has a skip reason; evidence outside its unit; a claim that doesn't cite every lead-in above its unit; an unknown ID; overlapping segments; a skip or gap with no reason; an unreadable unit that is claimed. Warnings: units in no segment yet (an error with `complete`); a run of three or more words in a unit that no claim quotes. A deferred claim, or only rejected claims, makes a `gap`. A claim with no Statement leaves its unit `unexamined`.
- [ ] Implement `account`.
- [ ] Add `--ledger DIR` and `--complete` to `check`. Write `DIR/<source>.<first 8 of SHA-256>.ledger.json` even when there are errors.
- [ ] Run `node --test test/ledger/*.test.js test/tools/*.test.js`. Commit.

### Task 3: Teach the skill

**Files:** `skills/ingest/SKILL.md`, `skills/ingest/reviewer.md`, `docs/cli.md`, `docs/develop.md`, `AGENTS.md`.

- [ ] Replace "every sentence is accounted for" with the unit, splitting and carry-down rules, using the supplier example. Allow a claim to cite context. List units in Phase 2, pass `--ledger ledger` in Phase 7, upload the ledger in Phase 9, run `--complete` in Phase 10.
- [ ] Give the reviewer the units of the batch, so that omissions are reported by unit ID.
- [ ] Run the packaged-skill and pack tests. Commit.

### Task 4: Awkward-text corpus

**Files:** in `chthonios-context-bench`, `corpora/awkward-prose/source/handbook.md`, `corpora/awkward-prose/expected.yaml`, and a row in `README.md`.

- [ ] Write a short synthetic handbook with semicolon lists, nested exceptions, "respectively", a table, a nested list, an image and an ambiguous passage.
- [ ] Record the expected units and claims. Compare the units with `chth-ctx units`. Commit.

### Finish

- [ ] Remove each unit's claims in turn from a complete example, and drop its exception. `check` must fail every time.
- [ ] Run the whole suite.
