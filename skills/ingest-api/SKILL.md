---
name: chth-ctx-ingest-api
description: Use when extracting enterprise service contracts, OpenAPI operations, legacy SOAP/WSDL bindings, XML Schema components or field mappings into a chthonios corpus graph.
---

# Ingest an API contract

From the corpus workspace, run `{{CLI}} extract source/orders.yaml > openapi-inventory.json` for each OpenAPI 3.0 or 3.1 entry point and `{{CLI}} extract source/orders.wsdl > wsdl-inventory.json` for WSDL 1.1. Keep each entry point and its local dependencies in their original relative layout. Exit 1 supplies a partial inventory with diagnostics. Resolve missing dependencies or record the gaps before making claims. Exit 2 indicates an unreadable or unsupported entry point.

Pass the inventories and original artifacts to `chth-ctx-ingest`. Use its Phase 0 to select `reviewMode` in the same `plan.yaml`. Eval is the default when configured. Carry through an explicit request for full ontologist review or the mode already recorded for a resumed corpus. Use the connected service's search_terms, get_term and kind_properties tools to resolve eai kinds, properties and SKOS concepts. Preserve the contract version and the inventory's file and pointer or XML path in sourceLocation. Use distinct identities for each contract version and scoped declaration. Include the effective namespace when identifying included XSD declarations.

1. Model each HTTP operation, effective parameter, request and status-specific response. Tie media types and schemas to the corresponding message use. Follow schema references and properties. Keep the written reference alongside its resolved target. Cite the original file when recording constraints.
2. From the WSDL endpoint follow its binding to its port type and operation. Match input/output names for overloaded operations. Follow input, output and fault messages to their parts and each part's element or type. On a SOAP body an omitted parts list selects all parts of the abstract message. A header can select a part from another message. Keep binding style, body/header placement and literal or encoded use with the concrete binding. Inspect SOAP fault detail and SAWSDL annotations in source where present.
3. Read flow configuration, transformation code or accompanying design notes for field mappings, fault-to-status mappings, channel producers and consumers, and pattern or principle claims. Record both field endpoints and the transformation rule. Similar names across two contracts alone supply no mapping evidence.
4. Use the corpus skill's candidate Statements, provenance and `check` workflow, then follow the recorded mode for review and apply. Record unresolved references and missing mappings as open questions.
