/**
 * Entry point for the MCP server bundled inside the extension. Spawned by the
 * editor as `node dist/mcp-server.js` with config provided via environment
 * variables (see `mcp-provider.ts`).
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, createCapturableMcpServer, loadConfigFromEnv } from "@capturable/mcp-server";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfigFromEnv(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
  const server = createCapturableMcpServer(config);
  await server.connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
