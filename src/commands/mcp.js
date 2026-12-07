import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, getProfile } from '../mcp/config.js';
import { createServer } from '../mcp/server.js';

// Logs go to stderr only: stdout carries the MCP protocol.
export async function run(argv) {
  try {
    const config = loadConfig({ argv }); // reads --config / --profile
    getProfile(config); // fail fast on a bad active profile (unset ${VAR}, unknown name)
    const server = createServer({ config });
    const transport = new StdioServerTransport();
    const closed = new Promise((resolve) => {
      transport.onclose = resolve;
      process.stdin.once('end', resolve);
      process.stdin.once('close', resolve);
    });
    await server.connect(transport);
    await closed;
    return 0;
  } catch (e) {
    process.stderr.write(`chthonios-context: ${e.message}\n`);
    return 1;
  }
}
