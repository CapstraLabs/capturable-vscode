import fs from "node:fs/promises";
import path from "node:path";

export class FileAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileAccessError";
  }
}

/** MIME types the Capturable upload endpoint accepts for images. */
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
};

function isWithin(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  if (rel === "") return true;
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return true;
}

/**
 * Resolve a user/agent-supplied path against the workspace roots and reject
 * anything that escapes them. Relative paths resolve against the first root.
 */
export function resolveWorkspacePath(workspaceRoots: string[], inputPath: string): string {
  const firstRoot = workspaceRoots[0];
  if (!firstRoot) throw new FileAccessError("No workspace roots configured.");
  const abs = path.isAbsolute(inputPath) ? path.normalize(inputPath) : path.resolve(firstRoot, inputPath);
  // Case-insensitive comparison on Windows.
  const norm = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p);
  const allowed = workspaceRoots.some((root) => isWithin(norm(path.resolve(root)), norm(abs)));
  if (!allowed) {
    throw new FileAccessError(
      `Path "${inputPath}" is outside the allowed workspace folders. Only files inside the workspace can be used.`,
    );
  }
  return abs;
}

export function detectImageMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) {
    throw new FileAccessError(
      `Unsupported image type "${ext}". Supported: ${Object.keys(IMAGE_MIME_BY_EXT).join(", ")}.`,
    );
  }
  return mime;
}

export function extensionForContentType(contentType: string): string {
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return MIME_TO_EXT[base] ?? ".bin";
}

export async function readWorkspaceFile(
  workspaceRoots: string[],
  inputPath: string,
): Promise<{ absolutePath: string; bytes: Uint8Array; fileSizeBytes: number }> {
  const absolutePath = resolveWorkspacePath(workspaceRoots, inputPath);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await fs.readFile(absolutePath));
  } catch {
    throw new FileAccessError(`Could not read file "${inputPath}". Check that it exists and is readable.`);
  }
  if (bytes.byteLength === 0) {
    throw new FileAccessError(`File "${inputPath}" is empty.`);
  }
  return { absolutePath, bytes, fileSizeBytes: bytes.byteLength };
}

/**
 * Compute a non-clobbering output path inside the workspace output directory
 * and write the bytes there. Returns the absolute path written.
 */
export async function writeOutputFile(input: {
  workspaceRoots: string[];
  outputDir: string;
  baseName: string;
  extension: string;
  bytes: Uint8Array;
  explicitRelativePath?: string;
}): Promise<string> {
  const firstRoot = input.workspaceRoots[0];
  if (!firstRoot) throw new FileAccessError("No workspace roots configured.");

  let target: string;
  if (input.explicitRelativePath) {
    target = resolveWorkspacePath(input.workspaceRoots, input.explicitRelativePath);
  } else {
    const dir = path.resolve(firstRoot, input.outputDir);
    const safeBase = input.baseName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "asset";
    target = path.join(dir, `${safeBase}${input.extension}`);
    let counter = 1;
    while (await exists(target)) {
      target = path.join(dir, `${safeBase}-${counter}${input.extension}`);
      counter += 1;
    }
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, input.bytes);
  return target;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
