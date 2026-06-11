/**
 * End-to-end test: a real MCP client connected to the Capturable MCP server
 * over an in-memory transport, with the API mocked by a real loopback HTTP
 * server. Exercises the full local-file workflow:
 *   list tools → check credits → animate a local image (presigned upload →
 *   confirm → enqueue) → poll status → save the generated asset to disk.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CapturableApiClient } from "../src/api-client.js";
import type { ServerConfig } from "../src/config.js";
import { createCapturableMcpServer } from "../src/server.js";
import { MockCapturableApi } from "./helpers/mock-api.js";

interface TextResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

function parseResult(res: unknown): Record<string, unknown> {
  const typed = res as TextResult;
  expect(typed.isError ?? false).toBe(false);
  const text = typed.content[0]?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("MCP end-to-end", () => {
  let api: MockCapturableApi;
  let workspace: string;
  let client: Client;

  beforeEach(async () => {
    api = new MockCapturableApi();
    const baseUrl = await api.start();
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), "capturable-e2e-"));
    await fs.writeFile(path.join(workspace, "product.png"), Buffer.from("fake-png-bytes"));

    const config: ServerConfig = {
      apiKey: "aicl_test_key",
      apiBaseUrl: baseUrl,
      workspaceRoots: [workspace],
      outputDir: path.join("capturable", "outputs"),
      maxCreditsPerJob: 100,
    };
    const apiClient = new CapturableApiClient({ apiKey: config.apiKey, baseUrl, retryBackoffMs: 10 });
    const server = createCapturableMcpServer(config, apiClient);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "e2e-test-client", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(async () => {
    await client.close();
    await api.stop();
    await fs.rm(workspace, { recursive: true, force: true });
  });

  it("exposes all nine tools", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "capturable_animate_image",
        "capturable_create_video",
        "capturable_credits",
        "capturable_generate_image",
        "capturable_job_status",
        "capturable_list_models",
        "capturable_plan_video",
        "capturable_quote",
        "capturable_save_asset",
      ].sort(),
    );
  });

  it("reports credit balance", async () => {
    const res = parseResult(await client.callTool({ name: "capturable_credits", arguments: {} }));
    expect(res["availableCredits"]).toBe(5000);
  });

  it("lists models per modality", async () => {
    const res = parseResult(
      await client.callTool({ name: "capturable_list_models", arguments: { modality: "image_to_video" } }),
    );
    const models = res["models"] as { provider: string }[];
    expect(models[0]?.provider).toBe("kling");
  });

  it("runs the full animate-image → poll → save workflow against local files", async () => {
    // 1. Animate a local workspace image.
    const enqueue = parseResult(
      await client.callTool({
        name: "capturable_animate_image",
        arguments: { imagePath: "product.png", prompt: "slow cinematic rotation", durationSeconds: 5 },
      }),
    );
    const jobId = enqueue["jobId"] as string;
    expect(jobId).toMatch(/^job_/);
    expect(enqueue["provider"]).toBe("kling");
    expect(enqueue["estimatedCredits"]).toBe(25);

    // The local file bytes must have been PUT to the presigned URL.
    const uploaded = [...api.uploadedObjects.values()];
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.toString()).toBe("fake-png-bytes");

    // The job body must reference the uploaded asset as first frame.
    const jobReq = api.requestsFor("/v1/projects/proj_mock_1/generation-jobs")[0];
    expect(jobReq?.body).toMatchObject({ firstFrameAssetId: expect.stringMatching(/^asset_/) });

    // 2. Poll while queued.
    const pending = parseResult(
      await client.callTool({ name: "capturable_job_status", arguments: { jobId } }),
    );
    expect(pending["status"]).toBe("queued");

    // 3. Saving too early fails loudly.
    const early = (await client.callTool({
      name: "capturable_save_asset",
      arguments: { jobId },
    })) as TextResult;
    expect(early.isError).toBe(true);

    // 4. Complete the job server-side, then save the output into the workspace.
    api.assetBytes = Buffer.from("rendered-video-bytes");
    api.assetContentType = "video/mp4";
    api.completeJob(jobId);

    const saved = parseResult(await client.callTool({ name: "capturable_save_asset", arguments: { jobId } }));
    const savedPath = saved["savedTo"] as string;
    expect(savedPath.endsWith(".mp4")).toBe(true);
    expect(savedPath.startsWith(workspace)).toBe(true);
    await expect(fs.readFile(savedPath, "utf8")).resolves.toBe("rendered-video-bytes");
  });

  it("generates an image with workspace reference images via image_edit models", async () => {
    const res = parseResult(
      await client.callTool({
        name: "capturable_generate_image",
        arguments: { prompt: "studio hero shot", referenceImagePaths: ["product.png"], aspectRatio: "1:1" },
      }),
    );
    expect(res["provider"]).toBe("gemini-image");
    const jobReq = api.requestsFor("/v1/projects/proj_mock_1/generation-jobs")[0];
    expect(jobReq?.body).toMatchObject({
      referenceImageAssetIds: [expect.stringMatching(/^asset_/)],
      request: { prompt: "studio hero shot", aspectRatio: "1:1" },
    });
  });

  it("rejects input files outside the workspace", async () => {
    const res = (await client.callTool({
      name: "capturable_animate_image",
      arguments: { imagePath: path.join("..", "secret.png"), prompt: "animate it" },
    })) as TextResult;
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("outside the allowed workspace");
    expect(api.uploadedObjects.size).toBe(0);
  });

  it("blocks jobs exceeding the per-job credit cap before enqueueing", async () => {
    // Cap is 100 in config; make the estimate exceed it by recreating with a low cap.
    // Estimate is fixed at 25 in the mock, so use a tighter cap via a second server.
    const config: ServerConfig = {
      apiKey: "aicl_test_key",
      apiBaseUrl: api.url(),
      workspaceRoots: [workspace],
      outputDir: "out",
      maxCreditsPerJob: 10,
    };
    const apiClient = new CapturableApiClient({ apiKey: config.apiKey, baseUrl: api.url(), retryBackoffMs: 10 });
    const server = createCapturableMcpServer(config, apiClient);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const cappedClient = new Client({ name: "capped", version: "1.0.0" });
    await Promise.all([server.connect(st), cappedClient.connect(ct)]);

    const res = (await cappedClient.callTool({
      name: "capturable_generate_image",
      arguments: { prompt: "an expensive image" },
    })) as TextResult;
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("exceeds the configured cap");
    expect(api.requestsFor("/v1/projects/proj_mock_1/generation-jobs")).toHaveLength(0);
    await cappedClient.close();
  });

  it("plans and creates quick videos through the integrations pipeline", async () => {
    const plan = parseResult(
      await client.callTool({
        name: "capturable_plan_video",
        arguments: { prompt: "15s coffee brand reel", aspectRatio: "9:16" },
      }),
    );
    expect(plan["estimatedCredits"]).toBe(120);

    const created = parseResult(
      await client.callTool({
        name: "capturable_create_video",
        arguments: { prompt: "15s coffee brand reel", aspectRatio: "9:16" },
      }),
    );
    expect(created["pipelineId"]).toBe("pipe_1");

    const status = parseResult(
      await client.callTool({ name: "capturable_job_status", arguments: { pipelineId: "pipe_1" } }),
    );
    expect(status["status"]).toBe("running");

    const quickReq = api.requestsFor("/v1/integrations/videos/quick")[0];
    expect(quickReq?.body).toMatchObject({ autoApproveFrames: true, aspectRatio: "9:16" });
  });
});
