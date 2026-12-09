import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function corpus(t, files) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(cwd, name), text);
  return (entry) =>
    spawnSync(process.execPath, [path.resolve(import.meta.dirname, '../../bin/cli.js'), 'extract', entry], {
      cwd,
      encoding: 'utf8',
    });
}

test('OpenAPI follows escaped local pointers and recursive schemas, preserving inherited parameter overrides', (t) => {
  const extract = corpus(t, {
    'api.yml': `openapi: 3.0.4
paths:
  /tree:
    parameters: [{in: query, name: depth, schema: {type: string}}]
    get:
      parameters: [{in: query, name: depth, schema: {type: integer}}]
      responses:
        '200':
          content:
            application/json:
              schema: {$ref: 'tree.json#/a~1b'}
`,
    'tree.json': JSON.stringify({
      'a/b': { type: 'object', nullable: true, properties: { child: { $ref: '#/a~1b' } } },
    }),
  });
  const result = extract('api.yml');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { operations, schemas, references } = JSON.parse(result.stdout);
  assert.equal(operations[0].messages.length, 2);
  assert.equal(schemas.find((s) => s.location === operations[0].messages[0].schema).type, 'integer');
  assert.equal(references.filter((r) => r.target === 'tree.json#/a~1b').length, 2);
  assert.equal(schemas.find((s) => s.location === 'tree.json#/a~1b').nullable, true);
});

test('missing local schema returns partial inventory with original reference and failure status', (t) => {
  const extract = corpus(t, {
    'api.yml': "openapi: 3.1.0\ncomponents: {schemas: {Order: {$ref: 'missing.yaml#/Order'}}}",
  });
  const result = extract('api.yml');
  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).diagnostics[0], /missing.yaml/);
});

test('WSDL binds parts by expanded name, resolves imported XSD, and records SAWSDL evidence', (t) => {
  const extract = corpus(t, {
    'api.wsdl': `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:a="urn:api" xmlns:d="urn:data" targetNamespace="urn:api">
    <types><x:schema><x:import namespace="urn:data" schemaLocation="data.xsd"/></x:schema></types>
    <message name="M"><part name="p" type="d:Id"/></message>
    <portType name="I"><operation name="Submit"><input message="a:M"/></operation></portType>
    <binding name="B" type="a:I"><s:binding style="rpc"/><operation name="Submit"><input><s:body use="encoded" parts="p"/></input></operation></binding>
    </definitions>`,
    'data.xsd': `<schema xmlns="http://www.w3.org/2001/XMLSchema" xmlns:sa="http://www.w3.org/ns/sawsdl" targetNamespace="urn:data"><simpleType name="Id" sa:modelReference="urn:concept:id"><restriction base="string"/></simpleType></schema>`,
  });
  const result = extract('api.wsdl');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { bindings, messages, schemas, annotations } = JSON.parse(result.stdout);
  const use = bindings[0].operations[0].uses[0];
  assert.equal(use.use, 'encoded');
  assert.deepEqual(use.partLocations, [messages[0].parts[0].location]);
  assert.equal(messages[0].parts[0].typeLocation, schemas[0].location);
  assert.deepEqual(annotations[0].values, ['urn:concept:id']);
});
