# @capturable/mcp-server

MCP (Model Context Protocol) server for [Capturable](https://capturable.ai) — lets any MCP-capable AI agent (Claude Code, Claude Desktop, GitHub Copilot, Cursor, Windsurf) generate AI images and videos, including from files on your machine.

## Setup

1. Create an API key at [capturable.ai/settings/api-keys](https://capturable.ai/settings/api-keys) — free accounts work out of the box and generate with the flagship **Capturable Gen 2** models; paid plans unlock every model and higher limits.
2. Add the server to your agent.

**Claude Code** (`.mcp.json` in your project, or `claude mcp add`):

```json
{
  "mcpServers": {
    "capturable": {
      "command": "npx",
      "args": ["-y", "@capturable/mcp-server"],
      "env": { "CAPTURABLE_API_KEY": "${CAPTURABLE_API_KEY}" }
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`): same `mcpServers` shape as above.

**VS Code + Copilot**: install the [Capturable extension](https://marketplace.visualstudio.com/items?itemName=capturable.capturable-vscode) instead — zero config.

## Tools

| Tool | Purpose |
|---|---|
| `capturable_generate_image` | Image from a prompt, optionally guided by local reference images |
| `capturable_animate_image` | Local image → short AI video (first-frame animation) |
| `capturable_plan_video` | Prompt → costed multi-scene plan (free, review before spending) |
| `capturable_create_video` | Plan + auto-approve + render a full video pipeline |
| `capturable_job_status` | Poll a job or pipeline |
| `capturable_save_asset` | Download a finished asset into the workspace |
| `capturable_list_models` | Models available on your plan, with costs |
| `capturable_quote` | Authoritative cost quote before generating |
| `capturable_credits` | Credit balance |

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `CAPTURABLE_API_KEY` | — (required) | Your `aicl_…` API key |
| `CAPTURABLE_API_BASE_URL` | `https://api.capturable.ai` | Override for self-hosted |
| `CAPTURABLE_WORKSPACE_ROOTS` | cwd | Allowed root folders (path-delimiter separated) |
| `CAPTURABLE_OUTPUT_DIR` | `capturable/outputs` | Where downloaded assets are written (workspace-relative) |
| `CAPTURABLE_MAX_CREDITS_PER_JOB` | unset | Refuse jobs estimated above this many credits |

File access is sandboxed: only files inside the workspace roots can be uploaded, and outputs are only written inside them.

## License

MIT
