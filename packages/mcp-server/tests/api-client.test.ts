import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CapturableApiClient, CapturableApiError } from "../src/api-client.js";
import { MockCapturableApi } from "./helpers/mock-api.js";

describe("CapturableApiClient", () => {
  let api: MockCapturableApi;
  let client: CapturableApiClient;

  beforeEach(async () => {
    api = new MockCapturableApi();
    const baseUrl = await api.start();
    client = new CapturableApiClient({ apiKey: "aicl_test_key", baseUrl, retryBackoffMs: 10 });
  });

  afterEach(async () => {
    await api.stop();
  });

  it("sends the X-Api-Key header on every request", async () => {
    await client.getCreditBalance();
    const [req] = api.requestsFor("/v1/credits/balance");
    expect(req?.headers["x-api-key"]).toBe("aicl_test_key");
  });

  it("returns typed credit balances", async () => {
    const balance = await client.getCreditBalance();
    expect(balance.availableCredits).toBe(5000);
    expect(balance.walletId).toBe("wallet_1");
  });

  it("throws CapturableApiError with code/status on 4xx without retrying", async () => {
    const bad = new CapturableApiClient({ apiKey: "wrong_key", baseUrl: api.url(), retryBackoffMs: 10 });
    await expect(bad.getCreditBalance()).rejects.toMatchObject({
      name: "CapturableApiError",
      statusCode: 401,
      code: "unauthorized",
    });
    expect(api.requestsFor("/v1/credits/balance")).toHaveLength(1);
  });

  it("retries exactly once on 5xx and succeeds", async () => {
    api.failNextWith500 = 1;
    const balance = await client.getCreditBalance();
    expect(balance.availableCredits).toBe(5000);
    expect(api.requestsFor("/v1/credits/balance")).toHaveLength(2);
  });

  it("fails after two 5xx responses with the typed error", async () => {
    api.failNextWith500 = 2;
    await expect(client.getCreditBalance()).rejects.toBeInstanceOf(CapturableApiError);
    expect(api.requestsFor("/v1/credits/balance")).toHaveLength(2);
  });

  it("constructs generation job requests with the documented body shape", async () => {
    const res = await client.createGenerationJob("proj_mock_1", {
      provider: "kling",
      model: "kling-v2",
      request: { prompt: "spin the jacket", durationSeconds: 5 },
      firstFrameAssetId: "asset_1",
      idempotencyKey: "key-123",
    });
    expect(res.jobId).toMatch(/^job_/);
    expect(res.status).toBe("queued");
    const [req] = api.requestsFor("/v1/projects/proj_mock_1/generation-jobs");
    expect(req?.body).toMatchObject({
      provider: "kling",
      model: "kling-v2",
      firstFrameAssetId: "asset_1",
      idempotencyKey: "key-123",
      request: { prompt: "spin the jacket", durationSeconds: 5 },
    });
  });

  it("quotes via the integrations endpoint", async () => {
    const quote = await client.quote({ provider: "google-veo", model: "veo-3", durationSeconds: 10 });
    expect(quote.estimatedCredits).toBe(12);
  });

  it("downloads assets and resolves relative URLs against the base", async () => {
    const { bytes, contentType } = await client.downloadAsset("/o/some-token");
    expect(Buffer.from(bytes).toString()).toBe("fake-binary-output");
    expect(contentType).toBe("image/png");
  });
});
