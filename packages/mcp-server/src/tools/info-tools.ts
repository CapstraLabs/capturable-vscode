import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResult, jsonResult, type ToolContext } from "./context.js";

const MODALITIES = [
  "text_to_video",
  "image_to_video",
  "text_to_image",
  "image_edit",
  "text_to_speech",
  "music_generation",
] as const;

export function registerInfoTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "capturable_list_models",
    {
      title: "List Capturable models",
      description:
        "List the AI generation models available on the user's Capturable plan, with per-unit costs. " +
        "Pass a modality (e.g. text_to_image, image_to_video) for modality-specific models; omit it for " +
        "the curated video + frame model overview. Call this before generating to pick a valid provider/model.",
      inputSchema: {
        modality: z.enum(MODALITIES).optional().describe("Generation modality to list models for."),
      },
    },
    async ({ modality }) => {
      try {
        if (modality) {
          const res = await ctx.client.getAvailableModels(modality);
          return jsonResult({ modality, ...res });
        }
        return jsonResult(await ctx.client.getIntegrationModels());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_quote",
    {
      title: "Quote generation cost",
      description:
        "Get an authoritative credit/USD cost quote for a generation before running it. " +
        "Always quote before starting non-trivial generations so the user is not surprised by credit spend.",
      inputSchema: {
        provider: z.string().min(1).describe("Provider key, e.g. google-veo, kling, gpt-image."),
        model: z.string().min(1).describe("Model id as returned by capturable_list_models."),
        durationSeconds: z.number().positive().max(600).optional().describe("Video duration in seconds."),
        imageCount: z.number().int().positive().max(50).optional().describe("Number of images to generate."),
        units: z.number().positive().optional().describe("Raw billing units, if known."),
      },
    },
    async (args) => {
      try {
        return jsonResult(await ctx.client.quote(args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_credits",
    {
      title: "Check credit balance",
      description: "Get the user's current Capturable credit balance (available, reserved, lifetime).",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await ctx.client.getCreditBalance());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_job_status",
    {
      title: "Check generation status",
      description:
        "Poll the status of a generation job (jobId) or a video pipeline (pipelineId). " +
        "When a job has succeeded the response includes a downloadable assetUrl — " +
        "use capturable_save_asset to save it into the workspace.",
      inputSchema: {
        jobId: z.string().optional().describe("Generation job id returned by an image/animation tool."),
        pipelineId: z.string().optional().describe("Pipeline id returned by capturable_create_video."),
      },
    },
    async ({ jobId, pipelineId }) => {
      try {
        if (jobId) return jsonResult(await ctx.client.getJob(jobId));
        if (pipelineId) return jsonResult(await ctx.client.getPipeline(pipelineId));
        return errorResult(new Error("Provide jobId or pipelineId."));
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
