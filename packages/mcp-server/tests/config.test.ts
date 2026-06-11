import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_API_BASE_URL, loadConfigFromEnv } from "../src/config.js";

describe("loadConfigFromEnv", () => {
  const cwd = path.resolve("/work");

  it("requires CAPTURABLE_API_KEY", () => {
    expect(() => loadConfigFromEnv({}, cwd)).toThrow(ConfigError);
  });

  it("applies defaults", () => {
    const config = loadConfigFromEnv({ CAPTURABLE_API_KEY: "aicl_x" }, cwd);
    expect(config.apiBaseUrl).toBe(DEFAULT_API_BASE_URL);
    expect(config.workspaceRoots).toEqual([cwd]);
    expect(config.maxCreditsPerJob).toBeNull();
  });

  it("parses workspace roots, output dir, and credit cap", () => {
    const roots = ["/a", "/b"].map((p) => path.resolve(p)).join(path.delimiter);
    const config = loadConfigFromEnv(
      {
        CAPTURABLE_API_KEY: "aicl_x",
        CAPTURABLE_API_BASE_URL: "http://localhost:4000/",
        CAPTURABLE_WORKSPACE_ROOTS: roots,
        CAPTURABLE_OUTPUT_DIR: "generated",
        CAPTURABLE_MAX_CREDITS_PER_JOB: "50",
      },
      cwd,
    );
    expect(config.apiBaseUrl).toBe("http://localhost:4000");
    expect(config.workspaceRoots).toEqual([path.resolve("/a"), path.resolve("/b")]);
    expect(config.outputDir).toBe("generated");
    expect(config.maxCreditsPerJob).toBe(50);
  });

  it("rejects invalid base URLs, absolute output dirs, and bad caps", () => {
    expect(() => loadConfigFromEnv({ CAPTURABLE_API_KEY: "k", CAPTURABLE_API_BASE_URL: "ftp://x" }, cwd)).toThrow(
      ConfigError,
    );
    expect(() =>
      loadConfigFromEnv({ CAPTURABLE_API_KEY: "k", CAPTURABLE_OUTPUT_DIR: path.resolve("/abs") }, cwd),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfigFromEnv({ CAPTURABLE_API_KEY: "k", CAPTURABLE_MAX_CREDITS_PER_JOB: "-5" }, cwd),
    ).toThrow(ConfigError);
  });
});
