#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, getProfile } from '../src/config.js';
import { createServer } from '../src/server.js';

// Logs go to stderr only: stdout carries the MCP protocol.
try {
  const config = loadConfig(); // reads --config / --profile from argv
  getProfile(config); // fail fast on a bad active profile (unset ${VAR}, unknown name)
  const server = createServer({ config });
  await server.connect(new StdioServerTransport());
} catch (e) {
  process.stderr.write(`chthonios-mcp: ${e.message}\n`);
  process.exit(1);
}
