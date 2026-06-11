/**
 * End-to-end test of the BUNDLED MCP server (`dist/mcp-server.js`) exactly as
 * the editor runs it: spawned as a child process with `node`, configured via
 * environment variables, spoken to over stdio. Requires `pnpm build` first
 * (the build runs as part of `pretest` below via globalSetup-free simplicity:
 * CI builds before testing).
 */
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { MockCapturableApi } from "../../mcp-server/tests/helpers/mock-api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverBundle = path.resolve(here, "..", "dist", "mcp-server.js");

describe.skipIf(!existsSync(serverBundle))("bundled MCP server over stdio", () => {
  let api: MockCapturableApi;
  let workspace: string;
  let client: Client;

  beforeEach(async () => {
    api = new MockCapturableApi();
    const baseUrl = await api.start();
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), "capturable-bundle-e2e-"));
    await fs.writeFile(path.join(workspace, "photo.png"), Buffer.from("png-bytes"));

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverBundle],
      env: {
        ...process.env,
        CAPTURABLE_API_KEY: "aicl_test_key",
        CAPTURABLE_API_BASE_URL: baseUrl,
        CAPTURABLE_WORKSPACE_ROOTS: workspace,
        CAPTURABLE_OUTPUT_DIR: "capturable/outputs",
      },
    });
    client = new Client({ name: "bundle-e2e", version: "1.0.0" });
    await client.connect(transport);
  });

  afterEach(async () => {
    await client.close();
    await api.stop();
    await fs.rm(workspace, { recursive: true, force: true });
  });

  it("initializes, lists tools, and completes an animate→poll→save round-trip", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("capturable_animate_image");

    const enqueueRes = await client.callTool({
      name: "capturable_animate_image",
      arguments: { imagePath: "photo.png", prompt: "gentle zoom in" },
    });
    const enqueue = JSON.parse(
      (enqueueRes as { content: { text: string }[] }).content[0]?.text ?? "{}",
    ) as Record<string, unknown>;
    const jobId = enqueue["jobId"] as string;
    expect(jobId).toMatch(/^job_/);

    api.assetBytes = Buffer.from("final-video");
    api.assetContentType = "video/mp4";
    api.completeJob(jobId);

    const saveRes = await client.callTool({ name: "capturable_save_asset", arguments: { jobId } });
    const saved = JSON.parse(
      (saveRes as { content: { text: string }[] }).content[0]?.text ?? "{}",
    ) as Record<string, unknown>;
    const savedPath = saved["savedTo"] as string;
    expect(savedPath.startsWith(workspace)).toBe(true);
    await expect(fs.readFile(savedPath, "utf8")).resolves.toBe("final-video");
  });

  it("exits with a clear error when the API key env var is missing", async () => {
    // Covered by config validation: spawning without the key must fail fast.
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, [serverBundle], {
      env: { ...process.env, CAPTURABLE_API_KEY: "" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    const exitCode = await new Promise<number | null>((resolve) => child.on("exit", resolve));
    expect(exitCode).toBe(1);
    expect(stderr).toContain("CAPTURABLE_API_KEY");
  });
});
