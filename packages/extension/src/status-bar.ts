import * as vscode from "vscode";
import { CapturableApiClient } from "@capturable/mcp-server";
import { getApiKey, onDidChangeAuth, buildClient } from "./auth.js";
import { getSettings } from "./settings.js";

export function registerStatusBar(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  item.name = "Capturable Credits";
  item.command = "capturable.checkBalance";
  context.subscriptions.push(item);

  const refresh = async (): Promise<void> => {
    const key = await getApiKey(context);
    if (!key) {
      item.text = "$(sparkle) Capturable: Sign in";
      item.tooltip = "Connect your Capturable account";
      item.command = "capturable.signIn";
      item.show();
      return;
    }
    item.command = "capturable.checkBalance";
    try {
      const client = new CapturableApiClient({ apiKey: key, baseUrl: getSettings().apiBaseUrl });
      const balance = await client.getCreditBalance();
      item.text = `$(sparkle) ${balance.availableCredits.toLocaleString()} credits`;
      item.tooltip = `Capturable — ${balance.availableCredits.toLocaleString()} credits available (click to refresh)`;
    } catch {
      item.text = "$(sparkle) Capturable";
      item.tooltip = "Could not load credit balance (click to retry)";
    }
    item.show();
  };

  context.subscriptions.push(
    onDidChangeAuth(() => void refresh()),
    vscode.commands.registerCommand("capturable.checkBalance", async () => {
      const client = await buildClient(context);
      if (!client) return;
      try {
        const balance = await client.getCreditBalance();
        void vscode.window.showInformationMessage(
          `Capturable: ${balance.availableCredits.toLocaleString()} credits available ` +
            `(${balance.reservedCredits.toLocaleString()} reserved).`,
        );
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Capturable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      await refresh();
    }),
  );

  void refresh();
}
