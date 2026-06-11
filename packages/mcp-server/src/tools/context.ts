import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CapturableApiClient, CapturableApiError } from "../api-client.js";
import type { ServerConfig } from "../config.js";
import { FileAccessError } from "../files.js";

export interface ToolContext {
  client: CapturableApiClient;
  config: ServerConfig;
  /** Returns the explicit projectId, or lazily creates one shared session project. */
  ensureProjectId(explicit?: string): Promise<string>;
}

export function createToolContext(client: CapturableApiClient, config: ServerConfig): ToolContext {
  let sessionProjectId: string | null = null;
  return {
    client,
    config,
    async ensureProjectId(explicit?: string): Promise<string> {
      if (explicit) return explicit;
      if (sessionProjectId) return sessionProjectId;
      const project = await client.createProject("Editor Assets (MCP)");
      sessionProjectId = project.projectId;
      return sessionProjectId;
    },
  };
}

export function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function errorResult(err: unknown): CallToolResult {
  let message: string;
  if (err instanceof CapturableApiError) {
    message = `Capturable API error (${err.statusCode} ${err.code}): ${err.message}`;
    if (err.code === "plan_upgrade_required" || err.code === "plan_provider_tier_not_allowed") {
      message +=
        " Free accounts generate with the Capturable Gen 2 models (provider capturable-gen2); " +
        "call capturable_list_models to see what your plan includes, or upgrade at " +
        "https://capturable.ai/settings/billing to unlock every model.";
    }
  } else if (err instanceof FileAccessError) {
    message = err.message;
  } else {
    message = err instanceof Error ? err.message : String(err);
  }
  return { isError: true, content: [{ type: "text", text: message }] };
}

/** Enforce the optional client-side credit cap before enqueueing a job. */
export function assertWithinCreditCap(config: ServerConfig, estimatedCredits: number): void {
  if (config.maxCreditsPerJob !== null && estimatedCredits > config.maxCreditsPerJob) {
    throw new Error(
      `This job is estimated at ${estimatedCredits} credits, which exceeds the configured cap of ` +
        `${config.maxCreditsPerJob} credits per job (CAPTURABLE_MAX_CREDITS_PER_JOB). ` +
        "Reduce duration/size, choose a cheaper model, or raise the cap.",
    );
  }
}
