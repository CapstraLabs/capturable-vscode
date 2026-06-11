import http from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
  rawBody: Buffer;
}

export interface MockJobState {
  status: string;
  assetUrl?: string;
  error?: string;
}

/**
 * In-memory fake of the Capturable API surface used by the MCP server.
 * Real HTTP over loopback so the client's fetch/retry/header behavior is
 * exercised end to end without touching the real platform.
 */
export class MockCapturableApi {
  readonly requests: RecordedRequest[] = [];
  readonly jobs = new Map<string, MockJobState>();
  /** Bytes uploaded via the presigned PUT endpoint, by assetId. */
  readonly uploadedObjects = new Map<string, Buffer>();
  /** Asset bytes served from /o/:token download URLs. */
  assetBytes: Buffer = Buffer.from("fake-binary-output");
  assetContentType = "image/png";
  /** When > 0, the next N API responses are 500s (for retry tests). */
  failNextWith500 = 0;

  private server: http.Server | null = null;
  private baseUrl = "";
  private jobCounter = 0;

  async start(): Promise<string> {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${addr.port}`;
    return this.baseUrl;
  }

  async stop(): Promise<void> {
    if (this.server) {
      await new Promise<void>((resolve, reject) =>
        this.server!.close((err) => (err ? reject(err) : resolve())),
      );
      this.server = null;
    }
  }

  url(): string {
    return this.baseUrl;
  }

  /** Mark a queued job as succeeded with a downloadable asset. */
  completeJob(jobId: string): void {
    this.jobs.set(jobId, { status: "succeeded", assetUrl: `${this.baseUrl}/o/fake-token-${jobId}` });
  }

  requestsFor(path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.path === path);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const rawBody = Buffer.concat(chunks);
    const url = new URL(req.url ?? "/", this.baseUrl);
    const pathName = url.pathname;
    let body: unknown = undefined;
    if (rawBody.length > 0 && (req.headers["content-type"] ?? "").includes("json")) {
      try {
        body = JSON.parse(rawBody.toString("utf8"));
      } catch {
        body = undefined;
      }
    }
    this.requests.push({ method: req.method ?? "GET", path: pathName, headers: req.headers, body, rawBody });

    const send = (status: number, payload: unknown, contentType = "application/json"): void => {
      res.writeHead(status, { "Content-Type": contentType });
      res.end(typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload));
    };

    if (this.failNextWith500 > 0) {
      this.failNextWith500 -= 1;
      return send(500, { code: "internal_error", message: "Injected failure." });
    }

    // Presigned PUT target + signed downloads are unauthenticated by design.
    if (req.method === "PUT" && pathName.startsWith("/fake-upload/")) {
      const assetId = pathName.split("/")[2] ?? "";
      this.uploadedObjects.set(assetId, rawBody);
      return send(200, "");
    }
    if (req.method === "GET" && pathName.startsWith("/o/")) {
      return send(200, this.assetBytes, this.assetContentType);
    }

    if (req.headers["x-api-key"] !== "aicl_test_key") {
      return send(401, { code: "unauthorized", message: "Valid X-Api-Key header required." });
    }

    // ── API surface ───────────────────────────────────────────────────────
    if (req.method === "GET" && pathName === "/v1/credits/balance") {
      return send(200, {
        walletId: "wallet_1",
        availableCredits: 5000,
        reservedCredits: 100,
        lifetimeGranted: 10000,
        lifetimeSpent: 4900,
        updatedAt: new Date().toISOString(),
      });
    }

    if (req.method === "GET" && pathName === "/v1/integrations/models") {
      return send(200, {
        planId: "plan_pro",
        planName: "Pro",
        recommendedVideoModel: "veo-3",
        videoModels: [
          {
            id: "veo-3",
            provider: "google-veo",
            displayName: "Veo 3",
            unitCostUsd: 0.4,
            tier: "premium",
            maxDurationMs: 60000,
            supportedAspectRatios: ["16:9", "9:16"],
          },
        ],
        frameModels: [{ id: "gpt-image-1" }],
      });
    }

    if (req.method === "GET" && pathName === "/v1/generation/available-models") {
      const modality = url.searchParams.get("modality") ?? "text_to_video";
      const byModality: Record<string, { provider: string; model: string; displayName: string }[]> = {
        text_to_image: [{ provider: "gpt-image", model: "gpt-image-1", displayName: "GPT Image" }],
        image_edit: [{ provider: "gemini-image", model: "gemini-image-edit", displayName: "Gemini Edit" }],
        image_to_video: [{ provider: "kling", model: "kling-v2", displayName: "Kling v2" }],
        text_to_video: [{ provider: "google-veo", model: "veo-3", displayName: "Veo 3" }],
      };
      return send(200, {
        models: (byModality[modality] ?? []).map((m) => ({
          ...m,
          unitCostUsd: 0.05,
          providerTier: "standard",
          maxDurationMs: 60000,
          supportedAspectRatios: ["16:9", "9:16", "1:1"],
        })),
        planId: "plan_pro",
        planName: "Pro",
      });
    }

    if (req.method === "POST" && pathName === "/v1/integrations/quote") {
      return send(200, { estimatedCredits: 12, customerChargeUsd: 0.12, units: 1 });
    }

    if (req.method === "POST" && pathName === "/v1/projects") {
      return send(201, { projectId: "proj_mock_1", title: "Editor Assets (MCP)", status: "draft" });
    }

    const uploadUrlMatch = pathName.match(/^\/v1\/projects\/([^/]+)\/assets\/upload-url$/);
    if (req.method === "POST" && uploadUrlMatch) {
      const assetId = `asset_${this.requests.length}`;
      return send(200, {
        assetId,
        uploadUrl: `${this.baseUrl}/fake-upload/${assetId}`,
        storageKey: `uploads/org/proj/${assetId}`,
        expiresInSeconds: 3600,
      });
    }

    const confirmMatch = pathName.match(/^\/v1\/projects\/([^/]+)\/assets\/([^/]+)\/confirm-upload$/);
    if (req.method === "POST" && confirmMatch) {
      const assetId = confirmMatch[2] ?? "";
      if (!this.uploadedObjects.has(assetId)) {
        return send(400, { code: "upload_not_found", message: "Uploaded object was not found." });
      }
      return send(200, { assetId, status: "ready" });
    }

    const estimateMatch = pathName.match(/^\/v1\/projects\/([^/]+)\/generation-cost-estimate$/);
    if (req.method === "POST" && estimateMatch) {
      return send(200, {
        estimatedCredits: 25,
        customerChargeUsd: 0.25,
        units: 1,
        availableCredits: 5000,
        canAfford: true,
      });
    }

    const jobsMatch = pathName.match(/^\/v1\/projects\/([^/]+)\/generation-jobs$/);
    if (req.method === "POST" && jobsMatch) {
      this.jobCounter += 1;
      const jobId = `job_${this.jobCounter}`;
      this.jobs.set(jobId, { status: "queued" });
      return send(202, {
        jobId,
        status: "queued",
        reservationId: `res_${this.jobCounter}`,
        idempotencyKey: (body as Record<string, unknown> | undefined)?.["idempotencyKey"] ?? "auto",
        estimatedCredits: 25,
        customerChargeUsd: 0.25,
      });
    }

    const jobStatusMatch = pathName.match(/^\/v1\/jobs\/([^/]+)$/);
    if (req.method === "GET" && jobStatusMatch) {
      const jobId = jobStatusMatch[1] ?? "";
      const job = this.jobs.get(jobId);
      if (!job) return send(404, { code: "not_found", message: "Job not found." });
      return send(200, {
        id: jobId,
        jobId,
        status: job.status,
        jobType: "generation.submit",
        projectId: "proj_mock_1",
        error: job.error,
        errorCode: null,
        assetId: job.status === "succeeded" ? `result_${jobId}` : null,
        assetUrl: job.assetUrl ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    if (req.method === "POST" && pathName === "/v1/integrations/videos/quick") {
      return send(202, { pipelineId: "pipe_1", projectId: "proj_mock_1", status: "running" });
    }

    if (req.method === "POST" && pathName === "/v1/integrations/plan") {
      return send(200, {
        projectId: "proj_mock_1",
        scenes: [{ id: "scene_1", description: "Opening shot" }],
        estimatedCredits: 120,
      });
    }

    const pipelineMatch = pathName.match(/^\/v1\/integrations\/pipelines\/([^/]+)$/);
    if (req.method === "GET" && pipelineMatch) {
      return send(200, { pipelineId: pipelineMatch[1], status: "running", scenes: [] });
    }

    return send(404, { code: "not_found", message: `No mock for ${req.method} ${pathName}` });
  }
}
