import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startFake } from './fake-server.js';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'cli.js');

function tmpConfig(t, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-bin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ cacheDir: path.join(dir, 'cache'), ...config }));
  return file;
}

test('bin starts and answers tools/list over stdio', async (t) => {
  const fake = await startFake({});
  t.after(() => fake.close());
  const file = tmpConfig(t, { profiles: { local: { baseUrl: fake.baseUrl, headers: {} } } });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [BIN, 'mcp'],
    env: { ...process.env, CHTHONIOS_MCP_CONFIG: file }, stderr: 'pipe',
  });
  const client = new Client({ name: 'test', version: '0' });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((x) => x.name);
  assert.equal(names.length, 51);
  for (const n of ['search_terms', 'query_statements', 'apply', 'refresh_cache', 'similar_evidence', 'rescore', 'session_actor', 'graph_children', 'save_session_transcript', 'record_graph_event', 'graph_activity', 'find_skills', 'load_skill', 'publish_skill', 'release_skill', 'request_task', 'open_work', 'write_claim', 'write_unit', 'write_statement', 'corpus_work', 'corpus_summary', 'corpus_repairs', 'corpus_report', 'keep_report', 'overrule_verdict', 'corpus_sample', 'answer_sample', 'explain_miss', 'deliver_flow', 'body_requests', 'body_brief', 'choose_body']) assert.ok(names.includes(n), n);
});

test('bin exits 1 naming an unset variable, without printing header values', async (t) => {
  const file = tmpConfig(t, { profiles: { p: { baseUrl: 'http://localhost:1/iac', headers: { Authorization: 'Bearer ${CHTH_TEST_UNSET_TOKEN}' } } } });
  const env = { ...process.env, CHTHONIOS_MCP_CONFIG: file };
  delete env.CHTH_TEST_UNSET_TOKEN;
  const child = spawn(process.execPath, [BIN, 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 1);
  assert.match(err, /CHTH_TEST_UNSET_TOKEN/);
});

test('bin exits 1 on a missing explicit config file', async () => {
  const child = spawn(process.execPath, [BIN, 'mcp', '--config', '/nonexistent/chth.json'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 1);
  assert.match(err, /config file not found/);
});

test('a set header variable never appears in tool results or stderr', async (t) => {
  const fake = await startFake({ htmlErrorFor: () => 502 });
  t.after(() => fake.close());
  const file = tmpConfig(t, { profiles: { p: { baseUrl: fake.baseUrl, headers: { Authorization: 'Bearer ${CHTHONIOS_TOKEN}' } } } });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [BIN, 'mcp'],
    env: { ...process.env, CHTHONIOS_MCP_CONFIG: file, CHTHONIOS_TOKEN: 's3cr3t-value' }, stderr: 'pipe',
  });
  let err = '';
  transport.stderr.on('data', (d) => { err += d; });
  const client = new Client({ name: 'test', version: '0' });
  t.after(() => client.close());
  await client.connect(transport);
  const texts = [];
  for (const [name, args] of [['query_statements', { predicate: 'org:headOf' }], ['config_info', {}], ['get_document', { namespace: 'context', file: 'index.md' }]]) {
    const r = await client.callTool({ name, arguments: args });
    texts.push(r.content.map((c) => c.text).join('\n'));
  }
  assert.ok(texts[0].includes('502'), texts[0]);
  assert.ok(fake.requests.some((r) => r.headers.authorization === 'Bearer s3cr3t-value'), 'the header was sent');
  for (const x of texts) assert.ok(!x.includes('s3cr3t-value'), x);
  assert.ok(!err.includes('s3cr3t-value'), err);
});

test('bin exits 0 with a clean stderr when stdin closes', async (t) => {
  const file = tmpConfig(t, { profiles: { local: { baseUrl: 'http://localhost:1/iac', headers: {} } } });
  const child = spawn(process.execPath, [BIN, 'mcp'], { env: { ...process.env, CHTHONIOS_MCP_CONFIG: file }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.end();
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0);
  assert.doesNotMatch(err, /unsettled/);
});
