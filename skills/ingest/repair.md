# Repair after a check

A check of a corpus judges whether each claim says what its passage says, and whether each unit leaves nothing out.
This page repairs what it found. The source decides, not the check.

## 1. Find the workspace

Use the folder the corpus was ingested in if this session has it. Otherwise run this in an empty folder:

```sh
{{CLI}} corpus workspace <namespace> <folder>
```

Add `--base "$BASE"` to read the same Chthonios server as your other commands. Say that the claim files are rebuilt.
There is one for each document part, `claims/<member>.<part>.yaml`. A claim's `text` there is its Statements as a judge
reads them, not the words an ingest wrote, and its `note` says it was rebuilt. `statements.yaml` holds the corpus's
Statements and each one's `-status` Statement. The folder has no `plan.yaml`, `entities.yaml`, `terms.yaml` or
`review.md`.

## 2. Read what to repair

Call `corpus_repairs`. If `unchecked` isn't 0, tell the user and ask whether to request a check first. Work only on
`repair`. An item's `pass` of `of` says which repair this is.

## 3. Go back to the source for each item

Read the unit and its context. A `correction` or an omission from the check is a suggestion. If the source agrees,
correct the claim in its claim file and its Statements, and keep the claim's ID. For an omission, add a claim, or widen
the one that should have held it. Follow Phases 3 to 6 of `chth-ctx-ingest`. A new Statement in a rebuilt claim file
takes its `context.chthonios.org/source` from that file's document part, because one file can't name two.

## 4. When the source disagrees with the check

Show the user the passage, the claim and the check's reason, and ask. Only on their explicit word that the check is
wrong, call `overrule_verdict` with their reason and store its resource with `apply`. Tell them the case belongs in the
judges' damage sets.

Never write, change or delete a Verdict yourself.

## 5. Record what is out of passes

For each entry of `gaps` with `recorded: false`, add a `gaps` entry for its unit to the claim file, with the entry's
`reason`. For an entry that names a claim, the unit is the claim's `unit`. Keep quotations out of the reason. Leave the
claim's Statements as they are.

## 6. Check, apply and upload

Run the Phase 7 check with `--ledger` and `--complete`, and fix every error.

Apply only the resources and Statements that changed, with the MCP tool `apply`, and never with a shell command. A
rebuilt file has the server's own annotations removed, and `apply` restores what a Statement needs. Never apply a
`-status` Statement that the repair didn't change: a stale one overwrites the status on the Chthonios server.

A Statement that a correction replaces under another name stays on the Chthonios server, and the next check judges it.
Remove it and its `-status` Statement from `statements.yaml` before the check, and delete them with `delete`.

A corrected or added Statement is reviewed in the corpus's own mode, as in Phase 8 of `chth-ctx-ingest`, and the repair
never marks its own correction `accepted`. In eval mode, give it its evidence as [eval.md](eval.md) says, run `rescore`
and let the gate set its status; in full ontologist review, set a corrected one to `context:draft`, start an added one as
`context:candidate`, and show both to the ontologist. A rebuilt folder has no `plan.yaml`, so ask the user which mode
the corpus uses.

Then upload the new ledger beside its source, with `upload_document`.

## 7. Ask for another check

Call `request_task` for `check-corpus` with the corpus's `Corpus` as the ref, once. The ref's `apiVersion` is
`eval.chthonios.org/v1`, and `corpus_work` gives the `Corpus`'s name as `corpus`. Only what changed is judged again.
Read the result with `open_work`. If the check is still running, say so and stop there. When it lists faults, start
again from step 2.

## 8. Stop

Stop when `corpus_repairs` gives no `repair` after the check. What changed counts as unchecked until then, so an empty
`repair` before it proves nothing. Report what was corrected, what a person overruled, and each gap with its reason.
