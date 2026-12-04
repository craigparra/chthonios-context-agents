"""Load context.chthonios.org/v1 Statements into Neo4j (graph shape C). See ../SKILL.md.

  .venv/bin/python -I .claude/skills/neo4j-export/scripts/load.py [INPUT ...] [--all] [--replace] [--dry-run]

Exit 0 on success (Statements whose predicate isn't a CURIE load as nodes only, and are listed), 2 on usage or
connection errors.
"""
import argparse
import datetime as dt
import os
import sys
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[1] / "graph-view" / "scripts"))

from mapping import LABEL, REL_TYPE, STATEMENT_GROUP, build_rows, dedupe  # noqa: E402
from render import load  # noqa: E402

DEFAULT_BASE = "http://localhost:8080/iac"
STRUCTURAL = "SUBJECT|PREDICATE|OBJECT|CONTEXT"
STATEMENT_FIELDS = ("predicate", "object_kind", "value", "datatype", "language", "object_json", "context_text",
                    "loaded_at")


def parse_args(argv):
    p = argparse.ArgumentParser(description="Load chthonios context Statements into Neo4j.")
    p.add_argument("inputs", nargs="*", metavar="INPUT",
                   help="Statements YAML, a ResourceList JSON/YAML, an API list URL or a w= query URL")
    p.add_argument("--all", action="store_true", help="every Statement on the service")
    p.add_argument("--base", default=DEFAULT_BASE, help=f"chthonios API base (default {DEFAULT_BASE})")
    p.add_argument("--uri", default=os.environ.get("NEO4J_URI", "bolt://localhost:7687"))
    p.add_argument("--user", default=os.environ.get("NEO4J_USER", "neo4j"))
    p.add_argument("--database", default="neo4j")
    p.add_argument("--replace", action="store_true",
                   help="make Neo4j match the input for the namespaces it covers")
    p.add_argument("--wipe", action="store_true", help="delete everything in the database first")
    p.add_argument("--yes", action="store_true", help="don't ask before --wipe")
    p.add_argument("--batch", type=int, default=1000)
    p.add_argument("--dry-run", action="store_true", help="parse and count; don't connect")
    args = p.parse_args(argv)
    if args.all:
        args.inputs.append(f"{args.base.rstrip('/')}/kinds/Statement?apiVersion={STATEMENT_GROUP}")
    if not args.inputs:
        p.error("give at least one INPUT, or --all")
    if args.batch < 1:
        p.error("--batch must be positive")
    return args


def chunks(items, n):
    for i in range(0, len(items), n):
        yield items[i:i + n]


def namespaces_of(statements):
    return sorted({st["metadata"]["namespace"] for st in statements})


def report_counts(rows, namespaces):
    print(f"statements {len(rows.statements)}")
    print(f"resources  {len(rows.resources)}")
    rel_counts = Counter({t: len(v) for t, v in rows.rels.items()})
    print(f"rels       {sum(rel_counts.values())} in {len(rel_counts)} types")
    for t, n in rel_counts.most_common(10):
        print(f"  {t:40} {n}")
    print(f"literals   {sum(len(v) for v in rows.literals.values())} in {len(rows.literals)} properties")
    print(f"node only  {len(rows.skipped)} (predicate not a CURIE)")
    print(f"namespaces {' '.join(namespaces)}")


class Writer:
    def __init__(self, driver, database, batch):
        self.driver, self.database, self.batch = driver, database, batch
        self.counts = Counter()

    def run(self, phase, query, rows=None, **params):
        """One auto-commit query, or one write transaction per batch of rows."""
        with self.driver.session(database=self.database) as session:
            if rows is None:
                self._count(phase, session.run(query, **params).consume().counters)
                return
            for part in chunks(rows, self.batch):
                counters = session.execute_write(lambda tx: tx.run(query, rows=part, **params).consume().counters)
                self._count(phase, counters)

    def _count(self, phase, c):
        for k in ("nodes_created", "nodes_deleted", "relationships_created", "relationships_deleted",
                  "properties_set", "labels_added"):
            v = getattr(c, k, 0)
            if v:
                self.counts[(phase, k)] += v


def schema(w):
    w.run("schema", "CREATE CONSTRAINT resource_uid IF NOT EXISTS FOR (r:Resource) REQUIRE r.uid IS UNIQUE")
    w.run("schema", "CREATE INDEX resource_curie IF NOT EXISTS FOR (r:Resource) ON (r.curie)")
    w.run("schema", "CREATE INDEX resource_namespace IF NOT EXISTS FOR (r:Resource) ON (r.namespace)")


def wipe(w, database, yes):
    if not yes:
        answer = input(f"Delete everything in {database}? [y/N] ")
        if answer.strip().lower() not in ("y", "yes"):
            print("not wiped", file=sys.stderr)
            sys.exit(2)
    w.run("wipe", "MATCH (n) CALL { WITH n DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS")


def replace(w, rows, namespaces):
    """Delete the covered namespaces' Statements (and their direct relationships) that aren't in the input, and
    the literal list properties the input sets, on the subjects it sets them on. Incoming links to Statements that
    stay in the input are kept."""
    keep = [r["uid"] for r in rows.statements]
    for ns in namespaces:
        w.run("replace", """
            MATCH (s:Statement:Resource {namespace: $ns, apiVersion: $group}) WHERE NOT s.uid IN $keep
            OPTIONAL MATCH (s)-[:SUBJECT]->()-[r]->() WHERE r.statement = s.uid
            DELETE r
            WITH DISTINCT s
            DETACH DELETE s""", ns=ns, group=STATEMENT_GROUP, keep=keep)
    for prop, items in rows.literals.items():
        uids = sorted({i["uid"] for i in items})
        w.run("replace", f"UNWIND $rows AS u MATCH (n:Resource {{uid: u}}) REMOVE n.`{prop}`", rows=uids)


def refresh(w, rows):
    """Clear the outgoing links and direct relationships of the Statements about to be loaded, so a changed
    subject, object or context doesn't leave its old edge behind."""
    uids = [r["uid"] for r in rows.statements]
    w.run("refresh", """
        UNWIND $rows AS u MATCH (s:Resource {uid: u})
        OPTIONAL MATCH (s)-[:SUBJECT]->()-[r]->() WHERE r.statement = u
        DELETE r""", rows=uids)
    w.run("refresh", f"""
        UNWIND $rows AS u MATCH (s:Resource {{uid: u}})-[l:{STRUCTURAL}]->() DELETE l""", rows=uids)


def write(w, rows):
    resources = list(rows.resources.values())
    w.run("resources", """
        UNWIND $rows AS r MERGE (n:Resource {uid: r.uid})
        SET n.namespace = r.namespace, n.apiVersion = r.apiVersion, n.kind = r.kind, n.name = r.name,
            n.curie = r.curie""", rows=resources)
    by_kind = {}
    for r in resources:
        if LABEL.match(r["kind"]):
            by_kind.setdefault(r["kind"], []).append(r["uid"])
    for kind, uids in sorted(by_kind.items()):
        w.run("labels", f"UNWIND $rows AS u MATCH (n:Resource {{uid: u}}) SET n:`{kind}`", rows=uids)

    sets = ", ".join(f"s.{f} = r.{f}" for f in STATEMENT_FIELDS)
    w.run("statements", f"""
        UNWIND $rows AS r MATCH (s:Resource {{uid: r.uid}}) SET {sets}
        WITH s, r MATCH (subj:Resource {{uid: r.subject_uid}}) MERGE (s)-[:SUBJECT]->(subj)
        WITH s, r OPTIONAL MATCH (p:Resource {{uid: r.predicate_uid}})
        FOREACH (_ IN CASE WHEN p IS NULL THEN [] ELSE [1] END | MERGE (s)-[:PREDICATE]->(p))
        WITH s, r OPTIONAL MATCH (o:Resource {{uid: r.object_uid}})
        FOREACH (_ IN CASE WHEN o IS NULL THEN [] ELSE [1] END | MERGE (s)-[:OBJECT]->(o))
        WITH s, r OPTIONAL MATCH (c:Resource {{uid: r.context_uid}})
        FOREACH (_ IN CASE WHEN c IS NULL THEN [] ELSE [1] END | MERGE (s)-[:CONTEXT]->(c))""",
          rows=rows.statements)

    for rel_type, items in sorted(rows.rels.items()):
        assert REL_TYPE.match(rel_type)
        w.run("rels", f"""
            UNWIND $rows AS r MATCH (a:Resource {{uid: r.start}}), (b:Resource {{uid: r.end}})
            MERGE (a)-[x:`{rel_type}` {{statement: r.statement}}]->(b)
            SET x.namespace = r.namespace, x.context = r.context""", rows=items)

    for prop, items in sorted(rows.literals.items()):
        assert REL_TYPE.match(prop)
        w.run("literals", f"""
            UNWIND $rows AS r MATCH (n:Resource {{uid: r.uid}})
            SET n.`{prop}` = CASE WHEN r.value IN coalesce(n.`{prop}`, []) THEN n.`{prop}`
                                  ELSE coalesce(n.`{prop}`, []) + r.value END""", rows=items)


def main(argv=None):
    args = parse_args(argv)
    started = time.monotonic()
    statements = []
    for src in args.inputs:
        statements.extend(load(src))
    statements = dedupe(statements)
    namespaces = namespaces_of(statements)
    loaded_at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    rows = build_rows(statements, loaded_at)

    if args.dry_run:
        report_counts(rows, namespaces)
    else:
        password = os.environ.get("NEO4J_PASSWORD")
        if not password:
            print("set NEO4J_PASSWORD", file=sys.stderr)
            return 2
        from neo4j import GraphDatabase
        from neo4j.exceptions import AuthError, ServiceUnavailable
        try:
            with GraphDatabase.driver(args.uri, auth=(args.user, password)) as driver:
                driver.verify_connectivity()
                w = Writer(driver, args.database, args.batch)
                schema(w)
                if args.wipe:
                    wipe(w, args.database, args.yes)
                if args.replace:
                    replace(w, rows, namespaces)
                refresh(w, rows)
                write(w, rows)
        except (AuthError, ServiceUnavailable) as e:
            print(f"can't reach Neo4j at {args.uri}: {e.__class__.__name__}", file=sys.stderr)
            return 2
        report_counts(rows, namespaces)
        for (phase, k), v in sorted(w.counts.items()):
            print(f"  {phase:10} {k:22} {v}")

    for st_uid, reason in rows.skipped:
        print(f"no direct relationship for {st_uid}: {reason}", file=sys.stderr)
    print(f"elapsed    {time.monotonic() - started:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
