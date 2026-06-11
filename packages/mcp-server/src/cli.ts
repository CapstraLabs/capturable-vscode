#!/usr/bin/env node
/**
 * Stdio CLI entry for the Capturable MCP server:
 *   CAPTURABLE_API_KEY=aicl_... npx @capturable/mcp-server
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, loadConfigFromEnv } from "./config.js";
import { createCapturableMcpServer } from "./server.js";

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
