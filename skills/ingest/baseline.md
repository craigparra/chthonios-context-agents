# Record an accepted corpus baseline

A baseline lets another agent recover the text and accepted claims for a particular graph without the original workspace. Use a full graph reference and stable logical source IDs, such as repository-relative paths. Record the coverage boundary and whether the snapshot is complete within it. A partial delivery can support additions and amendments but cannot establish a disappearance outside its coverage.

1. Preserve the exact source bytes used for extraction. Compute SHA-256 locally. Upload each file with `upload_document` under a content-addressed basename such as `source-<sha256>.txt`, retaining the appropriate suffix and content type. For extracted text, preserve the original and the exact text used for quotation, with both hashes. Verify downloaded bytes against their hashes. Use the Documents HTTP endpoint for binary files or responses that `get_document` truncates.
2. Write a UTF-8 JSON manifest for the graph. Include the fields below. Use full resource references wherever a graph or Statement is indicated. One claim can refer to several Statements. Include unchanged accepted claims carried forward from a previous revision. For a carried claim whose evidence moved, include its locator in the new snapshot as well as the reference to its original evidence.
3. Upload the exact manifest bytes as `baseline-<sha256-of-manifest>.json` in the graph namespace. Read back and verify the digest. Keep any previously uploaded bytes at their original names. Reuse a verified existing object with the same digest.
4. Publish acceptance **last**, after the applicable review decision and verification of the complete manifest. Apply a graph-context Statement with the graph as subject, a service-resolved document membership predicate (for example `dcterms:hasPart`), and the uploaded core Document as object. Give it the deterministic name `baseline-<digest>`. This link identifies an accepted manifest. A pending comparison has no acceptance link. Use the same bytes, name and decision timestamp on retry.

| Manifest field | Value |
|---|---|
| `format` | Literal `corpus-baseline-v1` |
| `graph` | Full graph reference |
| `previous` | Prior accepted manifest SHA-256, or null for initial ingestion |
| `scope` | Source collection and declared coverage boundary |
| `complete` | Whether every in-scope source is present |
| `sources` | Array of records with stable `id`, `sha256`, and `document` reference. Include the extracted-text reference and digest when applicable. |
| `claims` | Array of accepted claim records with stable `id`, `sourceId`, `locator`, verbatim `quote`, and `statements` (full references). Preserve links to the supporting source revision. |
| `decision` | Review decision reference or recorded decision, including its time |

Discover baselines by paging the graph's membership Statements with `query_statements` (graph as subject and context). Select Document objects named `baseline-<digest>.json` linked by their matching acceptance Statement. Verify the digest, format and graph. Follow `previous` to find the accepted head. Immediately before publishing a successor, check that its predecessor is still the unique head. Concurrent approvals can produce two successors. Report competing heads for resolution and keep both histories intact. If a legacy graph has no manifest, reconstruct the first one only from retrievable historical source bytes, accepted Statements and a verified review decision. Otherwise report exactly which baseline evidence is missing.
