import path from "node:path";

export interface ServerConfig {
  /** Capturable API key (`aicl_...`), sent as `X-Api-Key`. */
  apiKey: string;
  /** API origin, e.g. https://api.capturable.ai */
  apiBaseUrl: string;
  /** Absolute directories the server may read input files from / write outputs to. */
  workspaceRoots: string[];
  /** Output directory for downloaded assets, relative to the first workspace root. */
  outputDir: string;
  /** Optional client-side cap: refuse to enqueue a job whose estimate exceeds this. */
  maxCreditsPerJob: number | null;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const DEFAULT_API_BASE_URL = "https://api.capturable.ai";
export const DEFAULT_OUTPUT_DIR = path.join("capturable", "outputs");

/**
 * Load config from environment variables:
 * - CAPTURABLE_API_KEY            (required)
 * - CAPTURABLE_API_BASE_URL       (default https://api.capturable.ai)
 * - CAPTURABLE_WORKSPACE_ROOTS    (path.delimiter-separated; default process.cwd())
 * - CAPTURABLE_OUTPUT_DIR         (default capturable/outputs)
 * - CAPTURABLE_MAX_CREDITS_PER_JOB (optional positive integer)
 */
export function loadConfigFromEnv(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): ServerConfig {
  const apiKey = env["CAPTURABLE_API_KEY"]?.trim();
  if (!apiKey) {
    throw new ConfigError(
      "CAPTURABLE_API_KEY is not set. Create an API key at https://capturable.ai/settings/api-keys and export it.",
    );
  }

  const apiBaseUrl = (env["CAPTURABLE_API_BASE_URL"]?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
  try {
    const parsed = new URL(apiBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("not http(s)");
    }
  } catch {
    throw new ConfigError(`CAPTURABLE_API_BASE_URL is not a valid http(s) URL: ${apiBaseUrl}`);
  }

  const rootsRaw = env["CAPTURABLE_WORKSPACE_ROOTS"]?.trim();
  const workspaceRoots = (rootsRaw ? rootsRaw.split(path.delimiter) : [cwd])
    .map((r) => r.trim())
    .filter((r) => r.length > 0)
    .map((r) => path.resolve(r));
  if (workspaceRoots.length === 0) {
    throw new ConfigError("CAPTURABLE_WORKSPACE_ROOTS resolved to an empty list.");
  }

  const outputDir = env["CAPTURABLE_OUTPUT_DIR"]?.trim() || DEFAULT_OUTPUT_DIR;
  if (path.isAbsolute(outputDir)) {
    throw new ConfigError("CAPTURABLE_OUTPUT_DIR must be a relative path inside the workspace.");
  }

  let maxCreditsPerJob: number | null = null;
  const maxRaw = env["CAPTURABLE_MAX_CREDITS_PER_JOB"]?.trim();
  if (maxRaw) {
    const parsed = Number(maxRaw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new ConfigError("CAPTURABLE_MAX_CREDITS_PER_JOB must be a positive number.");
    }
    maxCreditsPerJob = Math.floor(parsed);
  }

  return { apiKey, apiBaseUrl, workspaceRoots, outputDir, maxCreditsPerJob };
}
