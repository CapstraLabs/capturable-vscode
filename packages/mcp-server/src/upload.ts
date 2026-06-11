import path from "node:path";
import type { CapturableApiClient } from "./api-client.js";
import { detectImageMime, readWorkspaceFile } from "./files.js";

/**
 * Upload a local workspace image to Capturable as a ready asset:
 * presigned upload-url → PUT bytes → confirm-upload (virus scan + ready).
 */
export async function uploadLocalImage(input: {
  client: CapturableApiClient;
  workspaceRoots: string[];
  projectId: string;
  localPath: string;
}): Promise<{ assetId: string; absolutePath: string; fileSizeBytes: number; mimeType: string }> {
  const { client, workspaceRoots, projectId, localPath } = input;
  const file = await readWorkspaceFile(workspaceRoots, localPath);
  const mimeType = detectImageMime(file.absolutePath);

  const presigned = await client.createUploadUrl(projectId, {
    mimeType,
    assetType: "image",
    filename: path.basename(file.absolutePath),
    fileSizeBytes: file.fileSizeBytes,
  });

  await client.putToUploadUrl(presigned.uploadUrl, file.bytes, mimeType);
  await client.confirmUpload(projectId, presigned.assetId);

  return {
    assetId: presigned.assetId,
    absolutePath: file.absolutePath,
    fileSizeBytes: file.fileSizeBytes,
    mimeType,
  };
}
