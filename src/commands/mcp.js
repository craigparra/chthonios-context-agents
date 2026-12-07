import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, getProfile } from '../mcp/config.js';
import { createServer } from '../mcp/server.js';

// Logs go to stderr only: stdout carries the MCP protocol.
export async function run(argv) {
  try {
    const config = loadConfig({ argv }); // reads --config / --profile
    getProfile(config); // fail fast on a bad active profile (unset ${VAR}, unknown name)
    const server = createServer({ config });
    await server.connect(new StdioServerTransport());
  } catch (e) {
    process.stderr.write(`chthonios-context: ${e.message}\n`);
    return 1;
  }
  return new Promise(() => {}); // serve until stdin closes (the transport exits the process)
}
