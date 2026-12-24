# AI Image Generation - Claude Skill + MCP

AI-powered image generation using Google Gemini or OpenAI (gpt-image-2.6-sunburst), integrated with Claude Code.

## Features

- Generate images from text prompts using Google Gemini or OpenAI (gpt-image-2.6-sunburst by default)
- **Dual-provider support**: model name routes the request automatically (gpt-image* → OpenAI, everything else → Gemini; dall-e* shut down on 2026-05-12)
- Proactive Claude skill suggests images for websites, presentations, and more
- Opt-in specialized workflows for narrower production pipelines, without adding them to every installation
- **Two execution modes**: CLI script (skill-only) or MCP server (protocol-based)
- Configurable aspect ratios (1:1, 16:9, 9:16, etc.)
- Multiple model support (quality vs speed) across both providers
- Optional reference images to guide generation (up to 5, PNG/JPEG/WebP) on both providers
- Inpainting with a PNG mask, plus `background` and `outputFormat` control (including animated GIF and SVG), on OpenAI models
- Images saved to disk within the configured output directory, with file paths returned
- MCP server speaks the MCP 2026-07-28 spec, with backward compatibility for older MCP clients

## Prerequisites

- Google Gemini API key ([Get one here](https://aistudio.google.com/apikey)) and/or an OpenAI API key ([Get one here](https://platform.openai.com/api-keys)) — at least one is required
- Node.js 20+ (only for manual installation)

## Installation

### Quick Install (Claude Code Plugin)

The plugin installs the **core image-generation skill + CLI + MCP server** in one step—no separate configuration needed. Specialized workflows are intentionally opt-in.

```bash
# Add the marketplace
/plugin marketplace add guinacio/claude-image-gen

# Install the plugin
/plugin install media-pipeline@media-pipeline-marketplace
```

Or install directly from GitHub:

```bash
/plugin install guinacio/claude-image-gen
```

Once installed:
- **Core skill** uses the bundled CLI script (no MCP overhead)
- **MCP server** is also available for direct tool calls
- **Specialized workflows** are not auto-installed; add only the ones you need

> **Tip:** Since the skill runs the CLI directly, you can disable the MCP server in Claude Code's MCP list to reduce startup overhead. The skill will continue to work without it.

---

### Quick Install (Claude Desktop Extension)

For Claude Desktop users, install the pre-built extension:

1. Download `media-pipeline.mcpb` from [Releases](https://github.com/guinacio/claude-image-gen/releases)
2. Open Claude Desktop
3. Go to **Settings** → **Extensions** → **Advanced settings**
4. Click **Install Extension** and select the `.mcpb` file
5. Enter your Gemini and/or OpenAI API key when prompted (at least one is required)

---

### Manual Installation

For developers who want to customize or build from source:

#### 1. Build the MCP Server

```bash
cd mcp-server
npm install
npm run bundle
```

#### 2. Use the Standalone CLI

```bash
cd mcp-server
GEMINI_API_KEY=your-api-key-here node build/cli.bundle.js \
  --prompt "Landing page hero image for a fintech startup" \
  --aspect-ratio "16:9"
```

The CLI routes to Gemini or OpenAI based on the model name and returns structured JSON on stdout. It does not require the MCP server layer.
Any custom output path must still remain inside the configured output directory.

To run the CLI from any folder, install it as a command from the repository root:

```bash
npm install -g ./mcp-server
media-pipeline-cli --help
```

Installing a local folder globally links to it, so later builds of the clone are picked up without reinstalling. The CLI reads its settings from environment variables (see [Configuration](#configuration)), so set at least one API key in your shell or system environment.

#### 3. Add to Claude Code

**Option A: Using MCP server**

```bash
claude mcp add --transport stdio media-pipeline \
  --env GEMINI_API_KEY=your-api-key-here \
  -- node /path/to/claude-image-gen/mcp-server/build/bundle.js
```

The `--` separates Claude CLI flags from the server command.

**Option B: Manual config**

Add to your Claude Code config (`~/.claude.json`):

```json
{
  "mcpServers": {
    "media-pipeline": {
      "command": "node",
      "args": ["/path/to/claude-image-gen/mcp-server/build/bundle.js"],
      "env": {
        "GEMINI_API_KEY": "${GEMINI_API_KEY}",
        "GEMINI_DEFAULT_MODEL": "${GEMINI_DEFAULT_MODEL:-gemini-3-pro-image}",
        "OPENAI_API_KEY": "${OPENAI_API_KEY}",
        "OPENAI_DEFAULT_MODEL": "${OPENAI_DEFAULT_MODEL:-gpt-image-2.6-sunburst}",
        "IMAGE_PROVIDER": "${IMAGE_PROVIDER:-gemini}",
        "IMAGE_OUTPUT_DIR": "${IMAGE_OUTPUT_DIR:-~/generated-images}",
        "REQUEST_TIMEOUT_MS": "${REQUEST_TIMEOUT_MS:-180000}",
        "MEDIA_PIPELINE_LOG_LEVEL": "${MEDIA_PIPELINE_LOG_LEVEL:-info}"
      }
    }
  }
}
```

The `${VAR:-default}` syntax uses environment variables with fallback defaults.

**Running Claude Code inside the clone:** the repository's own `.mcp.json` is the plugin's server definition, and its path uses `${CLAUDE_PLUGIN_ROOT}`, which is only set when the repository is installed as a plugin. In a session opened in the clone, Claude Code loads it as a project server that takes the place of the `media-pipeline` server configured above, and it fails with `Cannot find module '…${CLAUDE_PLUGIN_ROOT}…bundle.js'`. To keep using your own config there, trust the folder, then disable the project server in `.claude/settings.local.json` (ignored by git; Claude Code reads that file in a trusted folder) and restart Claude Code:

```json
{
  "disabledMcpjsonServers": ["media-pipeline"]
}
```

#### 4. Install Skill Manually (Optional)

If not using the plugin:

```bash
cp -r skills/image-generation ~/.claude/skills/
```

Outside the plugin, the skill runs the `media-pipeline-cli` command, so install the CLI as a command first (step 2).

#### 5. Install a Specialized Workflow (Optional)

Specialized workflows live outside `skills/`, so the plugin does not discover
or install them automatically. The current character-reference workflow is for
dressing Blender character renders and preparing garments for image-to-3D tools.

From a cloned repository:

```bash
python -m pip install -r optional-workflows/character-reference-sheets/requirements.txt
cp -r optional-workflows/character-reference-sheets ~/.claude/skills/
```

Built a specialized workflow of your own? See [Contributing a Specialized Workflow](#contributing-a-specialized-workflow).

#### 6. Build Extension from Source (Optional)

To create your own `.mcpb` extension for Claude Desktop:

```bash
cd mcp-server
npm install -g @anthropic-ai/mcpb
npm run pack:mcpb
```

This creates `mcp-server/media-pipeline.mcpb` using bundled runtime entry points for both the MCP server and the standalone CLI.

The packed extension is committed to the repo and served from the Releases page, so it must not fall behind source. `pack:mcpb` records a hash of every packed file in `mcp-server/mcpb-contents.json`, and `npm test` recomputes them — change the source without repacking and the suite fails. The archive itself is not byte-reproducible (zip stores timestamps), which is why the inputs are hashed rather than the `.mcpb`.

#### Versioning

`mcp-server/package.json` is the single source of truth for the version. `mcp-server/manifest.json`, `mcp-server/package-lock.json`, `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` are all derived from it — never edit their version fields by hand.

To bump:

```bash
cd mcp-server && npm version minor --no-git-tag-version
```

`npm version` updates `package.json` and the lockfile, then the `version` lifecycle script propagates it to the remaining manifests and stages them. `npm run sync:version` does the same propagation on its own, and `npm run check:version` reports drift without writing. Both `npm test` and `npm run pack:mcpb` fail on drift, so a release cannot ship with mismatched manifests.

## Usage

### Direct Tool Usage

```
Use create_asset to create a hero image for a tech startup website
```

### With the Skill

The skill will proactively suggest image generation when:
- Building websites with hero sections
- Creating presentations
- Working with placeholder images
- Developing marketing materials

## Configuration

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GEMINI_API_KEY` | At least one of `GEMINI_API_KEY` / `OPENAI_API_KEY` | - | Your Gemini API key |
| `GEMINI_DEFAULT_MODEL` | No | `gemini-3-pro-image` | Default Gemini model to use |
| `OPENAI_API_KEY` | At least one of `GEMINI_API_KEY` / `OPENAI_API_KEY` | - | Your OpenAI API key |
| `OPENAI_DEFAULT_MODEL` | No | `gpt-image-2.6-sunburst` | Default OpenAI model to use |
| `IMAGE_PROVIDER` | No | `gemini` | Provider (`gemini` or `openai`) used when a request omits `model` |
| `IMAGE_OUTPUT_DIR` | No | `~/generated-images` | Where to save images. Left unset, the MCP server writes to `generated-images` in your home directory — not the current directory, since a server launched by Claude Desktop/Code has an unpredictable working directory. Relative paths are resolved against that working directory. `~`, `$HOME`, and `%USERPROFILE%` are expanded. The bundled plugin config (`.mcp.json`) sets `./generated-images` explicitly, and the CLI defaults to the current directory instead (see `--output-dir`) |
| `REQUEST_TIMEOUT_MS` | No | `180000` | Request timeout for both Gemini and OpenAI. `GEMINI_REQUEST_TIMEOUT_MS` is still read when this one is unset. Claude Desktop stops a tool call at 240 seconds; the extension setting is capped there. The default was `60000` before the default model moved to `gpt-image-2.6-sunburst`, which took 30 to 60 seconds per 1024x1024 image in testing; SVG took about 2.5 minutes. If you set a lower value, or the Claude Desktop extension kept its old one, raise it (or pass the CLI `--timeout-ms`). Claude Code's own cap is `MCP_TOOL_TIMEOUT` |
| `MEDIA_PIPELINE_LOG_LEVEL` | No | `info` | Stderr logging level |

### Providers

The server is dual-provider: it routes each request to Google Gemini or OpenAI (`gpt-image-2.6-sunburst` by default) automatically based on the `model` name — models starting with `gpt-image` go to OpenAI, everything else goes to Gemini. `dall-e-2` and `dall-e-3` were shut down on 2026-05-12 and are rejected before a request is sent. When a request omits `model` entirely, `IMAGE_PROVIDER` selects which provider's default model is used.

- **Aspect ratios on OpenAI**: OpenAI image models only support `1024x1024`, `1536x1024`, and `1024x1536`. Requested aspect ratios are mapped to the nearest supported size, and if the mapping isn't exact the response includes a warning describing the substitution.
- **Reference images**: supported on both providers — pass up to 5 reference image paths to guide generation.
- **`size`**: OpenAI models only. An exact `WIDTHxHEIGHT` (or `auto`) that replaces the aspect ratio mapping above. Refused locally unless both sides are multiples of 16, neither edge exceeds 3840, and the ratio is between 1:3 and 3:1. The GIF frame-sheet budget is left to the API.
- **`mask`, `background`, `outputFormat`, `complexity`, `frameCount`, `frameDurationMs`, `svgModel`, `svgReasoningEffort`**: OpenAI models only — Gemini models reject them.
  - `mask` takes an absolute path to a PNG whose transparent areas are the region the model repaints; everything else is preserved from the base image. It requires `referenceImages`, and [OpenAI documents](https://developers.openai.com/api/docs/guides/image-generation) the mask as needing an alpha channel and the same dimensions as the base image. Checked locally: the file really is a PNG, it is under the API's 4MB mask limit (masks are capped well below reference images, whose limit here is 20MB), and it is not fully opaque — an opaque mask marks nothing, so it is rejected before the request is sent. Left to the API: the dimension match, and whether a PNG carrying transparency in a `tRNS` chunk instead of an alpha channel is accepted — that case is sent with a warning rather than blocked.
  - `background` (`auto`, `transparent`, `opaque`) chooses how the background is handled. `transparent` needs an alpha-capable `outputFormat`, so `png` is selected automatically when `outputFormat` is omitted. `gpt-image-2` rejects `transparent`, and that combination is refused before the request is sent. `gpt-image-2.6-sunburst` and `gpt-image-2.6-flare` accept it: checked on 2026-12-24, both returned a PNG with a real alpha channel. The subject came back at about 253 of 255 alpha, so threshold the alpha if you need it fully opaque. For any other model the request is sent and a refusal comes back as the API's own reason.
  - `outputFormat` (`png`, `jpeg`, `webp`, `gif`, `svg`) sets the encoding of the returned image. OpenAI documents transparency for `png` and `webp` only, so the other three are refused alongside `background: "transparent"`.
    - `gif` returns an animated GIF. `frameCount` (2–16, OpenAI default 9) and `frameDurationMs` (20–2000 ms, OpenAI default 200) shape it and are refused with any other format; the motion and how it loops go in the prompt. GIF output does not take a `mask`. The frames are laid out on one sheet limited to 3840 px per edge and to the pixel count of 3840x2160, so 16 frames at the default 1024x1024 are refused; `size: "720x720"` worked in testing, and 960x960 did not.
    - `svg` returns a vector image. It is generation-only, so it is refused alongside `referenceImages`. The image model creates a reference image and an author model turns it into the SVG; `svgModel` picks that author and `svgReasoningEffort` (`none` through `max`) its effort; both are refused with any other format. On accounts with SVG model selection the API requires `svgModel` — verified with `gpt-image-2.6-sunburst`, which refused SVG without it and produced one with `gpt-5.5` as the author in about 2.5 minutes, so do not set `REQUEST_TIMEOUT_MS` below `180000`, its default. Claude Desktop stops the tool call at 240 seconds, which still covers that run. Accounts without SVG model selection must leave both out.
    - OpenAI documents both for the `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` models, and GIF may need preview access on the account.
  - `complexity` (`low`, `medium`, `high`) sets how much the model plans the image, separately from rendering quality. The 2.6 models default to `high`.

  GIF and SVG output were verified on 2026-11-07 with `gpt-image-2.6-sunburst`. `complexity` and `svgReasoningEffort` were checked by unit tests only. When a model refuses an option that was not refused locally, the API's own reason is returned.

### Models

Gemini models are fetched dynamically from the Gemini API at runtime; the CLI and MCP tool validate Gemini model choices against the current image-capable model list, and `GEMINI_DEFAULT_MODEL` is used when available. When discovery fails, the built-in fallbacks are `gemini-3-pro-image` and `gemini-3.1-flash-lite-image`. For OpenAI, `gpt-image-2.6-sunburst` is the default model (`OPENAI_DEFAULT_MODEL`); any `gpt-image*` model name routes to OpenAI. `dall-e*` names are rejected.

The default was `gpt-image-2` until OpenAI [deprecated it](https://developers.openai.com/api/docs/deprecations): `gpt-image-2` and `gpt-image-2-2026-04-21` shut down on 2027-02-10, with `gpt-image-2.6-sunburst` or `gpt-image-2.6-flare` as the replacement. Sunburst is the quality model and suits editing work such as reference-image sheets; set `OPENAI_DEFAULT_MODEL=gpt-image-2.6-flare` to favour speed. On three 1024x1024 prompts (2026-12-24), Flare took 7 to 52 seconds against 30 to 60 for Sunburst. The per-token price is the same, but the API chose a higher quality level for Flare on the two detailed prompts, so it used 3,122 and 7,024 output tokens where Sunburst used 1,756. Both 2.6 models use `complexity: "high"` when it is omitted, so a request that leaves it out may take longer and use more output tokens than the same request did on `gpt-image-2`; pass `complexity: "low"` or `"medium"` to trade planning for speed. If you pinned `OPENAI_DEFAULT_MODEL` to `gpt-image-2`, `gpt-image-1.5` or `gpt-image-1-mini`, move it to a 2.6 model: the last two shut down on 2026-12-01.

### Aspect Ratios

| Ratio | Best For |
|-------|----------|
| `1:1` | Social media, thumbnails |
| `16:9` | Hero images, presentations |
| `9:16` | Mobile stories, vertical banners |
| `4:3` | Blog posts, general web |
| `3:2` | Photography-style images |

> On OpenAI models, aspect ratios other than `1:1`/`3:2`/`2:3`-equivalent are mapped to the nearest supported size (see [Providers](#providers)).

## Prompt Tips

Use this formula for effective prompts:

```
[Style] [Subject] [Composition] [Context/Atmosphere]
```

Example:
```
Minimalist 3D illustration of abstract geometric shapes floating in space,
soft gradient background from deep purple to electric blue, subtle glow effects,
modern professional aesthetic, wide composition for website header
```

See [skills/image-generation/references/prompt-crafting.md](skills/image-generation/references/prompt-crafting.md) for advanced techniques.

## Architecture

### Two Execution Modes

**CLI Mode (Default)** - Used by the skill:
```
Claude → Skill → Bash → bundled CLI → Gemini API / OpenAI API
```
- No MCP protocol overhead
- Skill runs bundled CLI directly
- All dependencies bundled in a single file

**MCP Mode (Optional)** - For direct tool calls:
```
Claude → MCP Tool → bundled MCP server → Gemini API / OpenAI API
```
- Speaks the MCP 2026-07-28 spec, with backward-compatible fallback for older MCP clients
- Useful for non-skill workflows
- Extension package only needs bundled entry points

### Abstract MCP Naming

The MCP server uses intentionally abstract naming (`media-pipeline` / `create_asset`) rather than image-specific names (`gemini-image-gen` / `generate_image`).

**Why?** When tool names directly match intent (e.g., "I need to generate an image" → `generate_image`), AI assistants tend to call the MCP tool directly, bypassing the skill layer. By using generic names:

- The **skill** (`image-generation`) becomes the semantically obvious choice for image tasks
- The **MCP tool** doesn't immediately register as the solution
- The skill's prompt optimization and aspect ratio selection are properly utilized

This is a form of prompt engineering for tool selection—making the abstraction layer the natural choice while the underlying implementation has a name that doesn't invite direct use.

## Project Structure

```
claude-image-gen/
├── .claude-plugin/       # Plugin configuration
│   ├── plugin.json       # Plugin manifest
│   └── marketplace.json  # Marketplace distribution
├── mcp-server/           # Server and CLI implementation
│   ├── src/
│   │   ├── index.ts      # MCP server entry point
│   │   ├── cli.ts        # CLI entry point (skill uses this)
│   │   ├── gemini-client.ts
│   │   ├── openai-client.ts
│   │   ├── provider.ts   # Routes requests to Gemini or OpenAI by model name
│   │   ├── image-storage.ts
│   │   └── types.ts
│   ├── build/
│   │   ├── bundle.js     # Bundled MCP server
│   │   └── cli.bundle.js # Bundled CLI (all deps included)
│   ├── .mcpbignore       # Package only the runtime files needed by the bundle
│   ├── manifest.json     # MCPB extension manifest
│   ├── icon.png          # Extension icon
│   ├── package.json
│   └── tsconfig.json
├── skills/               # Core skills installed with the plugin
│   └── image-generation/
│       ├── SKILL.md      # Skill instructions (uses CLI)
│       └── references/
├── optional-workflows/   # Specialized skills installed explicitly
│   └── character-reference-sheets/
│       ├── SKILL.md
│       ├── references/
│       ├── requirements.txt
│       └── scripts/
├── .mcp.json            # MCP configuration
└── README.md
```

## Contributing a Specialized Workflow

`optional-workflows/` exists for exactly this: workflows that are too specialized to belong in every installation, but general enough that other people would benefit from them. If you have built one, a PR adding it to that folder is welcome.

The bar is that middle ground. `character-reference-sheets` is the reference example — it is narrow (dressing Blender character renders for image-to-3D tools) yet reusable by anyone doing that work. Something tied to your own file layout, employer, or one-off project is probably too specific; something that helps everyone generating images probably belongs in the core `skills/image-generation` skill instead.

What a workflow needs:

```
optional-workflows/<your-workflow>/
├── SKILL.md          # required: frontmatter with name + description, then the instructions
├── references/       # optional: deeper documentation the skill points to
├── scripts/          # optional: helper scripts
└── requirements.txt  # optional: only if scripts have dependencies
```

A few things that make a workflow good rather than merely present:

- **Write a `description` that says when *not* to use it.** Every skill in this repo competes for the same trigger space — `character-reference-sheets` ends its description by deferring website and banner imagery to the core skill. Without that, skills fire over each other.
- **Say what you actually verified.** If a parameter's behaviour is an assumption rather than something you tested against the live API, write that down. The same discipline applies across `mcp-server/` and it is why the tool schemas distinguish verified claims from deferred ones.
- **Respect that generations cost money.** Workflows that generate in a loop, or retry silently, spend the user's API credit without asking.
- **Keep it self-contained.** Reference paths relative to the workflow folder, since users copy the directory to `~/.claude/skills/`.

Adding a workflow does not need a version bump — nothing in `optional-workflows/` ships in the plugin or the `.mcpb`. Open a PR against `master` describing what the workflow is for and what you ran it against.

Bug reports and fixes to the core skill, CLI, or MCP server are equally welcome — those do go through the [versioning](#versioning) flow, and `npm test` must pass.

## License

MIT
