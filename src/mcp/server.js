import { VERSION } from '../version.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getProfile } from './config.js';
import { Client } from './client.js';
import { CatalogueCache } from './cache.js';
import { Resolver } from './resolve.js';
import { registerPrompts, SERVER_INSTRUCTIONS } from './prompts.js';
import * as terms from './tools/terms.js';
import * as statements from './tools/statements.js';
import * as resources from './tools/resources.js';
import * as sessions from './tools/sessions.js';
import * as write from './tools/write.js';

export { VERSION };
const CONTEXT_INDEX_URI = 'chthonios://context/index.md';

// ctxFor(profileName?) -> {profile, client, cache, resolver}, built once per profile.
export function makeCtxFor(config) {
  const memo = new Map();
  return (name) => {
    const key = name ?? config.profile;
    if (!memo.has(key)) {
      const profile = getProfile(config, key);
      const client = new Client(profile, { timeoutMs: config.timeoutMs, applyBatch: config.applyBatch });
      const cache = new CatalogueCache(client, profile, { cacheDir: config.cacheDir, cacheTtlHours: config.cacheTtlHours });
      memo.set(key, { profile, client, cache, resolver: new Resolver(cache, client) });
    }
    return memo.get(key);
  };
}

// Tool groups; each module exports register(server, ctxFor).
export const TOOL_GROUPS = [terms, statements, resources, write, sessions];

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
  return server;
}
