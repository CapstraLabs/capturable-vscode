import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AvailableModel, GenerationJobRequest } from "../api-client.js";
import { extensionForContentType, writeOutputFile } from "../files.js";
import { uploadLocalImage } from "../upload.js";
import { assertWithinCreditCap, errorResult, jsonResult, type ToolContext } from "./context.js";

const ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:5"] as const;

async function pickModel(
  ctx: ToolContext,
  modality: string,
  provider?: string,
  model?: string,
): Promise<{ provider: string; model: string }> {
  if (provider && model) return { provider, model };
  const { models } = await ctx.client.getAvailableModels(modality);
  const candidates: AvailableModel[] = provider ? models.filter((m) => m.provider === provider) : models;
  const chosen = candidates[0];
  if (!chosen) {
    throw new Error(
      `No ${modality} models are available on this plan${provider ? ` for provider "${provider}"` : ""}. ` +
        "Call capturable_list_models to see what is available.",
    );
  }
  return { provider: chosen.provider, model: model ?? chosen.model };
}

interface EnqueueResult {
  jobId: string;
  status: string;
  estimatedCredits: number;
  customerChargeUsd: number;
  projectId: string;
  provider: string;
  model: string;
}

async function enqueueJob(
  ctx: ToolContext,
  projectId: string,
  body: GenerationJobRequest,
): Promise<EnqueueResult> {
  const estimate = await ctx.client.estimateGenerationCost(projectId, {
    provider: body.provider,
    model: body.model,
    request: body.request,
  });
  if (!estimate.canAfford) {
    throw new Error(
      `Insufficient credits: this job needs ~${estimate.estimatedCredits} credits but only ` +
        `${estimate.availableCredits} are available. Top up at https://capturable.ai/settings/billing.`,
    );
  }
  assertWithinCreditCap(ctx.config, estimate.estimatedCredits);

  const job = await ctx.client.createGenerationJob(projectId, body);
  return {
    jobId: job.jobId,
    status: job.status,
    estimatedCredits: job.estimatedCredits,
    customerChargeUsd: job.customerChargeUsd,
    projectId,
    provider: body.provider,
    model: body.model,
  };
}

export function registerGenerationTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "capturable_generate_image",
    {
      title: "Generate an image",
      description:
        "Generate an AI image from a text prompt, optionally guided by reference images from the local " +
        "workspace (product photos, logos, style references). Returns a jobId immediately; poll with " +
        "capturable_job_status, then save the result with capturable_save_asset.",
      inputSchema: {
        prompt: z.string().min(3).max(8000).describe("What to generate."),
        referenceImagePaths: z
          .array(z.string())
          .max(7)
          .optional()
          .describe("Local workspace paths of reference images (jpg/png/webp)."),
        provider: z.string().optional().describe("Provider key (default: best available text_to_image provider)."),
        model: z.string().optional().describe("Model id (default: provider default)."),
        aspectRatio: z.enum(ASPECT_RATIOS).optional(),
        imageCount: z.number().int().min(1).max(10).optional().describe("Number of images (default 1)."),
        projectId: z.string().optional().describe("Existing Capturable project to attach the job to."),
      },
    },
    async (args) => {
      try {
        const projectId = await ctx.ensureProjectId(args.projectId);
        const modality = args.referenceImagePaths?.length ? "image_edit" : "text_to_image";
        const picked = await pickModel(ctx, modality, args.provider, args.model);

        const referenceImageAssetIds: string[] = [];
        for (const refPath of args.referenceImagePaths ?? []) {
          const uploaded = await uploadLocalImage({
            client: ctx.client,
            workspaceRoots: ctx.config.workspaceRoots,
            projectId,
            localPath: refPath,
          });
          referenceImageAssetIds.push(uploaded.assetId);
        }

        const request: Record<string, unknown> = { prompt: args.prompt };
        if (args.aspectRatio) request["aspectRatio"] = args.aspectRatio;
        if (args.imageCount) request["imageCount"] = args.imageCount;

        const result = await enqueueJob(ctx, projectId, {
          provider: picked.provider,
          model: picked.model,
          request,
          ...(referenceImageAssetIds.length > 0 ? { referenceImageAssetIds } : {}),
          idempotencyKey: randomUUID(),
        });
        return jsonResult({
          ...result,
          next: "Poll with capturable_job_status { jobId }, then capturable_save_asset to write the image into the workspace.",
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_animate_image",
    {
      title: "Animate a local image into a video",
      description:
        "Turn a local workspace image (product photo, artwork, logo) into a short AI-generated video clip. " +
        "The image is uploaded as the first frame and animated per the prompt. Returns a jobId immediately; " +
        "poll with capturable_job_status, then save with capturable_save_asset.",
      inputSchema: {
        imagePath: z.string().describe("Local workspace path of the source image (jpg/png/webp)."),
        prompt: z.string().min(3).max(8000).describe("How the image should be animated (camera, motion, mood)."),
        durationSeconds: z.number().positive().max(60).optional().describe("Clip duration in seconds (default 5)."),
        aspectRatio: z.enum(ASPECT_RATIOS).optional(),
        provider: z.string().optional().describe("Provider key (default: best available image_to_video provider)."),
        model: z.string().optional().describe("Model id (default: provider default)."),
        projectId: z.string().optional().describe("Existing Capturable project to attach the job to."),
      },
    },
    async (args) => {
      try {
        const projectId = await ctx.ensureProjectId(args.projectId);
        const picked = await pickModel(ctx, "image_to_video", args.provider, args.model);

        const uploaded = await uploadLocalImage({
          client: ctx.client,
          workspaceRoots: ctx.config.workspaceRoots,
          projectId,
          localPath: args.imagePath,
        });

        const request: Record<string, unknown> = {
          prompt: args.prompt,
          durationSeconds: args.durationSeconds ?? 5,
        };
        if (args.aspectRatio) request["aspectRatio"] = args.aspectRatio;

        const result = await enqueueJob(ctx, projectId, {
          provider: picked.provider,
          model: picked.model,
          request,
          firstFrameAssetId: uploaded.assetId,
          idempotencyKey: randomUUID(),
        });
        return jsonResult({
          ...result,
          sourceImage: uploaded.absolutePath,
          firstFrameAssetId: uploaded.assetId,
          next: "Poll with capturable_job_status { jobId }, then capturable_save_asset to write the video into the workspace.",
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_plan_video",
    {
      title: "Plan a multi-scene video",
      description:
        "Turn a prompt into a costed multi-scene video plan (script, scenes, estimated credits) WITHOUT " +
        "spending generation credits. Review the plan with the user, then run capturable_create_video.",
      inputSchema: {
        prompt: z.string().min(3).max(8000),
        title: z.string().max(200).optional(),
        aspectRatio: z.enum(ASPECT_RATIOS).optional(),
        targetDurationMs: z.number().int().positive().max(600_000).optional(),
        videoModel: z.string().optional(),
        projectId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        return jsonResult(await ctx.client.planVideo(args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_create_video",
    {
      title: "Create a video from a prompt",
      description:
        "Plan, auto-approve, and render a complete multi-scene AI video from a single prompt. This SPENDS " +
        "CREDITS — for anything long or expensive, run capturable_plan_video first and confirm with the user. " +
        "Returns a pipelineId; poll with capturable_job_status { pipelineId }.",
      inputSchema: {
        prompt: z.string().min(3).max(8000),
        title: z.string().max(200).optional(),
        aspectRatio: z.enum(ASPECT_RATIOS).optional(),
        targetDurationMs: z.number().int().positive().max(600_000).optional(),
        videoModel: z.string().optional(),
        projectId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const result = await ctx.client.quickVideo({ ...args, autoApproveFrames: true });
        return jsonResult({
          ...result,
          next: "Poll with capturable_job_status { pipelineId } until the pipeline completes.",
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "capturable_save_asset",
    {
      title: "Save a generated asset into the workspace",
      description:
        "Download the output of a SUCCEEDED generation job and write it into the workspace " +
        "(default folder: the configured Capturable output directory). Returns the absolute file path.",
      inputSchema: {
        jobId: z.string().describe("The generation job whose result to save."),
        outputPath: z
          .string()
          .optional()
          .describe("Optional explicit workspace-relative file path to write to."),
      },
    },
    async ({ jobId, outputPath }) => {
      try {
        const job = await ctx.client.getJob(jobId);
        if (job.status !== "succeeded" || !job.assetUrl) {
          return errorResult(
            new Error(
              `Job ${jobId} is not ready to save (status: ${job.status}${job.error ? `, error: ${job.error}` : ""}).`,
            ),
          );
        }
        const { bytes, contentType } = await ctx.client.downloadAsset(job.assetUrl);
        const absolutePath = await writeOutputFile({
          workspaceRoots: ctx.config.workspaceRoots,
          outputDir: ctx.config.outputDir,
          baseName: `capturable-${jobId}`,
          extension: extensionForContentType(contentType),
          bytes,
          ...(outputPath ? { explicitRelativePath: outputPath } : {}),
        });
        return jsonResult({
          jobId,
          savedTo: absolutePath,
          fileName: path.basename(absolutePath),
          bytes: bytes.byteLength,
          contentType,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
