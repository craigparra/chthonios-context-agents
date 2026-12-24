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
