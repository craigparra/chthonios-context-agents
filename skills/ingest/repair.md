# Repair after a check

This page repairs what a check of a corpus found. The source decides, not the check.

In eval mode, a relation whose claim failed, was unsure or has changed stays `insufficient` until a check passes it. More
evidence never clears that. [eval.md](eval.md#held-back-by-the-checks) says how to read the reason.

## 1. Find the workspace

Use the folder the corpus was ingested in if this session ingested it. Otherwise run this, with a new or empty folder as
`<folder>`:

```sh
{{CLI}} corpus workspace <namespace> <folder>
```

Add `--base "$BASE"` to read the same Chthonios server as your other commands, and `--profile <name>` for a server that
needs auth. The paths below are relative to the folder you work in. If the command refuses, tell the user the corpus can't
be rebuilt, and stop.

The command names each Statement that it leaves out because no ledger lists its claim. Tell the user its name and its
status. An update of the source keeps such a Statement when a person set its status. Don't add it to the folder, unless the
row `unknown claim` below has you correct its claim file.

A `gaps` entry with `waits` is a passage that no model has answered for yet, and `waits` is what stood there before. Leave it
as it is, and give no claim an ID that the file lists in `taken`.

A claim file's `lost` names units whose claims may have lost an exception or a condition in an update: the earlier claims cited
the passage in `cited`, and the new ones don't. `corpus_report` lists them too. Read both passages. If the cited one limits a
claim, correct the claim and cite it in `context`. If it doesn't, remove the entry from `lost`. Leave the entry of a unit that
has no claims. `leftOut` names units whose claims were made without the listed `passages`, for want of room. Read those beside
the claims, correct what they limit, and then remove the entry.

If you have an ingest folder from an earlier session, it may be behind the Chthonios server. Compare the ledgers:

```sh
diff -r <folder>/ledger <ingest folder>/ledger
```

Work in the ingest folder only if they are the same.

For a rebuilt folder, say that the claim files are rebuilt. There is one for each document part,
`claims/<member>.<part>.yaml`, and `claims/<member>.yaml` holds the claims whose Statements name the source itself. A
claim's `text` there is its Statements as a judge reads them. The folder has no `plan.yaml`, `entities.yaml`,
`terms.yaml` or `review.md`.

A rebuilt claim has no `modality`. Before you repair a claim that denies or forbids something, set it again as Phase 3
of `chth-ctx-ingest` says: `negated` for a denial, which is stored as a negative assertion, and `normative` for "must
not". `check` finds a claim that asserts what it denies only when its `modality` is `negated`.

## 2. Read what to repair

Call `corpus_repairs`. Work only on `repair`, and on a Statement that the user names as wrong. An item's `pass` of `of` says which repair this is.

If `unchecked` isn't 0, read each reason in `corpus_summary`. Give it the last check's request as `check`, if you know
it, to see why an item failed:

| Reason | Do |
|---|---|
| `daily limit` | The agent server has used up its model calls for the last 24 hours. Repair what `repair` lists, request no check, report and stop. A check can be requested once calls are free or its operator raises the limit |
| `not judged`, or another failure | Ask whether to request a check first |
| `over 8 KB` | An item `over 8 KB` can't be judged. Tell the user, and request no check for it |
| `unknown claim` | No ledger lists it, and a rebuilt folder leaves its Statement out. If a gap names that Statement as kept, or a person set its status and its passage has changed or gone, an update of the source left it for that status: change nothing, and ask the user whether to delete it. If an update stopped part way, the user gives the same file again. Otherwise correct its claim file, then check and upload (step 6) |

Before the first change, tell the user two things and get their go-ahead once, for the whole repair:

- It requests a check after each pass, up to three. Each one judges only what changed, and can incur a model charge.
- Fewer Statements are accepted until the next check: a changed claim holds back every claim of its unit.

Keep their words for the requests. Without a go-ahead, change nothing.

## 3. Go back to the source for each item

Read the unit and its context. A `correction` or an omission from the check is a suggestion. If the source agrees,
correct the claim in its claim file and its Statements, and keep the claim's ID. For an omission, add a claim, or widen
the one that should have held it. Follow Phases 3 to 6 of `chth-ctx-ingest`. A new Statement in a rebuilt claim file
takes the same `context.chthonios.org/source` as the file's other Statements, because one file can't name two.

A `wrong-skip` is a skipped unit in which a person found something missing. Add the claims for what their `reason` names,
and take the unit out of `skipped`. A `missed` unit needs those claims too. Only the person can correct their answer, with
`answer_sample`.

A fault with `judgedBy: person` is what a person found missing, in their words. If it also has `corrected`, they have since
said that nothing is missing. Don't repair it: ask the user whether to clear it, and do so as step 4 says.

When a claim is right but the judge lacked the passage that settles it, such as the one that names a person, cite that
unit in the claim's `context`. That alone is a change, and the next check judges the claim again.

Every item of `repair` leaves the pass changed, overruled or recorded as a gap. An item that you can neither correct nor
have overruled gets a `gaps` entry for its unit in the claim file, with a reason in plain words and no quotation. Leave its
Statements, and tell the user.

## 4. When the source disagrees with the check

Show the user the passage, the claim and the check's reason, and ask. Only on their explicit word that the check is
wrong, call `overrule_verdict` with their reason and store its resource with `apply`. Tell them the case belongs in the
judges' damage sets, unless the fault was a person's own that they have since corrected: no judge was wrong there.

Never write, change or delete a Verdict yourself.

## 5. Record what is out of passes

For each entry of `gaps` with `recorded: false`, add a `gaps` entry for its unit to the claim file, with the entry's
`reason`. For an entry that names a claim, the unit is the claim's `unit`. Keep quotations out of the reason, and leave
the claim's Statements.

## 6. Check, apply and upload

Run the Phase 7 check with `--ledger`, `--made-by` and `--complete`, and fix every error.

Apply only the resources and Statements that changed, with the MCP tool `apply`, never with a shell command: it restores
the annotations that a rebuilt file lacks. Never apply a `-status` Statement that the repair didn't change: a stale one
overwrites the status on the Chthonios server.

When a correction replaces a Statement under another name, remove the old one and its `-status` Statement from
`statements.yaml` before the check, and from the Chthonios server with `delete`.

A corrected or added Statement is reviewed in the corpus's own mode, as in Phase 8 of `chth-ctx-ingest`, and the repair
never marks its own correction `accepted`. A rebuilt folder has no `plan.yaml`, so ask the user which mode the corpus
uses. In full ontologist review, set a corrected one to `context:draft`, start an added one as `context:candidate`, and
show both to the ontologist.

In eval mode, once the corrected Statements are applied, call `set_status` with `context:candidate` on each corrected
Statement, one a call: `{"namespace": "<ns>", "statement": "<name>", "status": "context:candidate"}`. `rescore` changes
only a candidate or an eval gate, so an acceptance of the old wording would stand. From each result's `before`, tell the
user which corrected Statements a person had accepted.

Then upload the new ledger beside its source, with `upload_document`. In eval mode, do this before you go on to
the evidence. An added claim whose evidence goes first is accepted without a check.

In eval mode, evidence stays linked to a Statement's name, so support for the old wording would still count. For each
corrected or replaced Statement, call `query_statements` with `object` set to
`context.chthonios.org/v1/<ns>/Statement/<name>`. Its `eval:supports` and `eval:refutes` rows are the evidence links.
Read the Evidence of each, and delete each one that was about the old wording, a person's answer included. Delete the
link, never the Evidence. Keep a link that still bears on the new wording. For a replaced Statement,
link that Evidence to the new name, and delete every link to the old one. Remove deleted links from your files too.

Last, in eval mode, give each corrected or added Statement its evidence as [eval.md](eval.md) says, and run `rescore`. The
gate sets each status, and the `CorpusAssessment` is made from the new ledger. A changed relation stays `insufficient` until the next
check passes it. Tell the user which corrected Statements have no evidence: they aren't scored, and stay candidates.

## 7. Ask for another check

If the pass changed no Statement and no claim's `context`, recorded no gap and stored no overrule, stop and report what
is left. Never request a check after a pass that changed nothing, unless the last check left unjudged items that are
neither `over 8 KB` nor claims that an update kept.

Call `open_work` first. If its `open` has a `check-corpus` for this corpus, wait for that one and don't request another.
When it finishes, call `corpus_work`, and request a check only if it lists `items`. If it lists none, start again
from step 2.

Call `request_task` for `check-corpus` with the corpus's `Corpus` as the ref, once. The ref's `apiVersion` is
`eval.chthonios.org/v1`, and `corpus_work` gives the `Corpus`'s name as `corpus`. Only what changed is judged again.
Give the user's go-ahead from step 2, in their words, as `note`. Read the result with `open_work`. If the check is still
running, say so and stop there. A check can finish and judge nothing: its first line says what was not judged, and why.
If it left nothing to repair, and nothing unjudged but items `over 8 KB` and claims that an update kept, go to step 8.
Otherwise start again from step 2.

If `open_work` doesn't list `check-corpus` in its `tasks`, say so and stop. In eval mode, a person then has to accept what
changed, as [eval.md](eval.md#request-a-check) says.

## 8. Stop

The repair is finished only when `corpus_repairs` gives no `repair` and `unchecked` is 0, not counting items `over 8 KB`
and claims that an update kept. What changed is unchecked until a check judges it, so an empty `repair` alone proves
nothing. If you stop sooner, say that the repair isn't finished, what is unchecked and why. Report what was corrected or
overruled, and each gap with its reason. A gap that `corpus_summary` calls "not answered yet" is the user's to finish:
they give the same file again. In eval mode, read the gates again and report what is still held back. A claim whose unit
is a gap stays `insufficient`.
