import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CapturableApiClient } from "./api-client.js";
import type { ServerConfig } from "./config.js";
import { createToolContext } from "./tools/context.js";
import { registerInfoTools } from "./tools/info-tools.js";
import { registerGenerationTools } from "./tools/generation-tools.js";

export const SERVER_NAME = "capturable";
export const SERVER_VERSION = "0.1.0";

const SERVER_INSTRUCTIONS = `Capturable generates AI images and videos via the user's Capturable account, with direct access to files in the current workspace.

Typical workflows:
- Image from prompt: capturable_generate_image -> capturable_job_status (poll) -> capturable_save_asset.
- Animate a local image: capturable_animate_image with a workspace path -> poll -> save.
- Full video: capturable_plan_video (free, review with the user) -> capturable_create_video -> poll with pipelineId.

Rules:
- Generation SPENDS the user's credits. Quote first (capturable_quote) for anything beyond a single small image, and confirm expensive runs with the user.
- Generation is asynchronous: tools return immediately with a jobId/pipelineId. Poll capturable_job_status every few seconds; videos can take minutes.
- Only workspace files can be used as inputs and outputs are written into the workspace.`;

export function createCapturableMcpServer(config: ServerConfig, client?: CapturableApiClient): McpServer {
  const apiClient =
    client ?? new CapturableApiClient({ apiKey: config.apiKey, baseUrl: config.apiBaseUrl });

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const ctx = createToolContext(apiClient, config);
  registerInfoTools(server, ctx);
  registerGenerationTools(server, ctx);
  return server;
}
