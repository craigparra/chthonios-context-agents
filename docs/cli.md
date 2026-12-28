# Commands

`chth-ctx` installs the integration, works with the service and measures agent work offline. `chthonios-context-agents`
is the same command.

- [Run it](#run-it)
- [Set up](#set-up)
- [Work with the service](#work-with-the-service)
- [Measure offline](#measure-offline)
- [Exit codes](#exit-codes)

## Run it

Without installing anything, put `npx` and the package name in place of `chth-ctx`.

```sh
npx @chthonios/context-agents@next --version
npx @chthonios/context-agents@next --help
```

To get `chth-ctx` on your `PATH`, install the package globally.

```sh
npm install --global @chthonios/context-agents@next
```

With no command, it runs `install`.

## Set up

| Command | Does |
|---|---|
| `install` | [Installs](install.md#install) the skill, the MCP server and the session hooks |
| `update` | [Moves an install](install.md#update) to the version you are running |
| `uninstall` | [Removes](install.md#uninstall) what `install` wrote |
| `status` | [Shows](install.md#check-an-install) what is installed in each scope, and whether it was changed |

`--help` after any of these lists its options.

## Work with the service

`terms`, `check`, `corpus`, `praxis`, `flow` and `kit` take `--profile NAME` and `--base URL`. [Configure the service](configure.md) explains both.

| Command | Does |
|---|---|
| `mcp` | Runs the [MCP server](mcp.md) on stdio. Your agent starts this, not you |
| `kit` | Lists, pulls, publishes, releases and retires [kit items](kit.md#manage-the-kit-from-the-command-line) |
| `terms` | Searches the service's vocabulary |
| `units` | Splits a source into the units an ingest must account for. It contacts no service |
| `corpus` | Writes a corpus's claims out as a judge sees them, lists what a check has to judge and what may be repaired, summarises the verdicts, reports on the corpus, draws the passages a person checks, rebuilds an ingest workspace, exports misses as test cases, and starts the update of a source. Only `report --keep` and `update` write to the Chthonios server |
| `praxis` | Installs, lists, checks and removes a [praxis](praxis.md): an area of agent work with its routes and rules. It never releases a kit item |
| `flow` | [Emits a stored flow](flow.md) as a package of software, into a folder, or [delivers it](flow.md#deliver-a-flow) to its own branch of a git repository, or [judges a written body](flow.md#judge-a-body). It evaluates nothing itself |
| `query-check` | Checks that a web query reveals nothing from a guarded corpus. It contacts no service |
| `check` | Checks Statement files before you apply them |
| `extract` | Makes an inventory of an OpenAPI or WSDL file |

### `terms`

Find a term by words, read one in full, or list what a kind accepts.

```sh
chth-ctx terms search head of --type property
chth-ctx terms get org:headOf
chth-ctx terms props foaf.chthonios.org/v1 Person
```

| Option | Does |
|---|---|
| `--type` | Limits a search to `class`, `property` or `individual` |
| `--limit N` | Shows up to N matches. The default is 12 |
| `--with FILE` | Also reads terms from your own YAML file. Repeat for more |
| `--refresh` | Rebuilds the term cache first |

`props` takes an optional third argument, the vocabulary prefix to show.

### `units`

List the sentences, list items, table rows and semicolon-separated parts of a source. Claims refer to these by ID.

```sh
chth-ctx units source/report.md
```

It prints the ID, kind, lines, parent and text of each unit, separated by tabs. The same file always gives the same
units, and an ID changes when its text does. The source must be Markdown or plain text in UTF-8.

### `corpus`

Read one corpus on the Chthonios server, as a check of the corpus does, or give one of its sources a new version.

```sh
chth-ctx corpus write-claim context-bench-supplier-handbook-r4 supplier-handbook s02-c01
chth-ctx corpus write-unit context-bench-supplier-handbook-r4 supplier-handbook u9-33de
chth-ctx corpus work context-bench-supplier-handbook-r4 [--again]
chth-ctx corpus summary context-bench-supplier-handbook-r4 [--check REQUEST]
chth-ctx corpus report context-bench-supplier-handbook-r4 [--keep]
chth-ctx corpus sample context-bench-supplier-handbook-r4 [--count N]
chth-ctx corpus repairs context-bench-supplier-handbook-r4
chth-ctx corpus cases context-bench-supplier-handbook-r4 --out DIR [--developing MEMBER]...
chth-ctx corpus workspace context-bench-supplier-handbook-r4 handbook-repair
chth-ctx corpus update context-bench-supplier-handbook-r4 supplier-handbook handbook.md [--restart]
```

`write-claim` and `write-unit` print the text that a judge sees. Code writes it, from the Statements and the ledger, so
the same corpus always gives the same text. A claim or unit that can't be judged prints its reason and exits 1.

`work` lists each claim with Statements and each claimed unit that has no current `Verdict`, and in `requests` the
`check-claim` or `check-unit` request that would judge each one. A `Verdict` is current while its source, its Statements
and the passages its judge saw are unchanged. With `--again`, it lists them all, except those with a person's current
`Verdict`. A new version of the toolkit can write a claim in other words, as it now does for views, and its `Verdict` stays
current: to have such claims judged by the new words, request a check with `again`. `summary` counts the current `Verdict`s of the whole corpus, lists each fault with its correction and each
unsure item, and counts what a person passed. It also lists each unit that the ledger records as a gap, with its reason.
The counts leave those out, and the first line says how many weren't judged and why. With `--check`, it also gives the reason each of that check's failed items wasn't judged.

`report` says how far the corpus can be trusted. It gives:

- `figures`: completeness, fidelity, the share of units skipped, the share accounted for, and how many Statements are
  assessed, accepted and held back. They are eval's, from its `CorpusAssessment`, each with its counts. A figure that eval
  doesn't give, or gives for another version of the corpus, is `unknown` with the reason.
- `notes`: where eval's counts and what is stored now disagree. Eval may not have rescored yet. Eval and the toolkit also
  count a few items differently, such as a text over 32 KB, and a rescore leaves that difference.
- `faults`, `unsure`, `unchecked` and `gaps`, as `summary` lists them. `unchecked` also has each unit that the ledger says
  is unexamined. An item `over 32 KB` is too long for a check, so a person has to accept its claims.
- `leftOut`, when there are any: each passage whose brief had no room for others that may limit what it says, with their IDs.
  It stays until the passage is asked about again, or a repair takes it out of `leftOut` in the claim file.
- `stayed`, when there are any: each passage that kept its earlier claims because an update couldn't use the new answer, with
  the reason. A check judges those claims again, and only a fault then needs a person. A passage leaves the list when they pass.
- `heldBack`: the name of each Statement that the checks hold back, with the reason. One that a person has decided stays in
  the list. `text` says so and doesn't count it among what needs a person.
- `escalated`: each Statement that eval asks a person about, until a person has decided it. Only `context:accepted` and
  `context:published` decide a Statement, as eval has it.
- `sample`: how many passages of the [sample](#the-sample-a-person-checks) a person has answered, how many are left and how
  many of the answers are misses. `open` has each miss that no check carries, as `repairs` lists it. `notShown` has each
  passage that is too long to show.
- `misses`: how many misses a person confirmed in this namespace, how many have each [cause](#name-the-cause-of-a-miss),
  and how many have none, in `unnamed`. A repaired miss still counts. One that a later answer
  on the same passage replaced doesn't.
- `changes`: each figure that differs from the last kept report, and each fault and gap that is new or closed. A closed
  one isn't always resolved: `now` says when its claim or unit is `unchecked`, `unsure`, a `gap`, `skipped` or `removed`.
  `removed` means that no check judges it any more, or it is gone.
- `text`: the report for the corpus's owner, shortened. What needs a person comes first, then the figures, what changed and
  the lists. Each passage has its first words. A fault says what to put right. What is held back is counted for each passage
  and reason, without names: `heldBack` has the names, and `faults`, `unsure` and `stayed` have each whole reason.

With `--keep`, it uploads the report as the document `<corpus>.report.json` in the corpus's namespace, in place of the last
one, and the next report is compared with it. Without `--keep`, it writes nothing.

`repairs` lists what the checks found that may still be repaired, and what is a gap. A fault and an
unsure item each get 3 repairs. A repair is counted for each new `Verdict` that the completed checks list for it since it last passed
one. A check that judges nothing anew counts none. A check that couldn't judge the item neither counts nor starts the
count again. A check requested with `again` judges unchanged items anew, and uses up a pass. An item that is out of
passes is a gap. A gap that the ledger records takes an item out of `repair`, whatever its passes. A skipped unit in which
a person found something missing is in `repair` as a `wrong-skip`, and one that the ledger says is captured as `missed`.
Each stays until its state in the ledger changes or the person corrects the answer. No check judges it, so its `pass`
stays 1. `work`, `summary`, `report`, `sample` and `repairs` print JSON.

`workspace` writes a folder: the corpus's ingest workspace, rebuilt from what the Chthonios server stores. It prints
each file it writes:

| File | Holds |
|---|---|
| `source/<file>` | Each source |
| `ledger/<file>.<digest>.ledger.json` | Each source's ledger |
| `claims/<member>.<part>.yaml` | The claims of one document part. Claims whose Statements name the source itself are in `claims/<member>.yaml`. A claim's `text` is its Statements as a judge reads them |
| `resources.yaml` | The `Corpus`, its sources, the document parts and what else the Statements name in the corpus's namespace |
| `statements.yaml` | The corpus's Statements and each one's `-status` Statement |

A Statement whose claim no ledger lists is left out with its status, and the command names it. An update keeps such a
Statement for the status that a person gave it.

The folder must be new or empty: a folder that holds files is refused. A corpus whose document parts interleave is
refused too, because its claims can't be split into one file for each part.

The MCP tools `write_claim`, `write_unit`, `corpus_work`, `corpus_summary`, `corpus_report`, `corpus_sample` and
`corpus_repairs` do the same as the commands of those names. `workspace` has no tool. `keep_report` does what
`report --keep` does, but first waits, for up to 5 minutes, until eval has assessed the corpus with all of its `Verdict`s.
If eval doesn't, or the two still count the checked claims or the units with nothing left out differently after a minute, `notes` says so.

#### Give a source a new version

`update` takes the corpus, the source member's name and the new file. It uploads the file beside the current one, under
the current name with the first 8 digits of its digest: `essay.md` becomes `essay.1a2b3c4d.md`. Then it requests the task
`update-corpus`, and prints the request's name. Models then turn the changed passages into claims, which can incur a
charge. When the bytes are the ones the member already has, or an update to them is under way, it says so and requests
nothing. `--restart` requests it even when one is under way, for an update that has stopped.

Give the same file again to finish what is left:

- If an update failed after the member took the new version, it requests the rest.
- If a passage got no answer, such as when a model's daily limit was reached or its reply couldn't be read, it asks for
  that passage again, and for no other. The report lists such a gap as "not answered yet: give the file again".

What stood where a passage got no answer waits for it. Its Statements stay stored, without links to their evidence, and no
check or report has them as current. Eval gives them `insufficient`. The ledger's gap lists them in `waits`, and the report
says how many there are. So the next ask has the same terms and the same earlier claims as the first. An answer lets go of
them, and so does a version of the source without the passage. If you give the gap a reason of your own in a repair, the
next update lets go of them.

A `Verdict` on a waiting claim stays stored too, until the claim goes. It is of an earlier version, so if the claim is given
back, eval sees that it has changed since its check.

A person's evidence for such a Statement stays stored too, and the result names it in `waiting`. `waits` has its link, which
comes back if the same Statement is held again. A status that a person set keeps its Statement. `corpus workspace` names that
Statement, and leaves it out of the folder.

If eval missed that a link was removed, a waiting Statement's `Assessment`, `<statement>-assessment`, still has the gate
`auto-accepted`. Run the MCP tool `rescore` on the Statement: eval scores it again without the link.

The source must be in its corpus's own namespace. Any other is refused.

> **An update scores its new claims by evidence.** Eval can accept them without a person, also in a corpus that was
> ingested with full ontologist review. For such a corpus, ingest the new version with the ingest skill instead.

The work has three steps, each an [MCP tool](mcp.md#give-a-source-a-new-version):

1. `update_work` compares the two versions, and lists one request for each run of changed passages. A passage is asked
   about again too when a claim that went is cited there, when a person said something was wrong or missing, or when no model
   has answered for it yet.
2. `passage_brief` writes out each of those for a model, with the corpus's own terms and what stood there before. It also
   shows the rest of the section and every passage that the earlier claims cited, so that a rule is read with its exceptions.
   A brief has at most 160 KB. If something has to be left out for that, the brief says what. The words of a long earlier
   passage are cut to 4,000 characters.
3. `finish_update` stores the new version when each passage has an answer or a failure. A judge sees only what a claim cites.
   So code cites for each new claim what the earlier claims in its place cited, when the model didn't. A rule that lost its
   exception is then judged beside it. `counts.citationsAdded` says how many citations code added.

An update builds on the one before it. So the first and the last step first finish an update that stopped after the member
took its version, and refuse, naming it, if that fails. When the earlier version's file or ledger is missing, the message
names both: put them back under those names, as they were.

What didn't change keeps its claims, Statements, statuses and `Verdict`s. A passage whose answer can't be used is a gap in
the ledger, with the reason. A long reason is cut, and says so. A check of the corpus follows, and judges only what
changed.

A passage can be asked about though its own words are the same, because something that it depends on changed. If a judge had
passed a claim on it, an answer with a gap, a skip or a refused claim takes nothing away. The passage's earlier claims stay,
with their Statements, and none of the answer's are taken. They cite what they cited, as it is now, and any new passage that
now stands between. Their `Verdict`s don't count any more, so the check judges them again. Until then their Statements have
no status from eval, unless they are types, which no check judges. Any other status stays, such as `context:draft`. The result lists them in
`stayed`, with what the answer said, and the ledger's unit has the same in `stays`. `stays` also says which had `passed`. That
counts in later updates too, until a check says otherwise. The claims go, and the gap stands, when:

- a person said that the passage or one of its claims is wrong or incomplete;
- evidence refutes one of them, or a gap held them back already;
- a passage that a claim cites is gone. Only that claim then goes, if another that passed stays.

A new claim can use an earlier thing whose label no longer fits, such as "in writing" for what is now by post. When only the
claims that stood there use that thing, the model can give it a new label. It is then stored as a new thing under a name
of its own, and the earlier one stays as it was.

A person's words are never dropped:

- A Statement whose status a person set stays, even when its passage changed or went. A gap names it. That is any status but
  `context:candidate`, `context:draft` and those of eval's.
- When a person said that something was wrong or missing, and the model that saw it made no claim, the passage is a gap with
  their words. So is one that they failed while the version was being stored, because no model saw that.
- When the passage is gone, the nearest heading above it becomes that gap, or else the nearest passage without a claim. A
  passage with claims is never made a gap. If there is no other, the Statement or `Verdict` stays, and the result lists it
  in `keptWithoutGap`.
- A gap that a person has closed stays closed when an update that ended is run again.
- An update never changes or deletes a `SpotCheck`.
- The newest answer counts. When a person has since said that nothing is missing, their earlier fault is withdrawn: no model
  sees its words, no gap keeps them, and its `Verdict` is removed, so that a check judges the passage again. A clean answer
  that no longer holds, because the passage or its Statements changed since, withdraws nothing.

The member takes the new file last, so until then readers and eval see the old version whole. New claims with the status
`context:candidate` can be seen beside it, without links to their evidence. Right after the switch, what went loses the
statuses that eval gave it and the links to its evidence. Then `Verdict`s are carried over, new claims get their links, and
the Statements that went are deleted last. Until then they show without a status. A `Verdict` that a person gives on the new
version meanwhile is kept.

A person's own links, evidence and Statements about something that went stay too, and the result lists them in
`aboutWhatWent`.

Eval must read the ledger again before it accepts a Statement, as the eval service in the current `chthonios-context` pack
does. An older one isn't safe here: for a few seconds after the switch, it can accept a new claim that no check has judged.

A new claim goes in the graph of the claim it replaces, or else in the corpus's own graph. A view goes in the graph of the
person who holds it, which is made if there is none.

`finish_update` refuses when the member has another version than the work was planned from, when a newer version was asked
for, or when the corpus changed so that the answers don't fit. After a failure it can run again, and ends the same.

When the Chthonios server fails with a 5xx, or the connection is lost, each write and delete is tried up to 3 more times, after
0.25, 1 and 3 seconds. One that the server refuses with a 4xx isn't. If it still fails, give the same file again: that
finishes the update, and asks for its check.

#### The sample a person checks

Models judge a corpus, and they can share a blind spot. So a person checks a few passages too. `sample` gives the next
ones: 5, or `N` with `--count`. Code draws them, and the same stored records always give the same passages in the same
order.

A passage is drawn from the units that a check found complete, and from the skipped ones, which no check judges. A unit
whose text is over 32 KB can't be shown, so it isn't drawn: `notShown` lists each one, and the report does too.

| Clean answers since the last miss | Passages to check |
|---|---|
| Under 100 | 30 |
| 100 to 299 | 10 |
| 300 or more | 5 |

A corpus with fewer passages has every one drawn, except those in `notShown`. Clean answers add up across every corpus
on the Chthonios server with the same genre and process. Two on the same passage and Statements count once. The genre is
the source's `eval:genre`, or `unknown`. The process is what wrote the ledger (`check --made-by`), its splitter, the
models and skill versions that judged, and eval's method. A miss starts the count again for its genre, whatever the
process. While nothing says what wrote the ledger, the size stays 30. Where a corpus has several sources, the largest of
their sizes is used.

It prints:

- `size`, `clean`: the size of the sample, and the clean answers it comes from.
- `answered`, `left`, `misses`: the passages answered, those still to answer, and the answers that are misses. An answer
  is current while the passage, its Statements and its source are unchanged. A miss on a skipped one is current while
  the source is unchanged, and a clean answer on it while the passage and its context are too. After that the passage
  can be drawn again, and the old answer still counts towards the size.
- `answers`: each current answer, with what is missing. `notShown`: each passage that is too long to show, with the reason.
- `items`: each passage, with its `member`, `unit`, `unitState` and `text`, and `seen`, a digest of the text. A
  skipped one has the `reason` it was skipped.
- `seed`: what the order comes from. It changes with the corpus's ledgers.

The MCP tool `answer_sample` turns a person's answer into a `SpotCheck` to store. It takes the passage's `seen`, and refuses
when the text has changed since the person saw it. To correct an answer, answer the passage again: `write_unit` gives its
text and `seen`. The newest answer counts for what the unit needs, and every answer stays in the record. A corrected miss
still starts the count again, and the failing `Verdict` it gave stays until `overrule_verdict` passes the unit, or
an update of the source removes it. Until then the report and `repairs` list the fault as the person's own, and say that
they corrected it. `answer_sample` has no command.

#### Name the cause of a miss

A miss is an answer that something is missing. Its cause is the first step that went wrong. The MCP tool `explain_miss`
adds one to the `SpotCheck`: an agent proposes it with a reason, and `apply` stores it once the person confirms it. The
first of these that fits is the cause:

| Cause | Means |
|---|---|
| `not-loaded` | The source's text never reached the stored document |
| `not-split` | It is in the stored document, and no passage holds it |
| `lost-in-extraction` | A passage holds it, and no claim took it |
| `lost-context` | A claim took it, and lost what the text around the passage says about it |
| `lost-in-modelling` | A claim's words hold it, and its Statements don't |
| `missed-by-checker` | None of these: the check should have said so. Never for a skipped passage, because no check reads one |

#### Export misses as test cases

`cases` writes each miss of a namespace as a test case, to measure a judge or an ingest on. The newest answer on a passage
counts. So a miss isn't a case once the person answers again on the same Statements, or on a passage skipped both times:
"nothing missing" ends it, and another miss takes its place. If two things are missing, put both in one answer. An answer
after a repair replaces nothing. A case comes from the `SpotCheck` alone, so it stays when its passage or source is gone.

```sh
chth-ctx corpus cases context-bench-supplier-handbook-r4 --out cases --developing supplier-handbook
```

| File | Holds |
|---|---|
| `inputs/<id>.md` | The passages, and nothing of the claims, the person's words or the cause |
| `expected/<id>.json` | What the person said is missing, the cause or `null`, the genre, the process, and the `SpotCheck` it came from |
| `judge-cases.json` | The cases for the judge of completeness, each with the whole text it read. A miss on a skipped passage isn't one, because no judge read it |
| `benchmark-cases.json` | The cases for a [benchmark](benchmark.md) of the ingest |

> **The files are private.** They hold passages and a person's words. Give a measured agent only its file from `inputs/`,
> and keep the folder out of any repository.

`--developing` names a document that a fix is written from, and can be repeated. Its cases are `development`, and all
others are `held-out`. A name that no case has is refused. The command exports one namespace, and a corpus with one
source can have no held-out document.

A miss is left out of every file, and named, when its `SpotCheck` lacks something, or when its text doesn't let one tell the
passages from the claims. When none can be a case, nothing is written and the command exits 1.

The folder must be new or empty. A folder that already holds exactly this export, or part of it, is accepted too, so a
run that was stopped can be run again. Anything else in it is refused, so export again into a new folder after an answer
or a cause changes.

`judge-cases.json` is what `measure/corpus-damage.ts` in `chthonios-context-agents-server` reads. To use
`benchmark-cases.json`:

1. Copy its `cases` into a [benchmark design](benchmark.md#register-the-design). Give each case a `reason` and a
   `commission` of its own.
2. In the review's header, declare a source for each case, with the case's `id` as the source's `id`. Permit that source
   in the case's commission.
3. Have at least one document in each partition. A benchmark with none held out is refused, and would prove nothing about
   other documents.
4. Pass the folder `inputs` as `--files` to `benchmark prepare`.

When two documents have the same passage, `benchmark-cases.json` holds it for one of them only, and the command says which
it left out. A benchmark refuses the same bytes in two families.

### `query-check`

Check that a web query reveals nothing from a corpus whose access is `guarded`. It doesn't send the query.

```sh
chth-ctx query-check --source source/report.md --entities entities.yaml --log queries.jsonl "ISO 27001 supplier access control"
```

| Option | Does |
|---|---|
| `--source FILE` | A source of the corpus. Repeat for more |
| `--entities FILE` | The corpus's entity list. Repeat for more |
| `--allow NAME` | Lets a name through that a person has cleared. Repeat for more |
| `--log FILE` | Adds the query and the result to this file, one JSON object per line |

It refuses four or more consecutive words from a source, a name or mention in the entity list, any part of a listed
person's name, an amount, an email address and a long number. It can't recognise a paraphrase that reveals something.

Exit code 0 means that the query may be sent, 1 that it may not, and 2 that it couldn't be checked or logged.

### `check`

Check resource and Statement files against the service's schemas and vocabulary.

```sh
chth-ctx check --source source/report.md --claims claims --ledger ledger resources.yaml statements.yaml
```

| Option | Does |
|---|---|
| `--source FILE` | Gives the source text, so quoted evidence can be compared with it. Repeat for more |
| `--claims DIR` | Checks that claims and Statements refer to each other, and that a negated claim doesn't assert what it denies |
| `--ledger DIR` | Fails if a unit in a started segment has no claim, citation, gap or skip reason. Writes a ledger for each source to `DIR`. Needs `--source` and `--claims` |
| `--complete` | With `--ledger`, also fails on units in no segment and claims with no Statement |
| `--made-by TEXT` | With `--ledger`, stores in each ledger what wrote the claims: the model and the skill's version, such as `claude-opus-5-6; chth-ctx-ingest 0.1.15`. [The sample](#the-sample-a-person-checks) uses it |
| `--offline` | Uses the cached vocabulary and schemas. Run once without it first |
| `--refresh` | Rebuilds the cache first |

Each Statement names the document part it comes from in the annotation `context.chthonios.org/source`. `check` warns if it is
missing, and fails if the part doesn't exist or differs within a segment. It also warns if a corpus's own claims are in
more than one graph.

It fails on an asserted Statement whose name is over 117 characters, because eval adds `-assessment` to it. With `--ledger`,
it warns about each subject that a judge would see without its name: its `rdfs.label` is missing, or doesn't stand word
for word in one unit of the source. A check doesn't judge a claim made only of types, so that subject is seen only in its
unit.

An evidence link is named `<evidence>-supports-<statement>`, or `refutes`. Over 128 characters, it ends in a number
instead. `check` warns about any other form, and fails if the Chthonios server has the name for another link.

It prints each problem as `ERROR` or `WARN`, then a summary. Any error gives exit code 1.

The ledger shows that every unit has a claim. It can't show that a claim says everything its unit does. It holds positions,
states and reasons, not the source text.

### `extract`

Run it from the corpus root. It reads OpenAPI 3.0 and 3.1, and WSDL 1.1, and follows local schema files.

```sh
chth-ctx extract source/orders.yaml > openapi-inventory.json
```

Exit code 1 means the inventory is partial. Read `diagnostics`. Exit code 2 means the file could not be read or is not
supported.

## Measure offline

These read only the files you name. They use no profile and contact no service.
[Measure agent work offline](offline.md) explains when to use each.

| Command | Subcommands |
|---|---|
| [`review-goal`](review-goal.md) | None |
| [`trial`](trial.md) | `prepare`, `record`, `compare` |
| [`scorecard`](scorecard.md) | `define`, `assess`, `review` |
| [`benchmark`](benchmark.md) | `define`, `prepare`, `review` |
| [`evaluation`](evaluation.md) | `define`, `prepare`, `review` |
| [`selection`](selection.md) | `define`, `register`, `decide`, `review` |

`--help` after any of these shows its usage.

## Exit codes

| Code | Means |
|---|---|
| 0 | It worked. For the offline commands, this includes reports of failed, disputed or unresolved work |
| 1 | It failed, or `check` or `extract` found problems |
| 2 | The arguments are wrong, or `extract` cannot use the file |

Errors go to stderr.
