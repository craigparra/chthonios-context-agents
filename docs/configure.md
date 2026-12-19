# Configure the service

How the MCP server and the commands find a Chthonios service, sign in to it and cache what they read. The
[offline commands](offline.md) use none of this.

- [The config file](#the-config-file)
- [Profiles](#profiles)
- [Which server is used](#which-server-is-used)
- [Cache](#cache)
- [Environment variables](#environment-variables)

## The config file

The file is `~/.config/chthonios-mcp/config.json`. The [installer](install.md) offers to create it. This example has a
service on your own machine and a shared one.

```json
{
  "profile": "local",
  "profiles": {
    "local": { "baseUrl": "http://localhost:8080/iac" },
    "shared": {
      "baseUrl": "https://chthonios.example.org/iac",
      "headers": { "Authorization": "Bearer ${CHTHONIOS_TOKEN}" },
      "kit": "text"
    }
  }
}
```

| Setting | Meaning | Default |
|---|---|---|
| `profile` | The profile to use when nothing else selects one | The first profile |
| `profiles` | The servers, by name | One profile at `http://localhost:8080/iac` with no headers |
| `cacheDir` | Where terms, schemas and kit versions are cached | `~/.cache/chthonios-mcp` |
| `timeoutMs` | How long to wait for a request | `120000` |
| `applyBatch` | How many resources `apply` sends at a time | `150` |
| `cacheTtlHours` | When the term cache is rebuilt | `168` |

To use another file, set `CHTHONIOS_MCP_CONFIG`. The MCP server also takes `--config <file>`, which comes first.

## Profiles

| Setting | Meaning | Default |
|---|---|---|
| `baseUrl` | The service's base URL, including `/iac` | `http://localhost:8080/iac` |
| `headers` | Headers to send, such as `Authorization` | None |
| `kit` | How far to [trust the kit](kit.md#trust): `full`, `text` or `off` | `full` on this machine, `text` elsewhere |
| `referenceNamespaces` | The vocabulary namespaces to search | `context` and the pack's vocabularies, including `sdlc`, `eai`, `togaf`, `babok`, `pmbok` and `kit` |
| `allowUnprotectedHooks` | Allows hook handlers from an [unprotected local server](hooks.md#local-development) | `false` |

`${NAME}` in `baseUrl` or a header value is read from the environment. If the variable is not set, the server stops and
names it.

> **Put tokens in `headers`, never in `baseUrl`.** Header values are never printed. The base URL appears in errors, in
> results and in `config_info`.

A profile is chosen by `--profile`, then `CHTHONIOS_PROFILE`, then `profile` in the file. Every MCP tool also takes a
`profile` argument, so one session can compare servers.

## Which server is used

The MCP server uses the profile's `baseUrl`. The commands `terms`, `check` and `kit` use the first of these.

1. `--base URL`
2. `CHTHONIOS_BASE`
3. The selected profile's `baseUrl`
4. `http://localhost:8080/iac`

If `--base` or `CHTHONIOS_BASE` points somewhere other than the profile's own server, the command warns you and withholds
the profile's headers. Your credentials go only to the server they belong to.

Session hooks ignore `CHTHONIOS_BASE` and use the profile alone.

## Cache

The MCP server and the commands share one cache folder per server. It holds three things.

- **Terms.** `catalogue.json` has every term in the reference namespaces. It is built on first use and rebuilt in the
  background when it is older than `cacheTtlHours`.
- **Kind schemas**, fetched when needed.
- **Kit versions**, under `kit/`. Every load replaces the folder, so never edit one.

Folders are named `<host>_<port><path>_<hash>`. The hash comes from the reference namespaces, so two profiles with
different namespaces do not share terms.

After you load a new vocabulary, call the MCP tool `refresh_cache` or give `--refresh` to `terms` or `check`.

## Environment variables

| Variable | Does |
|---|---|
| `CHTHONIOS_MCP_CONFIG` | Names the config file |
| `CHTHONIOS_PROFILE` | Selects a profile |
| `CHTHONIOS_BASE` | Overrides the base URL for `terms`, `check` and `kit` |
| `CHTHONIOS_CACHE_TTL_HOURS` | Overrides `cacheTtlHours` for the commands |
| `CHTHONIOS_REFERENCE_NAMESPACES` | Overrides `referenceNamespaces` for the commands, separated by commas |
