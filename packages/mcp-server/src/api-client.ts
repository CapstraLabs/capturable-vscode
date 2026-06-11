/**
 * Typed HTTP client for the Capturable public API.
 *
 * Conventions (aligned with the OpenClaw plugin client, INT-009):
 * - Auth via `X-Api-Key` header.
 * - 30 s timeout per request.
 * - One retry on 5xx with 2 s backoff; no retry on 4xx.
 * - Errors are thrown as typed `CapturableApiError` with `statusCode`, `code`, `message`.
 */

export class CapturableApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "CapturableApiError";
  }
}

export interface VideoModelInfo {
  id: string;
  provider: string;
  displayName: string;
  unitCostUsd: number | null;
  tier: string | null;
  maxDurationMs: number | null;
  supportedAspectRatios: string[] | null;
}

export interface IntegrationsModelsResponse {
  planId: string | null;
  planName: string | null;
  recommendedVideoModel: string | null;
  videoModels: VideoModelInfo[];
  frameModels: { id: string }[];
}

export interface AvailableModel {
  provider: string;
  model: string;
  displayName: string;
  unitCostUsd: number | null;
  providerTier: string | null;
  maxDurationMs: number | null;
  supportedAspectRatios: string[] | null;
}

export interface AvailableModelsResponse {
  models: AvailableModel[];
  planId?: string | null;
  planName?: string | null;
}

export interface QuoteRequest {
  provider: string;
  model: string;
  units?: number | undefined;
  durationSeconds?: number | undefined;
  imageCount?: number | undefined;
  characterCount?: number | undefined;
}

export interface QuoteResponse {
  estimatedCredits?: number;
  customerChargeUsd?: number;
  [key: string]: unknown;
}

export interface CreditBalance {
  walletId: string;
  availableCredits: number;
  reservedCredits: number;
  lifetimeGranted: number;
  lifetimeSpent: number;
  updatedAt: string;
}

export interface CreateProjectResponse {
  projectId: string;
  title: string;
  status: string;
}

export interface UploadUrlRequest {
  mimeType: string;
  assetType: "image" | "video" | "audio";
  filename: string;
  fileSizeBytes: number;
}

export interface UploadUrlResponse {
  assetId: string;
  uploadUrl: string;
  storageKey: string;
  expiresInSeconds: number;
}

export interface ConfirmUploadResponse {
  assetId: string;
  status: string;
}

export interface GenerationJobRequest {
  provider: string;
  model: string;
  request: Record<string, unknown>;
  firstFrameAssetId?: string;
  lastFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  idempotencyKey?: string;
}

export interface GenerationJobResponse {
  jobId: string;
  status: string;
  reservationId: string;
  idempotencyKey: string;
  estimatedCredits: number;
  customerChargeUsd: number;
}

export interface CostEstimateResponse {
  estimatedCredits: number;
  customerChargeUsd: number;
  units: number;
  availableCredits: number;
  canAfford: boolean;
}

export interface JobStatusResponse {
  jobId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | string;
  jobType: string;
  projectId: string;
  error?: string;
  errorCode?: string | null;
  assetId?: string | null;
  assetUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuickVideoRequest {
  prompt: string;
  projectId?: string | undefined;
  title?: string | undefined;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:5" | undefined;
  targetDurationMs?: number | undefined;
  videoModel?: string | undefined;
  frameModel?: string | undefined;
  autoApproveFrames?: boolean | undefined;
}

export interface PlanVideoRequest {
  prompt: string;
  projectId?: string | undefined;
  title?: string | undefined;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:5" | undefined;
  targetDurationMs?: number | undefined;
  videoModel?: string | undefined;
  frameModel?: string | undefined;
}

export interface PipelineStatusResponse {
  pipelineId?: string;
  status?: string;
  [key: string]: unknown;
}

const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_BACKOFF_MS = 2_000;

export interface CapturableApiClientOptions {
  apiKey: string;
  baseUrl: string;
  /** Test hook: overrides the retry backoff delay. */
  retryBackoffMs?: number;
  fetchImpl?: typeof fetch;
}

export class CapturableApiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly retryBackoffMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CapturableApiClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.retryBackoffMs = options.retryBackoffMs ?? RETRY_BACKOFF_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  // ── Discovery / pricing ────────────────────────────────────────────────────

  async getIntegrationModels(): Promise<IntegrationsModelsResponse> {
    return this.request<IntegrationsModelsResponse>("GET", "/v1/integrations/models");
  }

  async getAvailableModels(modality: string): Promise<AvailableModelsResponse> {
    return this.request<AvailableModelsResponse>(
      "GET",
      `/v1/generation/available-models?modality=${encodeURIComponent(modality)}`,
    );
  }

  async quote(req: QuoteRequest): Promise<QuoteResponse> {
    return this.request<QuoteResponse>("POST", "/v1/integrations/quote", req);
  }

  async getCreditBalance(): Promise<CreditBalance> {
    return this.request<CreditBalance>("GET", "/v1/credits/balance");
  }

  // ── Projects & assets ──────────────────────────────────────────────────────

  async createProject(title: string): Promise<CreateProjectResponse> {
    return this.request<CreateProjectResponse>("POST", "/v1/projects", { title });
  }

  async createUploadUrl(projectId: string, req: UploadUrlRequest): Promise<UploadUrlResponse> {
    return this.request<UploadUrlResponse>(
      "POST",
      `/v1/projects/${encodeURIComponent(projectId)}/assets/upload-url`,
      req,
    );
  }

  async confirmUpload(projectId: string, assetId: string): Promise<ConfirmUploadResponse> {
    return this.request<ConfirmUploadResponse>(
      "POST",
      `/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/confirm-upload`,
      {},
    );
  }

  /** PUT raw bytes to a presigned upload URL (no API auth — the URL is self-authorizing). */
  async putToUploadUrl(uploadUrl: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const res = await this.fetchImpl(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: bytes,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS * 4),
    });
    if (!res.ok) {
      throw new CapturableApiError(res.status, "upload_failed", `Upload PUT failed with status ${res.status}.`);
    }
  }

  // ── Generation ─────────────────────────────────────────────────────────────

  async estimateGenerationCost(
    projectId: string,
    body: Pick<GenerationJobRequest, "provider" | "model" | "request">,
  ): Promise<CostEstimateResponse> {
    return this.request<CostEstimateResponse>(
      "POST",
      `/v1/projects/${encodeURIComponent(projectId)}/generation-cost-estimate`,
      body,
    );
  }

  async createGenerationJob(projectId: string, body: GenerationJobRequest): Promise<GenerationJobResponse> {
    return this.request<GenerationJobResponse>(
      "POST",
      `/v1/projects/${encodeURIComponent(projectId)}/generation-jobs`,
      body,
    );
  }

  async getJob(jobId: string): Promise<JobStatusResponse> {
    return this.request<JobStatusResponse>("GET", `/v1/jobs/${encodeURIComponent(jobId)}`);
  }

  // ── Integrations pipelines ─────────────────────────────────────────────────

  async quickVideo(req: QuickVideoRequest): Promise<PipelineStatusResponse> {
    return this.request<PipelineStatusResponse>("POST", "/v1/integrations/videos/quick", req);
  }

  async planVideo(req: PlanVideoRequest): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("POST", "/v1/integrations/plan", req);
  }

  async getPipeline(pipelineId: string): Promise<PipelineStatusResponse> {
    return this.request<PipelineStatusResponse>(
      "GET",
      `/v1/integrations/pipelines/${encodeURIComponent(pipelineId)}`,
    );
  }

  // ── Downloads ──────────────────────────────────────────────────────────────

  /** Download a (signed) asset URL. Relative URLs are resolved against the API base. */
  async downloadAsset(assetUrl: string): Promise<{ bytes: Uint8Array; contentType: string }> {
    const url = assetUrl.startsWith("http") ? assetUrl : `${this.baseUrl}${assetUrl}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS * 4),
    });
    if (!res.ok) {
      throw new CapturableApiError(res.status, "download_failed", `Asset download failed with status ${res.status}.`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return { bytes: buf, contentType: res.headers.get("content-type") ?? "application/octet-stream" };
  }

  // ── Core request machinery ─────────────────────────────────────────────────

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, this.retryBackoffMs));
      }
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers: {
            "X-Api-Key": this.apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (err) {
        // Network/timeout errors are retryable once, like 5xx.
        lastError = new CapturableApiError(0, "network_error", `Request to ${path} failed: ${String(err)}`);
        continue;
      }

      if (res.ok) {
        return (await res.json()) as T;
      }

      const errBody = await parseErrorBody(res);
      const apiError = new CapturableApiError(
        res.status,
        errBody.code,
        errBody.message ?? `Request to ${path} failed with status ${res.status}.`,
        errBody.details,
      );
      if (res.status >= 500) {
        lastError = apiError;
        continue;
      }
      throw apiError;
    }
    throw lastError instanceof CapturableApiError
      ? lastError
      : new CapturableApiError(0, "network_error", String(lastError));
  }
}

async function parseErrorBody(res: Response): Promise<{ code: string; message?: string; details?: unknown }> {
  try {
    const parsed = (await res.json()) as Record<string, unknown>;
    const code =
      typeof parsed["code"] === "string"
        ? parsed["code"]
        : typeof parsed["error"] === "string"
          ? parsed["error"]
          : `http_${res.status}`;
    const message = typeof parsed["message"] === "string" ? parsed["message"] : undefined;
    return { code, ...(message !== undefined ? { message } : {}), details: parsed["details"] };
  } catch {
    return { code: `http_${res.status}` };
  }
}
