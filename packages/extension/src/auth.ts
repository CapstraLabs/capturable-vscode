import * as vscode from "vscode";
import { CapturableApiClient, CapturableApiError } from "@capturable/mcp-server";
import { API_KEYS_URL, SIGNUP_URL, getSettings } from "./settings.js";

const SECRET_KEY = "capturable.apiKey";

const onDidChangeAuthEmitter = new vscode.EventEmitter<void>();
/** Fires when the stored API key changes (sign in / sign out). */
export const onDidChangeAuth = onDidChangeAuthEmitter.event;

export async function getApiKey(context: vscode.ExtensionContext): Promise<string | undefined> {
  return context.secrets.get(SECRET_KEY);
}

/**
 * Returns the stored key, or walks the user through sign-in. Returns undefined
 * if the user cancels.
 */
export async function requireApiKey(context: vscode.ExtensionContext): Promise<string | undefined> {
  const existing = await getApiKey(context);
  if (existing) return existing;
  const choice = await vscode.window.showInformationMessage(
    "Connect your Capturable account to generate images and videos.",
    "Sign In",
  );
  if (choice !== "Sign In") return undefined;
  return signIn(context);
}

export async function signIn(context: vscode.ExtensionContext): Promise<string | undefined> {
  const open = await vscode.window.showInformationMessage(
    "Create an API key in the Capturable dashboard, then paste it here. Free accounts generate with the flagship Capturable Gen 2 models; paid plans unlock every model.",
    "Open Dashboard",
    "Create Free Account",
    "I Have a Key",
  );
  if (open === "Open Dashboard") {
    await vscode.env.openExternal(vscode.Uri.parse(API_KEYS_URL));
  } else if (open === "Create Free Account") {
    await vscode.env.openExternal(vscode.Uri.parse(SIGNUP_URL));
  } else if (open === undefined) {
    return undefined;
  }

  const key = await vscode.window.showInputBox({
    title: "Capturable API Key",
    prompt: "Paste your Capturable API key (aicl_…)",
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim().length < 8 ? "That doesn't look like an API key." : undefined),
  });
  if (!key) return undefined;

  const trimmed = key.trim();
  const settings = getSettings();
  const client = new CapturableApiClient({ apiKey: trimmed, baseUrl: settings.apiBaseUrl });
  try {
    const balance = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Verifying Capturable API key…" },
      () => client.getCreditBalance(),
    );
    await context.secrets.store(SECRET_KEY, trimmed);
    applyTerminalEnv(context, trimmed);
    onDidChangeAuthEmitter.fire();
    void vscode.window.showInformationMessage(
      `Connected to Capturable — ${balance.availableCredits.toLocaleString()} credits available.`,
    );
    return trimmed;
  } catch (err) {
    const message =
      err instanceof CapturableApiError
        ? err.code === "plan_upgrade_required"
          ? "This account cannot use the API (read-only archive tier). Reactivate your account at capturable.ai, or create a free account — free accounts include Capturable Gen 2 access."
          : `Capturable rejected the key (${err.code}): ${err.message}`
        : `Could not reach the Capturable API: ${err instanceof Error ? err.message : String(err)}`;
    void vscode.window.showErrorMessage(message);
    return undefined;
  }
}

export async function signOut(context: vscode.ExtensionContext): Promise<void> {
  await context.secrets.delete(SECRET_KEY);
  context.environmentVariableCollection.delete("CAPTURABLE_API_KEY");
  onDidChangeAuthEmitter.fire();
  void vscode.window.showInformationMessage("Signed out of Capturable.");
}

/**
 * Inject the key into the integrated terminal environment so CLI agents
 * launched from VS Code (Claude Code, Cursor CLI) inherit it and `${CAPTURABLE_API_KEY}`
 * references in .mcp.json resolve without the user exporting anything.
 */
export function applyTerminalEnv(context: vscode.ExtensionContext, apiKey: string): void {
  context.environmentVariableCollection.description = "Capturable API credentials for terminal-based AI agents";
  context.environmentVariableCollection.replace("CAPTURABLE_API_KEY", apiKey);
}

export async function buildClient(context: vscode.ExtensionContext): Promise<CapturableApiClient | undefined> {
  const key = await requireApiKey(context);
  if (!key) return undefined;
  return new CapturableApiClient({ apiKey: key, baseUrl: getSettings().apiBaseUrl });
}
