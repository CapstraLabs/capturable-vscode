import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectImageMime,
  extensionForContentType,
  FileAccessError,
  readWorkspaceFile,
  resolveWorkspacePath,
  writeOutputFile,
} from "../src/files.js";

describe("files", () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "capturable-files-"));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("resolves relative paths against the first workspace root", () => {
    const abs = resolveWorkspacePath([root], path.join("sub", "img.png"));
    expect(abs).toBe(path.join(root, "sub", "img.png"));
  });

  it("rejects paths escaping the workspace via ..", () => {
    expect(() => resolveWorkspacePath([root], path.join("..", "outside.png"))).toThrow(FileAccessError);
  });

  it("rejects absolute paths outside all roots", () => {
    const outside = path.join(os.tmpdir(), "definitely-not-in-root", "x.png");
    expect(() => resolveWorkspacePath([root], outside)).toThrow(FileAccessError);
  });

  it("accepts absolute paths inside a secondary root", () => {
    const abs = resolveWorkspacePath([path.join(root, "a"), path.join(root, "b")], path.join(root, "b", "x.png"));
    expect(abs).toBe(path.join(root, "b", "x.png"));
  });

  it("detects supported image MIME types and rejects others", () => {
    expect(detectImageMime("photo.JPG")).toBe("image/jpeg");
    expect(detectImageMime("logo.png")).toBe("image/png");
    expect(detectImageMime("art.webp")).toBe("image/webp");
    expect(() => detectImageMime("clip.gif")).toThrow(FileAccessError);
    expect(() => detectImageMime("doc.pdf")).toThrow(FileAccessError);
  });

  it("maps content types to file extensions", () => {
    expect(extensionForContentType("video/mp4")).toBe(".mp4");
    expect(extensionForContentType("image/png; charset=binary")).toBe(".png");
    expect(extensionForContentType("application/x-unknown")).toBe(".bin");
  });

  it("reads workspace files and rejects empty ones", async () => {
    const file = path.join(root, "img.png");
    await fs.writeFile(file, Buffer.from([1, 2, 3]));
    const read = await readWorkspaceFile([root], "img.png");
    expect(read.fileSizeBytes).toBe(3);

    const empty = path.join(root, "empty.png");
    await fs.writeFile(empty, Buffer.alloc(0));
    await expect(readWorkspaceFile([root], "empty.png")).rejects.toThrow(FileAccessError);
  });

  it("writes outputs without clobbering existing files", async () => {
    const first = await writeOutputFile({
      workspaceRoots: [root],
      outputDir: "out",
      baseName: "capturable-job_1",
      extension: ".png",
      bytes: new Uint8Array([1]),
    });
    const second = await writeOutputFile({
      workspaceRoots: [root],
      outputDir: "out",
      baseName: "capturable-job_1",
      extension: ".png",
      bytes: new Uint8Array([2]),
    });
    expect(first).not.toBe(second);
    expect(first).toContain(path.join(root, "out"));
    await expect(fs.readFile(second)).resolves.toEqual(Buffer.from([2]));
  });

  it("refuses explicit output paths outside the workspace", async () => {
    await expect(
      writeOutputFile({
        workspaceRoots: [root],
        outputDir: "out",
        baseName: "x",
        extension: ".png",
        bytes: new Uint8Array([1]),
        explicitRelativePath: path.join("..", "evil.png"),
      }),
    ).rejects.toThrow(FileAccessError);
  });
});
