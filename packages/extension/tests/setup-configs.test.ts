import { describe, expect, it } from "vitest";
import {
  buildServerEntry,
  CAPTURABLE_SERVER_NAME,
  ConfigMergeError,
  mergeMcpServersJson,
} from "../src/setup-configs.js";

const entry = buildServerEntry({
  serverScriptPath: "/ext/dist/mcp-server.js",
  apiBaseUrl: "https://api.capturable.ai",
  outputDir: "capturable/outputs",
  maxCreditsPerJob: 100,
});

describe("buildServerEntry", () => {
  it("references the API key as an env variable, never inline", () => {
    expect(entry.env["CAPTURABLE_API_KEY"]).toBe("${CAPTURABLE_API_KEY}");
    expect(JSON.stringify(entry)).not.toContain("aicl_");
  });

  it("includes the credit cap only when set", () => {
    expect(entry.env["CAPTURABLE_MAX_CREDITS_PER_JOB"]).toBe("100");
    const uncapped = buildServerEntry({
      serverScriptPath: "/x.js",
      apiBaseUrl: "https://api.capturable.ai",
      outputDir: "out",
      maxCreditsPerJob: null,
    });
    expect(uncapped.env["CAPTURABLE_MAX_CREDITS_PER_JOB"]).toBeUndefined();
  });
});

describe("mergeMcpServersJson", () => {
  it("creates a fresh config when none exists", () => {
    const merged = JSON.parse(mergeMcpServersJson(null, entry)) as Record<string, unknown>;
    const servers = merged["mcpServers"] as Record<string, unknown>;
    expect(servers[CAPTURABLE_SERVER_NAME]).toMatchObject({
      command: "node",
      args: ["/ext/dist/mcp-server.js"],
    });
  });

  it("preserves unrelated servers and top-level keys", () => {
    const existing = JSON.stringify({
      mcpServers: { github: { command: "npx", args: ["-y", "github-mcp"] } },
      otherSetting: true,
    });
    const merged = JSON.parse(mergeMcpServersJson(existing, entry)) as Record<string, unknown>;
    const servers = merged["mcpServers"] as Record<string, unknown>;
    expect(Object.keys(servers).sort()).toEqual(["capturable", "github"]);
    expect(merged["otherSetting"]).toBe(true);
  });

  it("replaces a stale capturable entry", () => {
    const existing = JSON.stringify({
      mcpServers: { capturable: { command: "node", args: ["/old/path.js"] } },
    });
    const merged = JSON.parse(mergeMcpServersJson(existing, entry)) as Record<string, unknown>;
    const servers = merged["mcpServers"] as Record<string, { args: string[] }>;
    expect(servers[CAPTURABLE_SERVER_NAME]?.args).toEqual(["/ext/dist/mcp-server.js"]);
  });

  it("throws a clean error for invalid JSON and non-object roots", () => {
    expect(() => mergeMcpServersJson("{not json", entry)).toThrow(ConfigMergeError);
    expect(() => mergeMcpServersJson("[1,2]", entry)).toThrow(ConfigMergeError);
  });

  it("ends with a trailing newline for clean diffs", () => {
    expect(mergeMcpServersJson(null, entry).endsWith("\n")).toBe(true);
  });
});
