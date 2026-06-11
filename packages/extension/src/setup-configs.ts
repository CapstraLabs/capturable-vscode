/**
 * Pure helpers that write the Capturable MCP server into agent config files
 * (`.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor). Kept free of
 * any `vscode` imports so they are unit-testable.
 */

export interface McpServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export class ConfigMergeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigMergeError";
  }
}

export const CAPTURABLE_SERVER_NAME = "capturable";

/**
 * Build the server entry. The API key is intentionally written as a
 * `${CAPTURABLE_API_KEY}` env reference — never the raw secret — because these
 * files are typically committed. The extension injects the variable into the
 * integrated terminal; outside VS Code users export it themselves.
 */
export function buildServerEntry(input: {
  serverScriptPath: string;
  apiBaseUrl: string;
  outputDir: string;
  maxCreditsPerJob: number | null;
}): McpServerEntry {
  const env: Record<string, string> = {
    CAPTURABLE_API_KEY: "${CAPTURABLE_API_KEY}",
    CAPTURABLE_API_BASE_URL: input.apiBaseUrl,
    CAPTURABLE_OUTPUT_DIR: input.outputDir,
  };
  if (input.maxCreditsPerJob !== null) {
    env["CAPTURABLE_MAX_CREDITS_PER_JOB"] = String(input.maxCreditsPerJob);
  }
  return { command: "node", args: [input.serverScriptPath], env };
}

/**
 * Merge the Capturable entry into an `mcpServers`-style JSON document
 * (the format shared by Claude Code's `.mcp.json` and Cursor's `.cursor/mcp.json`).
 * Existing unrelated servers are preserved; an existing capturable entry is replaced.
 */
export function mergeMcpServersJson(existingContent: string | null, entry: McpServerEntry): string {
  let root: Record<string, unknown> = {};
  if (existingContent && existingContent.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingContent);
    } catch {
      throw new ConfigMergeError("The existing config file is not valid JSON. Fix or remove it, then retry.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new ConfigMergeError("The existing config file must contain a JSON object at the top level.");
    }
    root = parsed as Record<string, unknown>;
  }

  const serversRaw = root["mcpServers"];
  const servers: Record<string, unknown> =
    typeof serversRaw === "object" && serversRaw !== null && !Array.isArray(serversRaw)
      ? (serversRaw as Record<string, unknown>)
      : {};

  servers[CAPTURABLE_SERVER_NAME] = {
    command: entry.command,
    args: entry.args,
    env: entry.env,
  };
  root["mcpServers"] = servers;
  return `${JSON.stringify(root, null, 2)}\n`;
}
