# Capturable for VS Code — Extension Strategy

Open-source VS Code extension that lets users prompt Claude, Copilot, Cursor, or any in-editor AI agent to generate images and videos from files in their workspace. All generation runs through the Capturable public API — the extension ships zero provider keys and zero business logic.

---

## 1. The core insight: MCP-first, extension as the delivery vehicle

Users say "their Claude or other AI" — that means we cannot bet on a single AI surface. The integration landscape in-editor today:

| AI surface | How it consumes tools |
|---|---|
| GitHub Copilot agent mode (VS Code) | MCP servers + extension-registered LM tools |
| Claude Code (terminal + VS Code ext) | MCP via `.mcp.json` / `claude mcp add-json` |
| Cursor / Windsurf agents | MCP via their own `mcp.json` configs |
| Claude Desktop | MCP via `claude_desktop_config.json` |

**One MCP server covers all of them.** So the architecture is:

1. **`@capturable/mcp-server`** — a standalone, open-source npm package (stdio transport, Node 18+). This is where all tools live. Usable by *anyone*, even without VS Code (`npx @capturable/mcp-server`).
2. **`capturable.capturable-vscode`** — the marketplace extension. It bundles the MCP server and registers it via `vscode.lm.registerMcpServerDefinitionProvider` (`contributes.mcpServerDefinitionProviders` in `package.json`). The moment a user installs the extension, Copilot agent mode discovers the tools automatically — no `mcp.json`, no manual setup.
3. For non-Copilot agents, the extension contributes **one-click setup commands**: "Capturable: Set up for Claude Code" (writes/merges `.mcp.json` in the project root), and equivalents for Cursor (`.cursor/mcp.json`) and the user-profile scope. The API key is injected via env var reference, never written to the JSON file.

This mirrors the OpenClaw plugin strategy already specced in `aicliplabs/docs/30-platform-integrations-and-marketplace-strategy.md` (INT-009…INT-015) — same tool taxonomy, same typed API client design, different host.

---

## 2. The killer feature: local-file-aware generation

Every competitor's "AI image tool" makes you describe things from scratch. Our differentiator is that the MCP server runs **locally with filesystem access**, so the agent can:

- "Animate `./products/jacket-front.jpg` into a 5-second 9:16 video" → server reads the file, uploads it as an asset, runs `image_to_video`, downloads the result next to the source.
- "Generate hero images for every product photo in `./assets/raw/`" → batch workflow over a glob.
- "Take my logo at `brand/logo.png` and produce a branded intro clip."

Outputs land back in the workspace (default `./capturable/outputs/`, configurable), so generated media is immediately usable in the user's project — that's the "content generation is very fast" loop.

### Asset upload flow

```
agent calls tool with local path
  → MCP server validates path is inside workspace roots
  → uploads file to Capturable assets API
  → uses returned assetId as firstFrameAssetId / referenceImageAssetIds
  → enqueues generation job (202 + jobId)
  → polls job status, reports MCP progress notifications
  → downloads finished asset into workspace
```

**API gap to close (ticket VSX-000):** `/v1/integrations` today has `assets/ingest-url` (remote URL only). We need a direct upload path for local files — either `POST /v1/integrations/assets/upload` (multipart) or a presigned-URL pair (`POST /v1/integrations/assets/presign` + PUT). Presigned is preferred: keeps large media off the API tier.

---

## 3. Tool surface (MCP tools)

Mirror the OpenClaw naming so docs, prompts, and support stay consistent:

| Tool | Backing API | Notes |
|---|---|---|
| `capturable_generate_image` | `POST /v1/projects/:id/generation-jobs` (`text_to_image`, `image_edit`) | Accepts optional local reference-image paths |
| `capturable_animate_image` | same (`image_to_video`) | Local image path → video; the hero tool |
| `capturable_quick_video` | `POST /v1/integrations/videos/quick` | Prompt → planned, auto-approved, rendered pipeline |
| `capturable_plan_video` | `POST /v1/integrations/plan` | Returns costed scene plan for agent review before spending credits |
| `capturable_job_status` | `GET /v1/jobs/:id`, `GET /v1/integrations/pipelines/:id` | One status tool for both jobs and pipelines |
| `capturable_list_models` | `GET /v1/integrations/models` | Plan-eligible models + per-unit costs |
| `capturable_quote` | `POST /v1/integrations/quote` | Cost preview — agents should call before generating |
| `capturable_credits` | `GET /v1/credits/balance` | Balance check |
| `capturable_save_asset` | signed `/o/:token` URLs | Download a finished asset into the workspace |

Design rules for the tools:

- **Always quote before spending.** Tool descriptions instruct the agent to call `capturable_quote` first for anything > trivial cost; generation tools echo `estimatedCredits` in their response.
- **Async-native.** Generation tools return immediately with `jobId` + human-readable status; the agent polls with `capturable_job_status`. No tool blocks longer than ~10 s.
- **Idempotency keys** on every enqueue (the API already supports them) so agent retries never double-charge.
- **Path safety.** File-path arguments are resolved against MCP workspace roots and rejected if they escape them.

---

## 4. Native extension UX (beyond the AI tools)

The extension should be useful even before the user opens a chat:

- **Explorer context menu**: right-click an image → "Capturable: Animate this image…", "Generate variations…". Prefills a quick-pick flow (model, aspect ratio, duration) → enqueues → progress in the status bar.
- **Jobs view** (tree view in the activity bar): running/finished jobs, click to preview.
- **Media preview webview**: render finished images/videos inline; "Save to workspace" button.
- **Status bar**: credit balance (from `GET /v1/credits/balance`, cached, click to refresh / open dashboard).
- **Walkthrough** (`contributes.walkthroughs`): get an API key → paste it → run your first generation → set up Claude Code. This is the onboarding funnel.

---

## 5. Auth & security

- **API key (`aicl_…`, `X-Api-Key` header)** is the only credential. Created in the Capturable dashboard (`POST /v1/api-keys`, session-auth); the extension's sign-in command opens `https://capturable.ai/settings/api-keys` in the browser and prompts for a paste.
- Stored in **`vscode.SecretStorage`** — never in `settings.json`, never in any `mcp.json` we write (env-var indirection only).
- The bundled MCP server receives the key via environment from `resolveMcpServerDefinition`.
- On setup, call `GET /v1/api-keys/access` to verify the plan gate and show a friendly upsell if the org isn't eligible.
- The extension never talks to AI providers directly — only `api.capturable.ai` (configurable base URL for self-hosted/dev). This keeps us compliant with our own security rules and makes open-sourcing safe.

**Product decision (RESOLVED):** API access is no longer hard-gated to Pro+. `api-plan-access.ts` now grants every non-readonly org an API mode: **`full`** (Pro+/enterprise — every plan-eligible model and pipeline) or **`gen2_only`** (free and sub-Pro plans — generation pinned to the self-hosted `capturable-gen2` provider, so a non-paying user can never trigger aggregator spend). The dedicated `gen2` provider tier (migration `0083_gen2_provider_tier.sql`) keeps all aggregator-backed providers (Kling, Veo, GPT-Image, Gemini, Grok, ElevenLabs, Sora, HeyGen) in paid tiers, and `plan-limits.ts` denies unmapped providers by default. The extension needs no client-side gating: `available-models` is already plan-filtered, so free users simply see Gen 2 models only.

---

## 6. Repo layout & open-source posture

```
vscode/
├── STRATEGY.md                  # this document
├── package.json                 # workspace root (pnpm), shared tooling
├── packages/
│   ├── mcp-server/              # @capturable/mcp-server (also published to npm)
│   │   ├── src/
│   │   │   ├── index.ts         # stdio entry
│   │   │   ├── api-client.ts    # typed client — same contract as OpenClaw INT-009
│   │   │   └── tools/           # one file per tool
│   │   └── tests/
│   └── extension/               # the VS Code extension
│       ├── src/
│       │   ├── extension.ts     # activate(): register MCP provider, commands, views
│       │   ├── auth.ts          # SecretStorage + access check
│       │   ├── mcp-provider.ts  # McpServerDefinitionProvider
│       │   ├── setup/           # claude/.mcp.json + cursor writers
│       │   └── views/           # jobs tree, preview webview, status bar
│       └── tests/
└── .github/workflows/release.yml
```

- License: **MIT**. Public GitHub repo (`capturable/vscode` or similar) — this folder is the source of truth, mirrored out.
- The typed API client should be shared (or copy-aligned) with the OpenClaw plugin client: same `CapturableApiError`, same retry policy (1 retry on 5xx, 2 s backoff, 30 s timeout, no retry on 4xx).
- Tests: vitest + msw-style HTTP mocks for the API client and every tool (per `testing.mdc` provider-adapter pattern); `@vscode/test-electron` smoke test for activation.

---

## 7. Distribution

Publish to **both registries** — they have disjoint audiences:

| Registry | Reaches | Tooling |
|---|---|---|
| VS Code Marketplace | VS Code + Copilot users | `vsce publish` (`VSCE_PAT`) |
| Open VSX | Cursor, Windsurf, VSCodium, Kiro, Gitpod | `ovsx publish` (`OVSX_PAT`) |

Cursor/Windsurf pull exclusively from Open VSX, and anecdotally Open VSX can outperform the MS marketplace for AI-adjacent tooling. Automate both with `HaaLeo/publish-vscode-extension` in one GitHub Actions release workflow, plus `npm publish` for the MCP server.

Marketplace listing essentials: animated GIF of "right-click image → video appears in workspace", keywords (`ai`, `video generation`, `image generation`, `mcp`, `copilot`, `claude`, `text-to-video`), categories `AI` + `Chat`, and a README that doubles as docs.

---

## 8. Phased delivery (tickets)

| Ticket | Scope | Depends on |
|---|---|---|
| **VSX-000** | API: presigned asset upload for `/v1/integrations` + (decision) extension-tier API key access | — |
| **VSX-001** | Scaffolding: pnpm workspace in `vscode/`, tsconfig strict, eslint, vitest, CI | — |
| **VSX-002** | `@capturable/mcp-server`: API client + auth + `capturable_list_models`, `capturable_quote`, `capturable_credits`, `capturable_job_status` | VSX-001 |
| **VSX-003** | Generation tools: `capturable_generate_image`, `capturable_animate_image`, `capturable_quick_video`, `capturable_plan_video`, `capturable_save_asset` + local file upload | VSX-000, VSX-002 |
| **VSX-004** | Extension shell: activation, SecretStorage auth, MCP definition provider, walkthrough | VSX-002 |
| **VSX-005** | Cross-agent setup commands: Claude Code `.mcp.json`, Cursor, user-profile scope | VSX-004 |
| **VSX-006** | Native UX: explorer context menu, jobs tree view, preview webview, credits status bar | VSX-004 |
| **VSX-007** | Release pipeline: vsce + ovsx + npm publish workflow, marketplace assets, README/docs | VSX-003–006 |

MVP = VSX-000 → VSX-004 (installable extension whose tools work in Copilot agent mode + Claude Code). VSX-005/006 fast-follow.

---

## 9. Risks & open questions

1. **Plan gate vs. adoption** (see §5) — biggest strategic decision; everything else is engineering.
2. **Upload endpoint** — blocked on VSX-000; until then only `ingest-url` (remote files) works, which guts the local-file story.
3. **MCP server definition provider API** requires a recent VS Code (`engines.vscode` ≥ the version that stabilized `lm.registerMcpServerDefinitionProvider`); pin and verify at scaffold time.
4. **Cursor MCP discovery** differs from VS Code's — the extension's MCP provider registration is VS Code/Copilot-specific, so on Cursor the `.cursor/mcp.json` setup command is the path. Test in Cursor explicitly before launch.
5. **Cost-control UX** — an agent loop that fires 20 generations is a support nightmare. Mitigations: quote-first tool descriptions, per-key rate limits (already 1000 req/min server-side), and an optional extension setting `capturable.maxCreditsPerJob` enforced client-side in the MCP server.
