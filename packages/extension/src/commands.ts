import path from "node:path";
import * as vscode from "vscode";
import {
  CapturableApiClient,
  extensionForContentType,
  uploadLocalImage,
  writeOutputFile,
  type AvailableModel,
} from "@capturable/mcp-server";
import { buildClient } from "./auth.js";
import type { JobsStore, TrackedJob } from "./jobs.js";
import { getSettings, workspaceRoots } from "./settings.js";

const PROJECT_STATE_KEY = "capturable.projectId";
const ASPECT_RATIOS = ["9:16", "16:9", "1:1", "4:5"] as const;

async function ensureProjectId(
  context: vscode.ExtensionContext,
  client: CapturableApiClient,
): Promise<string> {
  const existing = context.workspaceState.get<string>(PROJECT_STATE_KEY);
  if (existing) return existing;
  const project = await client.createProject("Editor Assets (VS Code)");
  await context.workspaceState.update(PROJECT_STATE_KEY, project.projectId);
  return project.projectId;
}

async function pickModel(
  client: CapturableApiClient,
  modality: string,
  title: string,
): Promise<AvailableModel | undefined> {
  const { models } = await client.getAvailableModels(modality);
  if (models.length === 0) {
    void vscode.window.showErrorMessage(
      `No ${modality.replace(/_/g, " ")} models are available on your Capturable plan.`,
    );
    return undefined;
  }
  if (models.length === 1) return models[0];
  interface ModelQuickPickItem extends vscode.QuickPickItem {
    model: AvailableModel;
  }
  const items: ModelQuickPickItem[] = models.map((m) => ({
    label: m.displayName,
    description: `${m.provider}/${m.model}`,
    ...(m.unitCostUsd !== null ? { detail: `$${m.unitCostUsd}/unit` } : {}),
    model: m,
  }));
  const picked = await vscode.window.showQuickPick(items, { title, placeHolder: "Choose a model" });
  return picked?.model;
}

async function confirmCost(
  client: CapturableApiClient,
  projectId: string,
  provider: string,
  model: string,
  request: Record<string, unknown>,
): Promise<boolean> {
  const settings = getSettings();
  const estimate = await client.estimateGenerationCost(projectId, { provider, model, request });
  if (!estimate.canAfford) {
    void vscode.window.showErrorMessage(
      `Not enough credits: needs ~${estimate.estimatedCredits}, you have ${estimate.availableCredits}.`,
    );
    return false;
  }
  if (settings.maxCreditsPerJob !== null && estimate.estimatedCredits > settings.maxCreditsPerJob) {
    void vscode.window.showErrorMessage(
      `Estimated ${estimate.estimatedCredits} credits exceeds your capturable.maxCreditsPerJob cap (${settings.maxCreditsPerJob}).`,
    );
    return false;
  }
  const answer = await vscode.window.showInformationMessage(
    `This generation will use ~${estimate.estimatedCredits} credits (you have ${estimate.availableCredits}). Continue?`,
    { modal: true },
    "Generate",
  );
  return answer === "Generate";
}

function pollAndNotify(
  client: CapturableApiClient,
  store: JobsStore,
  job: TrackedJob,
  onSucceeded: (assetUrl: string) => Promise<void>,
): void {
  void vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: job.label, cancellable: false },
    async (progress) => {
      const POLL_MS = 5_000;
      const MAX_POLLS = 240; // 20 minutes
      for (let i = 0; i < MAX_POLLS; i++) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        let latest;
        try {
          latest = await client.getJob(job.jobId);
        } catch {
          continue;
        }
        await store.update(job.jobId, {
          status: latest.status,
          ...(latest.assetUrl ? { assetUrl: latest.assetUrl } : {}),
          ...(latest.error ? { error: latest.error } : {}),
        });
        progress.report({ message: latest.status });
        if (latest.status === "succeeded" && latest.assetUrl) {
          await onSucceeded(latest.assetUrl);
          return;
        }
        if (latest.status === "failed" || latest.status === "cancelled") {
          void vscode.window.showErrorMessage(
            `${job.label} ${latest.status}${latest.error ? `: ${latest.error}` : "."}`,
          );
          return;
        }
      }
      void vscode.window.showWarningMessage(
        `${job.label} is still running — check the Capturable Jobs view later.`,
      );
    },
  );
}

async function saveAssetToWorkspace(
  client: CapturableApiClient,
  jobId: string,
  assetUrl: string,
): Promise<void> {
  const settings = getSettings();
  const roots = workspaceRoots();
  if (roots.length === 0) {
    void vscode.window.showErrorMessage("Open a folder to save generated assets into the workspace.");
    return;
  }
  const { bytes, contentType } = await client.downloadAsset(assetUrl);
  const savedPath = await writeOutputFile({
    workspaceRoots: roots,
    outputDir: settings.outputDirectory,
    baseName: `capturable-${jobId}`,
    extension: extensionForContentType(contentType),
    bytes,
  });
  const open = await vscode.window.showInformationMessage(
    `Saved ${path.basename(savedPath)} to ${settings.outputDirectory}.`,
    "Open File",
  );
  if (open === "Open File") {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(savedPath));
  }
}

export function registerCommands(context: vscode.ExtensionContext, store: JobsStore): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("capturable.animateImage", async (uri?: vscode.Uri) => {
      const client = await buildClient(context);
      if (!client) return;

      let imageUri = uri;
      if (!imageUri) {
        const picked = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { Images: ["png", "jpg", "jpeg", "webp"] },
          title: "Choose an image to animate",
        });
        imageUri = picked?.[0];
      }
      if (!imageUri) return;

      const prompt = await vscode.window.showInputBox({
        title: "Animate Image",
        prompt: "Describe the motion (camera movement, action, mood)",
        placeHolder: "Slow cinematic rotation with soft studio lighting",
        ignoreFocusOut: true,
      });
      if (!prompt) return;

      const model = await pickModel(client, "image_to_video", "Animate Image — choose a video model");
      if (!model) return;

      const durationPick = await vscode.window.showQuickPick(
        ["5", "8", "10"].map((s) => ({ label: `${s} seconds`, seconds: Number(s) })),
        { title: "Clip duration" },
      );
      if (!durationPick) return;

      const aspect = await vscode.window.showQuickPick([...ASPECT_RATIOS], { title: "Aspect ratio" });
      if (!aspect) return;

      try {
        const roots = workspaceRoots();
        const projectId = await ensureProjectId(context, client);
        const uploaded = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: "Uploading image to Capturable…" },
          () =>
            uploadLocalImage({
              client,
              workspaceRoots: roots.length > 0 ? roots : [path.dirname(imageUri.fsPath)],
              projectId,
              localPath: imageUri.fsPath,
            }),
        );

        const request: Record<string, unknown> = {
          prompt,
          durationSeconds: durationPick.seconds,
          aspectRatio: aspect,
        };
        if (!(await confirmCost(client, projectId, model.provider, model.model, request))) return;

        const job = await client.createGenerationJob(projectId, {
          provider: model.provider,
          model: model.model,
          request,
          firstFrameAssetId: uploaded.assetId,
          idempotencyKey: `vscode-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        });

        const tracked: TrackedJob = {
          jobId: job.jobId,
          label: `Animate ${path.basename(imageUri.fsPath)}`,
          kind: "video",
          status: job.status,
          createdAt: new Date().toISOString(),
        };
        await store.track(tracked);
        pollAndNotify(client, store, tracked, (assetUrl) => saveAssetToWorkspace(client, job.jobId, assetUrl));
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Capturable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand("capturable.generateImage", async () => {
      const client = await buildClient(context);
      if (!client) return;

      const prompt = await vscode.window.showInputBox({
        title: "Generate Image",
        prompt: "Describe the image to generate",
        placeHolder: "Studio hero shot of a leather backpack on a marble surface",
        ignoreFocusOut: true,
      });
      if (!prompt) return;

      const model = await pickModel(client, "text_to_image", "Generate Image — choose a model");
      if (!model) return;

      try {
        const projectId = await ensureProjectId(context, client);
        const request: Record<string, unknown> = { prompt };
        if (!(await confirmCost(client, projectId, model.provider, model.model, request))) return;

        const job = await client.createGenerationJob(projectId, {
          provider: model.provider,
          model: model.model,
          request,
          idempotencyKey: `vscode-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        });

        const tracked: TrackedJob = {
          jobId: job.jobId,
          label: `Image: ${prompt.slice(0, 40)}${prompt.length > 40 ? "…" : ""}`,
          kind: "image",
          status: job.status,
          createdAt: new Date().toISOString(),
        };
        await store.track(tracked);
        pollAndNotify(client, store, tracked, (assetUrl) => saveAssetToWorkspace(client, job.jobId, assetUrl));
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Capturable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand("capturable.refreshJobs", async () => {
      const client = await buildClient(context);
      if (!client) return;
      await store.refreshAll(client);
    }),

    vscode.commands.registerCommand("capturable.saveJobAsset", async (job?: TrackedJob) => {
      if (!job) return;
      const client = await buildClient(context);
      if (!client) return;
      try {
        const latest = await client.getJob(job.jobId);
        if (latest.status !== "succeeded" || !latest.assetUrl) {
          void vscode.window.showWarningMessage(`Job is not ready (status: ${latest.status}).`);
          return;
        }
        await saveAssetToWorkspace(client, job.jobId, latest.assetUrl);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Capturable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),
  );
}
