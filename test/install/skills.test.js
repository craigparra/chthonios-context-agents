import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOOTSTRAP, renderBootstrap, renderSkills, KIT_SKILLS, PREFIX } from '../../src/install/skills.js';

const CLI = 'npx -y @chthonios/context-agents@1.2.3';

test('names are prefixed', () => {
  const out = renderSkills({ cli: CLI });
  assert.deepEqual([...out.keys()], KIT_SKILLS.map((s) => PREFIX + s));
  for (const files of out.values()) {
    assert.match(files.get('SKILL.md'), /^---\nname: chth-ctx-/);
  }
});

test('no placeholders or python remain', () => {
  for (const files of renderSkills({ cli: CLI }).values()) {
    for (const [rel, text] of files) {
      for (const bad of ['{{', '.venv', 'python', 'Python', 'scripts/']) {
        assert.ok(!text.includes(bad), `${rel} contains ${bad}`);
      }
    }
  }
});

test('each skill is named for its folder, and references name skills that ship', () => {
  const out = renderSkills({ cli: CLI });
  for (const [name, files] of out) {
    assert.match(files.get('SKILL.md'), new RegExp(`^name: ${name}$`, 'm'));
    for (const [rel, text] of files) {
      for (const [ref] of text.matchAll(/chth-ctx-[a-z-]+/g)) assert.ok(out.has(ref), `${name}/${rel} names ${ref}`);
    }
  }
});

test('profile prefixes the CLI', () => {
  const text = renderSkills({ cli: CLI, profile: 'shared' }).get('chth-ctx-ingest').get('SKILL.md');
  assert.ok(text.includes('CHTHONIOS_PROFILE=shared npx -y @chthonios/context-agents@1.2.3 terms'));
  assert.ok(!renderSkills({ cli: CLI }).get('chth-ctx-ingest').get('SKILL.md').includes('CHTHONIOS_PROFILE'));
});

test('research ships the shared navigation guide and its cross-references are prefixed', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-research');
  assert.ok(files.has('navigation.md'));
  const skill = files.get('SKILL.md');
  assert.match(skill, /\(navigation\.md\)/);
  for (const other of ['ingest', 'reconcile']) {
    assert.match(skill, new RegExp(`chth-ctx-${other}`));
  }
});

test('the skills find and index corpora with tools the server has', async () => {
  for (const s of ['ingest', 'research']) assert.match(renderSkills({ cli: CLI }).get(PREFIX + s).get('SKILL.md'), /context-bench/);
  const { TOOL_GROUPS } = await import('../../src/mcp/server.js');
  const tools = new Set();
  for (const g of TOOL_GROUPS) g.register({ registerTool: (name) => tools.add(name) }, () => {});
  const out = renderSkills({ cli: CLI });
  for (const [skill, names, rel = 'SKILL.md'] of [['ingest', ['discover', 'index_corpus', 'corpus_report']], ['reconcile', ['index_corpus']], ['research', ['discover']], ['secretary', ['open_work', 'request_task', 'query_statements']], ['secretary', ['discover', 'corpus_report', 'corpus_sample', 'answer_sample', 'write_unit', 'apply'], 'corpus.md']]) {
    for (const name of names) {
      assert.ok(tools.has(name), name);
      assert.ok(out.get(PREFIX + skill).get(rel).includes(`\`${name}\``), `${skill} uses ${name}`);
    }
  }
});

test('the ingest skill says how to repair what a check found', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-ingest');
  const repair = files.get('repair.md');
  assert.match(repair, /^# Repair after a check\n/);
  assert.doesNotMatch(repair, /{{CLI}}/);
  assert.ok(repair.includes(`${CLI} corpus workspace <namespace> <folder>`));
  for (const name of ['corpus_repairs', 'overrule_verdict', 'check-corpus', 'rescore', 'Never write, change or delete a Verdict yourself.']) {
    assert.ok(repair.includes(name), name);
  }
  // Evidence for the old wording must not count for the new one.
  assert.match(repair, /`query_statements`[^.]*`object`/);
  assert.match(repair, /`eval:supports` and `eval:refutes`/);
  assert.match(repair, /delete each one that was about the old wording/);
  // Every item leaves a pass changed, overruled or recorded as a gap, so that the repair ends.
  assert.match(repair, /neither\s+correct\s+nor\s+have\s+overruled\s+gets\s+a\s+`gaps`\s+entry\s+for\s+its\s+unit/);
  // Citing the passage that settles a right claim is a change too, so the claim is judged again.
  assert.match(repair, /cite\s+that\s+unit\s+in\s+the\s+claim's\s+`context`/);
  assert.match(repair, /changed\s+no\s+Statement\s+and\s+no\s+claim's\s+`context`/);
  assert.match(repair, /Never\s+request\s+a\s+check\s+after\s+a\s+pass\s+that\s+changed\s+nothing/);
  // An acceptance of the old wording must not stand for the new one: rescore changes only a candidate or an eval gate.
  assert.match(repair, /call\s+`set_status`\s+with\s+`context:candidate`\s+on\s+each\s+corrected\s+Statement/);
  assert.ok(repair.indexOf('`set_status`') < repair.indexOf('run `rescore`'));
  assert.match(repair, /which\s+corrected\s+Statements\s+a\s+person\s+had\s+accepted/);
  assert.match(repair, /no\s+evidence[^.]*stay\s+candidates/);
  assert.doesNotMatch(repair, /keeps\s+its\s+old\s+gate/);
  // A rebuilt claim loses its modality, and check tests a negated claim only with it.
  assert.match(repair, /`negated`/);
  // A folder from an earlier session is used only when its ledger is the stored one.
  assert.match(repair, /diff -r <folder>\/ledger <ingest folder>\/ledger/);
  // An item that can't be judged is never a reason to ask for a check.
  assert.match(repair, /`over 32 KB`\s+can't\s+be\s+judged[^\n]*read the passage beside its claims, and accept or reject the Statements[^\n]*Never request a check for it/);
  const evals = files.get('eval.md');
  assert.match(evals, /`over 32 KB`: no check can judge it[^\n]*read the passage beside its claims, and accept or reject the Statements/);
  assert.match(evals, /has changed since its check` \|[^\n]*unless `corpus_work` lists the item as `over 32 KB`/);
  const skill = files.get('SKILL.md');
  assert.match(skill, /^description: .*Also use to repair what a check of the corpus found\./m);
  assert.match(skill, /\]\(repair\.md\)/);
});

test('a repair ends only when nothing is left to repair and nothing is unchecked', () => {
  const repair = renderSkills({ cli: CLI }).get('chth-ctx-ingest').get('repair.md');
  assert.match(repair, /finished\s+only\s+when\s+`corpus_repairs`\s+gives\s+no\s+`repair`\s+and\s+`unchecked`\s+is\s+0/);
  assert.match(repair, /`daily limit`[^\n]*report and stop/);
  assert.match(repair, /not\s+counting\s+items\s+`over 32 KB`/);
  assert.match(repair, /`wrong-skip`[^]*take\s+the\s+unit\s+out\s+of\s+`skipped`/);
  assert.match(repair, /Fewer\s+Statements\s+are\s+accepted\s+until\s+the\s+next\s+check/);
});

test('a view is stored as a node with its holder, strength and certainty, and research reports them', () => {
  const out = renderSkills({ cli: CLI });
  const patterns = out.get('chth-ctx-ingest').get('patterns.md');
  const rows = [...patterns.slice(patterns.indexOf('## Rules and views')).matchAll(/^\| (A rule|Advice|A conditional|A possibility|A prediction|An opinion|Reported words|A fact) \|/gm)].map((m) => m[1]);
  assert.deepEqual(rows, ['A rule', 'Advice', 'A conditional', 'A possibility', 'A prediction', 'An opinion', 'Reported words', 'A fact']);
  assert.match(patterns, /Never add the plain triple/);
  assert.match(patterns, /cites in `context` the unit that names its holder/);
  assert.match(patterns, /`MUST` with no "not" or other part: a \[requirement\]/);
  for (const words of ['is required to', 'may not" that forbids', 'is prohibited', 'recommended', 'optional', 'Need not', 'labelled "not required"', 'will" that binds']) assert.ok(patterns.includes(words), words);
  assert.match(patterns, /"Publishers should not control readers" \| Advice \|[^\n]*`bcp14:SHOULD_NOT`/);
  assert.match(patterns, /labelled "the author of <title>"/);
  assert.doesNotMatch(patterns, /make no attribution Statement/);
  for (const rel of ['SKILL.md', 'patterns.md']) assert.match(out.get('chth-ctx-ingest').get(rel), /#rules-and-views\)/);
  const research = out.get('chth-ctx-research').get('SKILL.md');
  for (const part of ['`dcterms:creator`', '`prov:wasAttributedTo`', 'strength', 'certainty', '`rdf:subject`', '`owl:sourceIndividual`']) assert.ok(research.includes(part), part);
});

test('the ingest skill says how to improve the method, what it may not change, and that a person releases', () => {
  const out = renderSkills({ cli: CLI });
  const files = out.get('chth-ctx-ingest');
  const improve = files.get('improve.md');
  assert.doesNotMatch(improve, /{{CLI}}/);
  assert.ok(improve.includes(`${CLI} corpus cases <namespace> --out <folder> --developing <member>`));
  for (const part of ['`explain_miss`', 'the splitter, the sampling rule', 'A person releases', 'node measure/corpus-damage.ts --live', '`CHTHONIOS_AGENT_PROFILES`', 'context-bench-library-lending-r1', "`expected/<id>.json`", 'at least one document',
    'With no held-out document, the comparison proves nothing about other documents', 'no kind gets worse']) assert.ok(improve.includes(part), part);
  assert.match(files.get('SKILL.md'), /\[improve\.md\]\(improve\.md\)/);
  assert.match(out.get('chth-ctx-secretary').get('corpus.md'), /`chth-ctx-ingest` and follow its `improve\.md`/);
});

test('the secretary keeps what it knows of a corpus in its own file', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-secretary');
  const skill = files.get('SKILL.md');
  assert.match(files.get('corpus.md'), /^# A corpus\n[^]*\n## How is a corpus\?\n[^]*\n## Checking passages with the user\n/);
  // One line says when to read it, and the description still brings the user's question here.
  assert.equal(skill.split('\n').filter((line) => line.includes('](corpus.md)')).length, 1);
  assert.match(skill, /^description: .*how a corpus is, to check some of its passages/m);
  assert.doesNotMatch(skill, /corpus_|answer_sample|write_unit|claim|verdict/i);
});

test('the secretary passes over an unsure passage, and never takes a wrong Statement for a missing one', () => {
  const text = renderSkills({ cli: CLI }).get('chth-ctx-secretary').get('corpus.md');
  assert.match(text, /`count` at 5 plus the number of unsure ones/);
  assert.match(text, /When it gives only those, stop/);
  assert.match(text, /Statement is wrong[^\n]*never put it in `missing`/);
});

test('an ingest records what made its ledgers, and leaves its sample to a person', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-ingest');
  const skill = files.get('SKILL.md');
  assert.match(skill, /--ledger ledger --made-by "<model>; <version>"/);
  for (const rel of ['eval.md', 'repair.md']) assert.match(files.get(rel), /Phase 7 check with `--ledger`(,| and) `--made-by`/);
  assert.match(skill, /`corpus_report` with `keep: true`/);
  assert.match(skill, /Never answer a passage of your own ingest/);
  assert.match(skill, /at most 117 characters/);
  const secretary = renderSkills({ cli: CLI }).get('chth-ctx-secretary').get('corpus.md');
  assert.match(secretary, /Ask "Is anything missing\?"/);
  assert.match(secretary, /Never answer for the user, suggest the answer or put several passages in one question/);
});

test('the ingest skill uploads the ledger before the evidence, and requests a check for what the checks hold back', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-ingest');
  // Evidence scored before a ledger has its claim is accepted, and keeps that without a check.
  const inOrder = (text, ...parts) => {
    const at = parts.map((p) => text.indexOf(p));
    assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), `${parts} at ${at}`);
  };
  const evalPage = files.get('eval.md');
  const skill = files.get('SKILL.md');
  const evalRound = skill.slice(skill.indexOf('#### Eval mode'), skill.indexOf('#### Full ontologist review'));
  inOrder(evalRound, 'apply checked new candidates', '[upload the ledger]', 'then apply evidence');
  inOrder(evalPage, '[upload the ledger]', 'then apply the Evidence resources');
  inOrder(files.get('repair.md'), 'upload the new ledger', 'link that Evidence to the new name', 'its evidence as [eval.md]', 'run `rescore`');
  // Eval's own words for each reason, and what to do.
  for (const reason of ['Held back by the checks: ', 'has not been checked', 'was found <answer>', 'has changed since its check', 'is a gap', "the checks couldn't be read", "its check can't be found"]) {
    assert.ok(evalPage.includes(reason), reason);
  }
  assert.match(evalPage, /`request_task` for `check-corpus` once/);
  for (const [rel, anchor] of [['SKILL.md', 'the-ledger-goes-up-first'], ['SKILL.md', 'held-back-by-the-checks'], ['SKILL.md', 'request-a-check'], ['repair.md', 'held-back-by-the-checks'], ['repair.md', 'request-a-check']]) {
    assert.ok(files.get(rel).includes(`(eval.md#${anchor})`), `${rel} links ${anchor}`);
  }
  assert.match(evalPage, /^## The ledger goes up first$/m);
  assert.match(evalPage, /^## Held back by the checks$/m);
  assert.match(evalPage, /^## Request a check$/m);
});

test('the bootstrap routes tasks to the packaged skills and renders the pinned CLI', () => {
  assert.equal(BOOTSTRAP, 'skills');
  const out = renderBootstrap({ cli: CLI, profile: 'shared' });
  assert.deepEqual([...out.keys()], ['chth-ctx-skills']);
  const text = out.get('chth-ctx-skills').get('SKILL.md');
  assert.match(text, /^---\nname: chth-ctx-skills\ndescription: /);
  for (const name of renderSkills({ cli: CLI }).keys()) assert.ok(text.includes(name), name);
  for (const field of ['find_skills', 'load_skill', 'requires', 'warnings', 'execution.kit', 'editDir', 'publish_skill', 'revises', 'dryRun', 'release_skill']) {
    assert.ok(text.includes(field), field);
  }
  assert.ok(text.includes(`CHTHONIOS_PROFILE=shared ${CLI}`));
  assert.doesNotMatch(text, /{{/);
});
