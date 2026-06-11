# Capturable for VS Code

Open-source monorepo for the [Capturable](https://capturable.ai) editor integration: generate AI images and videos from files in your workspace, driven by your in-editor AI agent (Copilot, Claude Code, Cursor) or directly from the UI.

All generation runs through the Capturable public API with your own API key — this repo contains no provider keys and no business logic.

## Packages

| Package | What it is |
|---|---|
| [`packages/mcp-server`](packages/mcp-server) | `@capturable/mcp-server` — standalone MCP server (npm, stdio). Works with any MCP client: Claude Code, Claude Desktop, Copilot, Cursor, Windsurf. |
| [`packages/extension`](packages/extension) | `capturable-vscode` — the VS Code extension. Bundles the MCP server, registers it with Copilot agent mode automatically, and adds native UX (right-click image → video, jobs view, credit balance). |

## Development

```bash
pnpm install
pnpm build        # tsc (mcp-server) + esbuild bundles (extension)
pnpm test         # vitest: unit + MCP end-to-end against a mock API
pnpm lint
pnpm typecheck
pnpm package      # produce capturable-vscode.vsix
```

Requires Node 18+ and pnpm 9+.

To run the extension from source: open `packages/extension` in VS Code, `pnpm build`, then F5 (Run Extension).

To run the MCP server standalone:

```bash
CAPTURABLE_API_KEY=aicl_... npx @capturable/mcp-server
```

## Architecture

See [STRATEGY.md](STRATEGY.md) for the full design. Summary:

- The MCP server is the single integration core; the extension is the delivery vehicle.
- The server runs locally with workspace-scoped filesystem access: local images are uploaded via the Capturable presigned-upload flow, generated assets are written back into the workspace.
- Every generation is cost-estimated first and gated by an optional per-job credit cap.
- API keys live in VS Code SecretStorage (extension) or env vars (standalone) — never in committed config files.

## License

MIT
