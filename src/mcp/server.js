import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../version.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getProfile } from './config.js';
import { Client } from './client.js';
import { CatalogueCache } from './cache.js';
import { Resolver } from './resolve.js';
import { cliCommand } from '../kit/files.js';
import { Kit } from '../kit/kit.js';
import { KitStore } from '../kit/store.js';
import { registerPrompts, SERVER_INSTRUCTIONS } from './prompts.js';
import * as terms from './tools/terms.js';
import * as statements from './tools/statements.js';
import * as resources from './tools/resources.js';
import * as sessions from './tools/sessions.js';
import * as requests from './tools/requests.js';
import * as write from './tools/write.js';
import * as discovery from './tools/discovery.js';
import * as kitTools from './tools/kit.js';
import * as corpus from './tools/corpus.js';
import * as misses from './tools/misses.js';
import * as update from './tools/update.js';
import * as flow from './tools/flow.js';

export { VERSION };
const CONTEXT_INDEX_URI = 'chthonios://context/index.md';
const DISCOVER_URI = 'chthonios://context/DISCOVER.md';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// ctxFor(profileName?) -> {profile, client, cache, resolver, command, kitStore, kit}, built once per profile.
export function makeCtxFor(config) {
  const memo = new Map();
  return (name) => {
    const key = name ?? config.profile;
    if (!memo.has(key)) {
      const profile = getProfile(config, key);
      const client = new Client(profile, { timeoutMs: config.timeoutMs, applyBatch: config.applyBatch });
      const cache = new CatalogueCache(client, profile, { cacheDir: config.cacheDir, cacheTtlHours: config.cacheTtlHours });
      // The rendered CLI may run with the server's environment or with the file defaults alone.
      const fromFile = config.defaultProfile ?? config.profile;
      const inherited = config.env?.CHTHONIOS_PROFILE ?? fromFile;
      const command = cliCommand({ root: ROOT, profile: key, defaultProfile: inherited === fromFile ? fromFile : undefined });
      const kitStore = new KitStore(client, { cacheDir: config.cacheDir, command: cliCommand({ root: ROOT }) });
      const kit = new Kit({ store: kitStore, profile, dir: path.join(cache.dir(), 'kit'), command });
      memo.set(key, { profile, client, cache, resolver: new Resolver(cache, client), command, kitStore, kit, kitCheckMs: config.kitCheckMs });
    }
    return memo.get(key);
  };
}

// Tool groups; each module exports register(server, ctxFor).
export const TOOL_GROUPS = [discovery, terms, statements, resources, write, sessions, requests, corpus, misses, update, flow, kitTools];

export function createServer({ config, ctxFor = makeCtxFor(config) }) {
  const server = new McpServer({ name: 'chthonios-context', version: VERSION }, { instructions: SERVER_INSTRUCTIONS });
  for (const group of TOOL_GROUPS) group.register(server, ctxFor);
  registerPrompts(server);
  server.registerResource('context-index', CONTEXT_INDEX_URI, {
    title: 'chthonios context base overview',
    description: 'The reader-facing overview of the context base: kinds, references, Statements, curation status, the apiVersion collision and access paths (/documents/context/index.md on the active profile\'s server).',
    mimeType: 'text/markdown',
  }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await ctxFor().client.getText('/documents/context/index.md') }],
  }));
  server.registerResource('context-discover', DISCOVER_URI, {
    title: 'What this server knows',
    description: 'The entry point to a chthonios server: its vocabularies and every ingested corpus, with what each covers and where it sits (/documents/context/DISCOVER.md on the active profile\'s server). Missing until the first corpus is indexed; the discover tool works without it.',
    mimeType: 'text/markdown',
  }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await ctxFor().client.getText('/documents/context/DISCOVER.md') }],
  }));
  return server;
}
