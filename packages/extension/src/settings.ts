import * as vscode from "vscode";

export const DASHBOARD_URL = "https://capturable.ai";
export const API_KEYS_URL = "https://capturable.ai/settings/api-keys";
export const SIGNUP_URL = "https://capturable.ai/signup?utm_source=vscode";

export interface CapturableSettings {
  apiBaseUrl: string;
  outputDirectory: string;
  maxCreditsPerJob: number | null;
}

export function getSettings(): CapturableSettings {
  const config = vscode.workspace.getConfiguration("capturable");
  const apiBaseUrl = (config.get<string>("apiBaseUrl") ?? "https://api.capturable.ai").replace(/\/+$/, "");
  const outputDirectory = config.get<string>("outputDirectory") ?? "capturable/outputs";
  const maxRaw = config.get<number | null>("maxCreditsPerJob");
  const maxCreditsPerJob = typeof maxRaw === "number" && maxRaw > 0 ? Math.floor(maxRaw) : null;
  return { apiBaseUrl, outputDirectory, maxCreditsPerJob };
}

export function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
}
