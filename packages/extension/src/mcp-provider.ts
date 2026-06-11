import path from "node:path";
import * as vscode from "vscode";
import { getApiKey, onDidChangeAuth, requireApiKey } from "./auth.js";
import { getSettings, workspaceRoots } from "./settings.js";

/**
 * Registers the bundled Capturable MCP server with the editor's language-model
 * tooling (`vscode.lm.registerMcpServerDefinitionProvider`). Copilot agent mode
 * discovers the tools automatically; no mcp.json needed.
 *
 * Guarded: forks that don't ship this API (or older VS Code) simply skip
 * registration — the explicit setup commands cover them.
 */
export function registerMcpProvider(context: vscode.ExtensionContext): void {
  const lm = vscode.lm as typeof vscode.lm | undefined;
  if (!lm || typeof lm.registerMcpServerDefinitionProvider !== "function") {
    return;
  }

  const didChangeEmitter = new vscode.EventEmitter<void>();
  context.subscriptions.push(
    onDidChangeAuth(() => didChangeEmitter.fire()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("capturable")) didChangeEmitter.fire();
    }),
    lm.registerMcpServerDefinitionProvider("capturable.mcpProvider", {
      onDidChangeMcpServerDefinitions: didChangeEmitter.event,
      provideMcpServerDefinitions: async () => {
        return [buildDefinition(context, (await getApiKey(context)) ?? "")];
      },
      resolveMcpServerDefinition: async (server: vscode.McpServerDefinition) => {
        const key = await requireApiKey(context);
        if (!key) {
          throw new Error("Capturable: sign in with an API key to use the generation tools.");
        }
        return buildDefinition(context, key, server.label);
      },
    }),
  );
}

function buildDefinition(
  context: vscode.ExtensionContext,
  apiKey: string,
  label = "Capturable",
): vscode.McpStdioServerDefinition {
  const settings = getSettings();
  const roots = workspaceRoots();
  const env: Record<string, string> = {
    CAPTURABLE_API_KEY: apiKey,
    CAPTURABLE_API_BASE_URL: settings.apiBaseUrl,
    CAPTURABLE_OUTPUT_DIR: settings.outputDirectory,
  };
  if (roots.length > 0) {
    env["CAPTURABLE_WORKSPACE_ROOTS"] = roots.join(path.delimiter);
  }
  if (settings.maxCreditsPerJob !== null) {
    env["CAPTURABLE_MAX_CREDITS_PER_JOB"] = String(settings.maxCreditsPerJob);
  }
  const serverPath = context.asAbsolutePath(path.join("dist", "mcp-server.js"));
  const definition = new vscode.McpStdioServerDefinition(label, process.execPath, [serverPath], env);
  if (roots[0]) definition.cwd = vscode.Uri.file(roots[0]);
  return definition;
}
