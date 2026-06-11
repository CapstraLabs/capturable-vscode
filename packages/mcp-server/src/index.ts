/**
 * Library entry — pure re-exports, no side effects.
 * The stdio CLI lives in `cli.ts` (`capturable-mcp` bin).
 */
export { CapturableApiClient, CapturableApiError } from "./api-client.js";
export type {
  AvailableModel,
  AvailableModelsResponse,
  CreditBalance,
  GenerationJobRequest,
  GenerationJobResponse,
  IntegrationsModelsResponse,
  JobStatusResponse,
  PipelineStatusResponse,
  QuoteRequest,
  QuoteResponse,
  UploadUrlRequest,
  UploadUrlResponse,
  VideoModelInfo,
} from "./api-client.js";
export { loadConfigFromEnv, ConfigError, DEFAULT_API_BASE_URL, DEFAULT_OUTPUT_DIR } from "./config.js";
export type { ServerConfig } from "./config.js";
export { createCapturableMcpServer, SERVER_NAME, SERVER_VERSION } from "./server.js";
export { uploadLocalImage } from "./upload.js";
export {
  FileAccessError,
  detectImageMime,
  extensionForContentType,
  readWorkspaceFile,
  resolveWorkspacePath,
  writeOutputFile,
} from "./files.js";
