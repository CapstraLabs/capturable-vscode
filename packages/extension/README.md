# Capturable — AI Image & Video Generation

Generate AI images and videos **from the files already in your workspace**, powered by [Capturable](https://capturable.ai).

- **Ask your AI agent.** Copilot agent mode gets nine Capturable tools automatically via a built-in MCP server: *"Animate `products/jacket.jpg` into a 9:16 clip with slow studio rotation"* — the result lands in `capturable/outputs/`.
- **Right-click an image** in the Explorer → **Capturable: Animate Image into Video…**
- **Works with Claude Code and Cursor too** — one command writes the MCP config for them.

## Features

| | |
|---|---|
| 🎬 Image → video | Animate any local `.png`/`.jpg`/`.webp` with a motion prompt |
| 🖼️ Text → image | Generate images, optionally guided by local reference photos |
| 📽️ Prompt → full video | Plan (free) then render multi-scene videos |
| 🤖 Agent tools (MCP) | `capturable_generate_image`, `capturable_animate_image`, `capturable_create_video`, … |
| 💳 Cost safety | Credit estimate + confirmation before every job, optional per-job cap |
| 📋 Jobs view | Track running generations, save results into the workspace |

## Getting started

1. Create an API key at [capturable.ai/settings/api-keys](https://capturable.ai/settings/api-keys) — free accounts work out of the box and generate with the flagship **Capturable Gen 2** models; paid plans unlock every model and higher limits.
2. Run **Capturable: Sign In with API Key**.
3. Right-click an image, or ask Copilot/Claude to generate something.

Your key is stored in VS Code Secret Storage — never in settings or config files. The extension only ever talks to the Capturable API.

## Claude Code / Cursor

- **Capturable: Set Up for Claude Code** writes `.mcp.json` in your project root.
- **Capturable: Set Up for Cursor** writes `.cursor/mcp.json`.

Both reference `${CAPTURABLE_API_KEY}`; terminals inside the editor have it set automatically after sign-in.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| `capturable.apiBaseUrl` | `https://api.capturable.ai` | Self-hosted / dev override |
| `capturable.outputDirectory` | `capturable/outputs` | Where generated assets are saved |
| `capturable.maxCreditsPerJob` | `null` | Refuse jobs estimated above this many credits |

## Open source

MIT-licensed: [github.com/capturable/vscode](https://github.com/capturable/vscode)
