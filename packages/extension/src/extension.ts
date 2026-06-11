import * as vscode from "vscode";
import { applyTerminalEnv, getApiKey, signIn, signOut } from "./auth.js";
import { registerCommands } from "./commands.js";
import { JobsStore, JobsTreeProvider } from "./jobs.js";
import { registerMcpProvider } from "./mcp-provider.js";
import { registerSetupCommands } from "./setup-commands.js";
import { registerStatusBar } from "./status-bar.js";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Auth commands.
  context.subscriptions.push(
    vscode.commands.registerCommand("capturable.signIn", () => signIn(context)),
    vscode.commands.registerCommand("capturable.signOut", () => signOut(context)),
  );

  // Make the key available to terminal-based agents (Claude Code, etc.).
  const existingKey = await getApiKey(context);
  if (existingKey) {
    applyTerminalEnv(context, existingKey);
  }

  // MCP server for Copilot agent mode (and any host supporting the LM API).
  registerMcpProvider(context);

  // Native UX: jobs view, status bar, generation commands, agent setup.
  const store = new JobsStore(context.workspaceState);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("capturable.jobs", new JobsTreeProvider(store)),
  );
  registerCommands(context, store);
  registerSetupCommands(context);
  registerStatusBar(context);
}

export function deactivate(): void {
  // Nothing to clean up — subscriptions are disposed by the host.
}
