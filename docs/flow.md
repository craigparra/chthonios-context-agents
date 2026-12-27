# Emit a flow as software

A flow stored in Chthonios can be written out as a package of software. The flow service checks the flow, generates the
files, and Chthonios keeps a record of the emit. `chth-ctx flow emit` asks for the files and writes them to a folder.

The server needs the `flow` vocabulary and the flow service. Only Python libraries are generated yet.

## Emit

```zsh
chth-ctx flow emit echo-text --namespace context-flows-echo --binding echo-python --out ./fading-echo
cd fading-echo && python3.12 -m unittest discover -s tests
```

It prints what it did:

```json
{
 "flow": "echo-text",
 "binding": "echo-python",
 "record": "echo-python",
 "package": "fading_echo",
 "verdict": "sound",
 "digest": "03c6cb63…",
 "bindingDigest": "5f0c2a91…",
 "output": "582420b5…",
 "generator": "0.3.0",
 "written": 20,
 "unchanged": 0,
 "removed": 0,
 "kept": 0
}
```

| Option | Does |
|---|---|
| `--namespace NS` | The namespace that holds the flow. Required |
| `--out DIR` | The folder to write. Required |
| `--binding NAME` | A `Binding` stored in the flow's namespace. It names the package and says what the flow is emitted as. Required |
| `--allow-open` | Emits a flow whose check is `open`. An `unsound` flow is never emitted |
| `--profile NAME`, `--base URL` | [The service](configure.md) |

The exit code is 0 when the folder is written, 1 when the service refuses or can't be reached, and 2 for a wrong
command line. A refusal prints the service's own reason, and nothing is written.

The check comes first and includes the flow's stored proofs, so an emit can take minutes.

## What it writes

Run it again and it writes nothing: the same graph, binding and generator give the same bytes.

- **A file whose bytes are the same is left alone.**
- **A file the last emit wrote and this one doesn't is removed.** The folder's `flow-manifest.json` lists what the
  last emit wrote. Nothing else in the folder is touched.
- **A body file is yours.** A node with an effect has a file under `src/<package>/bodies/`. It is written when it
  isn't there, and never written again or removed. `kept` counts these.
- **Don't edit a generated file.** Change the flow or the binding, and emit again.

- **A file of your own is never written over.** If the folder holds a file that the package also has, with other
  bytes, and the last emit there didn't write it, the command refuses and writes nothing. Move the file, or emit
  into another folder.

A path in the reply that would leave the folder is refused before anything is written.

## The record

Chthonios keeps a `FlowEmit` for each binding, named as the binding. It holds a reference to the binding, the digest of
the graph, the digest of what the binding says, the digest of the package, the package's name, the generator's version
and the verdict. It holds no files.

```zsh
curl -s "$CHTHONIOS_BASE/namespaces/context-flows-echo/FlowEmit/echo-python?apiVersion=flow.chthonios.org/v1"
```

- **`graph`** equals the `graph` of the flow's `FlowCheck` while the flow hasn't changed since the emit.
- **`bindingDigest`** changes when the binding, its profile or a direction would change the package. The `Binding`'s
  `check` verb says whether the record is still current: `POST …/Binding/<name>/check?apiVersion=flow-bind.chthonios.org/v1`
  with `{}` replies with `current`.
- **`output`** is the SHA-256 of the package's `flow-manifest.json`, so `shasum -a 256 flow-manifest.json` in the
  folder tells whether the folder is that emit.

## Deliver a flow

`chth-ctx flow deliver` emits a stored binding and puts the package in a git repository, on a branch of the binding's
own. It needs git 2.32 or later on the machine.

```zsh
export FLOW_DELIVER_REMOTE=/srv/git/flows.git
chth-ctx flow deliver --namespace context-flows-echo --binding echo-python
```

It prints what it did:

```json
{
 "flow": "echo-text",
 "binding": "echo-python",
 "namespace": "context-flows-echo",
 "branch": "flow/context-flows-echo/echo-python",
 "commit": "3b18e512dba79e4c8300dd08aeb37f8e728b8dad",
 "committed": true,
 "written": 28,
 "unchanged": 0,
 "removed": 0,
 "kept": 0,
 "record": "echo-python",
 "graph": "03c6cb63…",
 "output": "582420b5…",
 "generator": "0.3.0"
}
```

The command takes no flow: the binding names it. It takes no folder and no `--allow-open`: only a sound flow is
delivered. The MCP tool `deliver_flow` does the same, with `namespace` and `binding`.

### Where it goes

The environment says where, and nothing else can. **Without `FLOW_DELIVER_REMOTE`, nothing is delivered.**

| Variable | Holds |
|---|---|
| `FLOW_DELIVER_REMOTE` | The repository: an absolute path, a `file://`, `ssh://`, `https://` or `http://` URL, or `user@host:path`. Required |
| `FLOW_DELIVER_SSH_KEY` | The file of a private key for an SSH remote, such as a deploy key |
| `FLOW_DELIVER_KNOWN_HOSTS` | The file of the hosts that key may meet. Without it, SSH uses the user's own |
| `FLOW_DELIVER_AUTHOR_NAME`, `FLOW_DELIVER_AUTHOR_EMAIL` | The commits' author. The default is `Chthonios delivery <delivery@chthonios.invalid>` |

- **Keep a credential out of the remote.** A URL with a password is refused, and so is an `http` or `https` URL with
  a user. Use an SSH key, or a path.
- **A remote, a key or a hosts file with a space in it is refused.** So is a relative path.
- **Git reads none of the machine's settings:** no system or user configuration, no ignore file, no credential helper,
  no hook, and no prompt. An SSH key with a passphrase, or one held by an agent, can't be used.
- **An ignore rule on the branch leaves nothing out.** Every file of the package is committed.

The branch is `flow/<namespace>/<binding>`, in small letters. A namespace or a binding whose name can't be part of a
branch's name is refused: one that starts with `-` or `.`, holds `..`, or ends in `.` or `.lock`.

### What a delivery does

1. Chthonios emits the flow with the binding, as `flow emit` asks it to.
2. The branch is fetched into a temporary folder. The first delivery starts a branch with no history.
3. The package is written over it, [as an emit writes a folder](#what-it-writes).
4. If anything changed, one commit is made. Its message names the flow, the binding, the namespace, the graph's
   digest, the package's digest and the generator.
5. The commit is pushed to the branch. The push is never forced.
6. Chthonios is given a `FlowDelivery`, named as the binding, with the branch and the commit.

The temporary folder is removed whatever happens.

- **Deliver again and nothing is committed.** `committed` is `false`, `commit` is the one already there, and the record
  is written again.
- **A body file a person wrote on the branch is kept.** A generated file they edited is written over.
- **A file a person added is left alone,** unless the package now has a file of that name with other bytes. Then the
  delivery stops, and the branch is as it was.
- **If the branch moved while the delivery worked,** the push is refused. The delivery is done once more on what the
  branch then holds. A second refusal stops it.

### What stops one

The exit code is 1, and the message names the step: `flow: delivery failed at <step>: <reason>`.

| Step | Stops when |
|---|---|
| `environment` | No remote is set, or a variable or a name can't be used. Nothing was asked of Chthonios |
| `emit` | The binding isn't stored, or Chthonios refuses the emit: the flow is open or unsound, or the binding has a fault. The reason is the server's own |
| `fetch` | Git can't reach the repository |
| `write` | A file a person added differs from the package's, a path would leave the folder, or the branch holds a link where the package has a file or a folder |
| `commit` | Git can't commit |
| `push` | The remote refuses the push twice |
| `record` | Chthonios refuses the `FlowDelivery`. The commit is pushed: deliver again, and the record is written with no new commit |

For a git step the reason is only `git exited <code>`. Nothing git prints is repeated, because it can hold the
remote's address.

A delivery has six and a half minutes in all, and one git command has two. One that takes longer stops itself: it
fails at the step it was in, with `it took too long` or `git took too long`, stops git and removes its folder. An `ssh`
remote that doesn't answer is given up on after 30 seconds. A route that calls `deliver_flow` on the agent server needs
a `timeout` longer than that, such as 420.

### The record

```zsh
curl -s "$CHTHONIOS_BASE/namespaces/context-flows-echo/FlowDelivery/echo-python?apiVersion=flow.chthonios.org/v1"
```

A `FlowDelivery` holds references to the flow and the binding, the `graph`, `output` and `generator` of the emit, the
`branch` and the `commit`. It holds no address of the repository. A delivery is current while those three are the
`FlowEmit`'s.

## Judge a body

The generator can't write the body of an effect or a relation node. It writes a stub, and a person or a model writes
the rest. `flow judge` says whether what they wrote is right:

```zsh
chth-ctx flow judge ./corpus-check
```

It asks no service, needs no profile and changes nothing in the folder. It runs three checks, in this order, and stops
at the first that refuses:

| Check | Asks |
| --- | --- |
| The gate | Do the package's generated tests pass? They hold an output to its type and the node's contract, and skip a body that isn't written |
| The examples | Does the body give exactly the output of each example? The binding names them in `judgedBy`. Then, does it keep its node's contract on the inputs of the generated tests? A body that isn't written fails here |
| The mutation | When the body is broken in small ways, do the examples notice? It judges the examples, not the body |

```json
{
 "gate": "passed",
 "examples": { "passed": 8, "of": 8, "failed": [], "contract": [] },
 "mutation": { "breaks": 24, "survived": 1, "survivors": [{ "file": "src/…", "line": 12, "change": "< to >=" }], "within": null },
 "verdict": "accepted"
}
```

| Verdict | Exit | Means |
| --- | --- | --- |
| `accepted` | 0 | Each check the package has passed |
| `refused` | 1 | The gate failed, an example failed, the body broke its contract on an input in `contract`, or more breaks survived than the examples' `survivors` allows |
| `error` | 2 | It can't tell. `reason` says why: a tool is missing or of the wrong version, a command crashed or took too long, the body ended the process, no body could satisfy an example, or a generated file was changed |

- **A survivor is a break that every example still passes.** It shows a case the examples don't cover, or a break
  that changes nothing. Add an example, or leave it. `within` is `null` unless the examples set `survivors`.
- **A failed gate is tried again with no body written.** When it fails then too, the fault is the machine's or the
  package's, and the verdict is `error`.
- **`--node FLOW/NODE` judges one body alone,** so that another which nobody has written yet doesn't count against it. When
  the gate fails because of another body, the verdict is `error`.
- **The count of examples must be the manifest's.** Any other is an `error`.
- **A hidden example is named, and its values are never shown.** Nor is anything a body prints while its examples run.
- **A check that didn't run is `null`.** A package whose binding names no examples is judged by its gate alone, which a
  body that returns one constant can pass.
- **The commands run in a container** of the image that `flow-manifest.json` names, on a copy of the files that the
  manifest lists, and Docker is needed. Anything else in the folder, such as an earlier build, is left out. `--local` runs them on this machine, on a copy in a temporary folder, with the language's tools that are
  here. A body is code, so use `--local` only where you would run it. It is given `PATH`, `HOME` and the tools' own
  folders, and nothing else of the environment.
- **A machine can say which images' tools it has,** in `FLOW_JUDGE_IMAGES`, their names with a space between. `--local` then
  judges no other image's package. Without it, `--local` uses whatever tools are here.

## Have a model write a body

The bodies praxis on the agent server has a model write a node's body, several times over, and takes the best. No person
is in the path, and no model has a say in the choice. Ask the Secretary, with a link to the binding whose `part` is the node:

| `part` | Asks for |
| --- | --- |
| `check-item/check-claim` | Three candidates |
| `check-item/check-claim?count=5` | One to five of them |
| `check-item/check-claim?replace` | Another body where the binding's branch already holds one. Put `&` between options |

The binding must name an `Examples` for the node in `judgedBy`, with at least one example hidden. Say in words what the body
must do, in the description (`dcterms.description`) of the `Examples` or in the request's text. Examples show whether a
body is right, and don't tell a writer the rule.

It takes three steps, each an MCP tool:

1. **`body_requests`** lists one request for each candidate, or refuses with the reason, before any model is called.
2. **`body_brief`** writes out what a writer is told: the words, the stub, what a body may not do, the types and the
   shown examples. A hidden example isn't there, not even by name.
3. **`choose_body`** commits each candidate on the branch `flow-candidates/<namespace>/<binding>/<flow>.<node>/<n>`, and
   judges it with `flow judge --local` on that node. The accepted one with the fewest survivors goes on the binding's
   branch, and the first of them on a tie. A `FlowDelivery` is written.

- **With none accepted nothing moves.** The result says what was wrong with each, in counts, and holds no body.
- **A writer that failed is an error,** such as one stopped by the day's limit of calls. The result gives its reason. When
  no candidate could be judged, the request fails with the first one's.
- **A body that someone wrote after the request stays.** So does one that was there, without `replace`.
- **A flow or a binding that changed meanwhile** stops the choice. Ask again.
- **The same request run again** ends in the same place, with no second commit.
- **The judge is no sandbox.** A body runs with the rights of the process that judges it. The writer is told what a body may
  not do, its commands get little of the environment, and nothing makes a breach impossible. A body that sets out to can
  read what that user can, or print a false result. Run it where that is acceptable.
