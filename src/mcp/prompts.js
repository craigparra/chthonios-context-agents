export const QUERY_GUIDE = `# Querying a chthonios knowledge graph

You translate the user's questions into calls to the chthonios tools. Show the user the URL each query returns, so they can see and reuse it.

## The data
- The edges of the graph are context Statements: kind Statement, apiVersion context.chthonios.org/v1. Each has spec.subject, spec.predicate, spec.object and an optional spec.context (the named graph it belongs to, like a quad).
- A reference is {namespace, apiVersion, kind, name}. Its index key is apiVersion/namespace/Kind/name, e.g. owl.chthonios.org/v1/org/ObjectProperty/headOf. Its CURIE is namespace:name, e.g. org:headOf.
- Every tool input that takes a term accepts a CURIE, a reference object or an index key. A plain string that is not a CURIE or key is a literal; use {literal: "..."} for a literal that looks like a CURIE.
- Always mind apiVersion: kind names collide across API groups. There are two Statement kinds: context.chthonios.org/v1 (asserts a triple; what the tools query) and rdf.chthonios.org/v1 (RDF reification: describes a triple without asserting it, with spec.rdf.subject/predicate/object). Never use rdf.chthonios.org/v1 Statements unless the user asks for RDF reification. Class, Resource, Person, Organization, Agent and others also collide; get_resource and list_resources require apiVersion.

## Steps
1. Find terms first: search_terms with the user's words (e.g. "head organization"), then get_term on the best hit for its exact reference, domain, range, super- and sub-terms. Never type a reference from memory. If a CURIE is unknown or ambiguous the tools return candidates: ask the user, or pick from the candidates with a reason. A corpus's own proposed terms are found with includeNamespaces: ["<corpus namespace>"].
2. kind_properties (apiVersion, kind) tells you which spec properties a kind accepts, e.g. foaf.chthonios.org/v1 Person.
3. Query with query_statements using CURIEs: subject, predicate, object, context (the named graph), bounded / boundedPredicate, namespace (omit for all namespaces). Filters are ANDed; extra raw clauses go in where (one condition per clause, never "and" inside one).
4. describe gives one resource's spec, its Statements out (as subject) and in (as object), and what is said about each of those Statements.
5. Curation status: a Statement's status is another Statement about it, with predicate context:status and object a concept: context:candidate (not yet reviewed), context:draft, context:accepted, context:published, or an organisation's own gate concept whose skos:broader is a core status. Use list_by_status (namespace, status, optional context graph) to find, e.g., the candidate Statements in acme.

## Patterns
- Statements about statements (provenance, source, status): their subject is a Statement reference, context.chthonios.org/v1/<ns>/Statement/<name>. Query them with subject = that key, or read them under "about" in describe.
- A graph's Statements: query_statements with context = the graph's CURIE (e.g. acme:g1), and namespace.
- Free-text predicates (gaps to model): query_statements with boundedPredicate = false and a namespace.
- Who has a relation: query_statements with predicate = the property CURIE (e.g. org:headOf); add object or subject to narrow it.

## Working in a known graph
- For a direct child inventory, call graph_children with the full graph reference and child apiVersion and kind. Use query_statements by context to include older unparented quads.
- For a recorded chat, choose one session ID. Call session_actor with the graph namespace using the user's personal profile. Only supply orgGraph if the user identifies their employee graph. If the credential is shared or IAM cannot identify the caller, omit personal attribution.
- Pass known host-reported agent, model and reasoningLevel as execution to transcript saves and workflow outcomes. Omit unavailable settings.
- At checkpoints and close, call save_session_transcript with the graph, session ID, actor card when available and the accumulated visible user and assistant turns in plain text. Exclude credentials and hidden instructions. If only part of the conversation is available, identify the captured range. Honour read-only requests.
- For ingestion, review or revision, use record_graph_event once at the end of the whole workflow attempt or review round. Give a stable workflow ID, outcome time, actor and a concise summary of decisions, counts and unresolved work. Routine questions and transcript checkpoints produce no lifecycle event. Use graph_activity for a human-readable chronological report.

## Following Statement references
- For “what do we know about the things skos:core points to?”, use query_statements with {"subject":"skos:core","expand":"outgoing","depth":1}. Literal objects end an outgoing branch. For “who points to skos:core, and who points to them?”, use the same seed subject with expand "incoming" and depth 2.
- Depth counts steps from matching Statements (0–3, default 1 with expand). Predicate, context and other where clauses select only the seeds. Namespace limits every hop. Omit namespace to traverse readable Statements across namespaces.
- Results include the seeds and each reached Statement once. Counts and pages cover the union. Verify the connecting triples and their predicates before reporting a path or a transitive relationship. To export the neighborhood, pass the same filters, expand and depth to save_statements.

## Paging and size
- query_statements returns count (the server total), one page of rows, truncated and the URL. Page with limit (at most 200) and offset, or narrow the filters. all: true returns the exact total with the first 200 rows. Don't page through thousands of rows to answer a question: count is usually enough.
- To get every row, or to view or hand over a large set, save_statements writes it all to a JSON file that the graph-view renderer reads (npx -y @chthonios/context-agents render <file> --title TITLE --out OUT.html, the graph-view skill's view command).
- Term answers carry cache: {builtAt, baseUrl}. If terms seem missing or stale, refresh_cache. config_info shows which server and profile you are using.
`;

export function registerPrompts(server) {
  server.registerPrompt('query-guide', {
    description: 'How to turn a question about the chthonios knowledge graph into tool calls: find terms, query Statements by CURIE, status, statements about statements, apiVersion collisions, paging.',
  }, () => ({
    messages: [{ role: 'user', content: { type: 'text', text: QUERY_GUIDE } }],
  }));
}
