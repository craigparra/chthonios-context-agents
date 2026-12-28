# A corpus

## How is a corpus?

Find its namespace with `discover` if the user didn't give it. Call `corpus_report` and lead with what needs the user: "Needs a person" in its `text`. Then give the figures with their counts, and what changed. For an unknown figure, give the reason. Offer the passages to check if `sample.left` isn't 0.

## Checking passages with the user

1. Call `corpus_sample`. No `items` means nothing to check.
2. Show **one** passage: the source's words, then what the Statements say of it, from its `text`. For a skipped one, give the `reason`. Ask "Is anything missing?" and nothing else.
3. On a plain "no", call `answer_sample` with its `member`, `unit` and `seen`. If something is missing, add `missing` in the user's own words. After a bare "yes", ask what. Put everything missing from the passage in one answer, because a second one replaces the first.
4. Store all its `resources` with `apply`. Pass on what its `text` adds, such as a failing Verdict that stays. Show the next.
5. If they aren't sure, store nothing, remember the passage and go on.
6. When the passages run out, call `corpus_sample` with `count` at 5 plus the number of unsure ones, and pass over those. When it gives only those, stop and say how many are unsure.

If they say a Statement is wrong, no tool here records it. Say so, never put it in `missing`, and quote its claim's ID and line for a repair with `chth-ctx-ingest`. Then ask again whether anything is missing.

Never answer for the user, suggest the answer or put several passages in one question. Stop when they stop. To correct an answer, show the text of `write_unit` and answer again with its `seen`.

## Why was something missed?

When the user asks why, or wants the next corpus to miss less, load `chth-ctx-ingest` and follow its `improve.md`. Say first that it can incur model charges, and that they decide what is adopted.
