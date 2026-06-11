import fs from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import { requireApiKey } from "./auth.js";
import { buildServerEntry, ConfigMergeError, mergeMcpServersJson } from "./setup-configs.js";
import { getSettings } from "./settings.js";

async function writeAgentConfig(
  context: vscode.ExtensionContext,
  relativeConfigPath: string,
  agentName: string,
): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    void vscode.window.showErrorMessage("Open a folder first — the config is written to the workspace root.");
    return;
  }
  const key = await requireApiKey(context);
  if (!key) return;

  const settings = getSettings();
  const entry = buildServerEntry({
    serverScriptPath: context.asAbsolutePath(path.join("dist", "mcp-server.js")),
    apiBaseUrl: settings.apiBaseUrl,
    outputDir: settings.outputDirectory,
    maxCreditsPerJob: settings.maxCreditsPerJob,
  });

  const configPath = path.join(folder.uri.fsPath, relativeConfigPath);
  let existing: string | null = null;
  try {
    existing = await fs.readFile(configPath, "utf8");
  } catch {
    existing = null;
  }

  let merged: string;
  try {
    merged = mergeMcpServersJson(existing, entry);
  } catch (err) {
    if (err instanceof ConfigMergeError) {
      void vscode.window.showErrorMessage(`${relativeConfigPath}: ${err.message}`);
      return;
    }
    throw err;
  }

  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, merged, "utf8");

  const open = await vscode.window.showInformationMessage(
    `Capturable MCP server added to ${relativeConfigPath}. ${agentName} will pick it up on next start. ` +
      "The file references ${CAPTURABLE_API_KEY} — terminals opened in VS Code already have it set.",
    "Open File",
  );
  if (open === "Open File") {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(configPath));
  }
}

export function registerSetupCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("capturable.setupClaudeCode", () =>
      writeAgentConfig(context, ".mcp.json", "Claude Code"),
    ),
    vscode.commands.registerCommand("capturable.setupCursor", () =>
      writeAgentConfig(context, path.join(".cursor", "mcp.json"), "Cursor"),
    ),
  );
}
