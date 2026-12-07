import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client, ChthoniosError } from '../../src/mcp/client.js';
import { fetchAll } from '../../src/tools/load.js';

// A server that answers every GET with one Statement, records request headers, and redirects /redir/<to> to a Location.
async function listen(onRequest) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    if (onRequest?.(req, res)) return;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ kind: 'ResourceList', metadata: { count: 1 }, spec: { items: [
      { apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace: 'n', name: 's' }, spec: {} }] } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
const client = (baseUrl) => new Client({ baseUrl, headers: { 'x-api-key': 'k' } }, { timeoutMs: 5000 });

test('fetchAll: a URL under the base carries the profile headers', async () => {
  const a = await listen();
  try {
    assert.equal((await fetchAll(`${a.url}/iac/namespaces/n/Statement`, client(`${a.url}/iac`))).length, 1);
    assert.equal(a.requests[0].headers['x-api-key'], 'k');
  } finally { await a.close(); }
});

test('fetchAll: another origin and a sibling path get no headers', async () => {
  const a = await listen(); const b = await listen();
  try {
    const c = client(`${a.url}/iac`);
    await fetchAll(`${b.url}/iac/namespaces/n/Statement`, c);
    assert.equal(b.requests[0].headers['x-api-key'], undefined);
    await fetchAll(`${a.url}/iac-evil/namespaces/n/Statement`, c);
    assert.equal(a.requests[0].url.startsWith('/iac-evil/'), true);
    assert.equal(a.requests[0].headers['x-api-key'], undefined);
  } finally { await a.close(); await b.close(); }
});

test('redirect off-origin is blocked and never sent the header; in-base redirect is followed', async () => {
  const other = await listen();
  const a = await listen((req, res) => {
    if (req.url.startsWith('/iac/off')) { res.writeHead(302, { location: `${other.url}/iac/x` }); res.end(); return true; }
    if (req.url.startsWith('/iac/sibling')) { res.writeHead(302, { location: '/iac-evil/x' }); res.end(); return true; }
    if (req.url.startsWith('/iac/hop')) { res.writeHead(302, { location: '/iac/final' }); res.end(); return true; }
    return false;
  });
  try {
    const c = client(`${a.url}/iac`);
    await assert.rejects(c.get('/off'), (e) => e instanceof ChthoniosError && e.message.includes(`${other.url}/iac/x`));
    assert.equal(other.requests.length, 0);
    await assert.rejects(c.get('/sibling'), /blocked/);
    const ok = await c.get('/hop');
    assert.equal(ok.kind, 'ResourceList');
    assert.equal(a.requests.at(-1).url, '/iac/final');
    assert.equal(a.requests.at(-1).headers['x-api-key'], 'k');
  } finally { await a.close(); await other.close(); }
});
