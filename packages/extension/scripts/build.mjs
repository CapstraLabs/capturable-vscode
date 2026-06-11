import * as esbuild from "esbuild";

// Extension host bundle (CommonJS, `vscode` provided by the host).
await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node18",
  outfile: "dist/extension.js",
  external: ["vscode"],
  sourcemap: true,
  logLevel: "info",
});

// Standalone MCP server bundle, spawned as `node dist/mcp-server.js`.
await esbuild.build({
  entryPoints: ["src/mcp-entry.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node18",
  outfile: "dist/mcp-server.js",
  sourcemap: true,
  logLevel: "info",
});
