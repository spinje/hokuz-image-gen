# hokuz-image-gen

An MCP (Model Context Protocol) server for generating and editing images using Google's Gemini image models via the [Interactions API](https://ai.google.dev/gemini-api/docs/image-generation) and OpenAI's GPT Image 2.6 models via the [Images API](https://developers.openai.com/api/docs/guides/image-generation). All three tools expose only [enabled providers](#provider-selection).

- [Upgrading to 3.2](#upgrading-to-32) · [Provider selection](#provider-selection)
- [New in 3.1](#new-in-31)
- [Upgrading to 3.0](#upgrading-to-30)
- [Features](#features)
- [Models](#models)
- [Performance & cost](#performance--cost)
- [Prerequisites](#prerequisites) · [Installation](#installation) · [Configuration](#configuration)
- [Usage](#usage)
- [Tools](#tools) — [`hokuz_preflight_image`](#hokuz_preflight_image) · [`hokuz_generate_image`](#hokuz_generate_image) · [`hokuz_edit_image`](#hokuz_edit_image)
- [Troubleshooting](#troubleshooting)

## Upgrading to 3.2

**Check saved requests before upgrading.** With only OpenAI enabled, omitting `model` now selects `gpt-image-2.6-flare`. Calls that previously failed for a missing Gemini key can now send prompts and references to OpenAI and incur charges. With Gemini enabled the default remains Flash. Use an explicit model when routing matters. See [provider selection](#provider-selection) for overrides.

Disabled models and their options disappear from all three tools, including comparison results. A stale model or field is rejected locally, even `transparent_background: false` on Gemini-only servers. Remove unsupported fields from stored requests. Use `npm ci` and `npm run build`, restart the server, and refresh the client's tool list after upgrading.

## New in 3.1

- [Check settings and output prices](#hokuz_preflight_image) for a single model or compare enabled models without submitting a paid request.
- [Check the original alpha range](#optional-inline-previews) automatically on explicit transparency requests. This adds local decoding. Inline JPEG previews remain optional.

Existing generation and edit arguments still work. Run `npm ci` and `npm run build`, restart the server and refresh the client's tool list.

## Upgrading to 3.0

**Breaking change for OpenAI callers.** Update saved requests and client configuration before switching servers.

| Previous model | Replacement |
|---|---|
| `gpt-image-2.5-flare` | `gpt-image-2.6-flare` |
| `gpt-image-2.5-sunburst` | `gpt-image-2.6-sunburst` |

Run `npm ci` and `npm run build` from the updated checkout. Restart the server and refresh the MCP tool list. All tools reject the previous IDs during input validation, before reading images or sending a paid request. Gemini model IDs and the default model are unchanged.

Budget for more output tokens at low and medium quality. For a 1024×1024 image at medium quality, estimated output cost rose from about $0.013 to $0.043. See [performance and cost](#performance--cost). If you need to roll back, restore the 2.3.1 checkout and lockfile, reinstall and rebuild, then switch clients back to the previous IDs and remove `complexity`.

Paid requests still validate the prompt and output path. OpenAI prompts are limited to 32,000 characters for both [generation](https://developers.openai.com/api/reference/resources/images/methods/generate) and [editing](https://developers.openai.com/api/reference/resources/images/methods/edit). The local Gemini ceiling remains 50,000. Hokuz counts Unicode code points and never truncates the text. OpenAI edit uploads encode each line break as two characters (CRLF). A 32,000-character edit with one LF becomes 32,001 on upload, so shorten it by one character. Text-only generation preserves the original line breaks.

Hokuz saves still images. A filename ending in `.svg` or `.gif` without an explicit `output_format` now fails before any provider request. If the goal is a vector file or animation, use a tool that can export it. If a raster image is acceptable, choose a supported filename such as `poster.jpg`. Explicit `output_format: "png"` on OpenAI still replaces the filename extension, so `poster.svg` becomes `poster.png`. Directories named `assets.gif` and paths ending in a slash retain directory behavior. GIF input on Gemini remains supported.

## Features

- **Two providers, one tool set**: Google's Nano Banana (Gemini) models and OpenAI's GPT Image 2.6 models, selected with `model` (see the [model table](#models) below)
- **Local planning** with [`hokuz_preflight_image`](#hokuz_preflight_image) checks settings and estimates output cost without generating an image.
- **Text-to-Image Generation**: Create images from detailed text prompts
- **Image Editing**: Modify existing images with natural language instructions
- **Style Transfer**: Apply artistic styles from reference images
- **Multi-Image Composition**: Combine up to 14 images (Gemini) or 16 (OpenAI) into new compositions
- **High Resolution**: Up to 4K output (model-dependent)
- **PNG, WebP and transparent backgrounds**: OpenAI models produce `jpeg`, `png` or `webp`, with an optional transparent background (png/webp only)
- **Cost reporting**: results report the pixel size of each image and an estimated cost — Google's per-image price on Gemini models, the measured token counts on OpenAI models
- **Model-aware validation**: Unsupported combinations of model, resolution, aspect ratio and provider-only option are rejected before any API call — no silent downgrades

## Models

Select a model with the optional `model` parameter on any tool. The [configured default](#provider-selection) applies when omitted. Gemini models output **JPEG only**; OpenAI models output **JPEG, PNG or WebP**. All five share the same tool interface — capability differences are validated before any API call.

| Model ID | Provider | Name | Best for | Resolutions | Extreme aspect ratios | Speed¹ | Cost²/image |
|----------|----------|------|----------|-------------|-----------------------|--------|-------------|
| `gemini-3.1-flash-image` | Google | Nano Banana 2 | Balanced generalist | `0.5K`, `1K`, `2K`, `4K` | Yes (`1:4`, `4:1`, `1:8`, `8:1`) | ~11 s | ~$0.07 (1K) |
| `gemini-3.1-flash-lite-image` | Google | Nano Banana 2 Lite | Fast drafts, lowest Gemini cost | `1K` only | No | ~5 s | ~$0.034 |
| `gemini-3-pro-image` | Google | Nano Banana Pro | Highest quality | `1K`, `2K`, `4K` | No | ~17 s | ~$0.13 (1K) |
| `gpt-image-2.6-flare` | OpenAI | GPT Image 2.6 Flare | Fast iteration and edits | `1K`, `2K` | No | ~7 s (median) | set by `quality` |
| `gpt-image-2.6-sunburst` | OpenAI | GPT Image 2.6 Sunburst | Detailed layouts and precise edits | `1K`, `2K` | No | ~17 s (median) | set by `quality` |

OpenAI models accept `quality`, `complexity` and `transparent_background`. **Quality** sets rendering detail (default `medium`). **[Complexity](https://developers.openai.com/api/docs/guides/image-generation#set-image-complexity)** sets planning effort independently (default `high`). Try `low` for a quick, focused edit. Higher planning effort can help with dense layouts or preserving details.

OpenAI pixel size is derived from `aspect_ratio` + `resolution` (`1K` ≈ 1 megapixel, `2K` ≈ 4), with each edge rounded to a multiple of 16. Aspect ratios are targets: OpenAI rounding and Gemini output can produce different file ratios; see [Output sizes](#output-sizes). Gemini models accept `temperature` and reject `quality`, `complexity` and transparent output. OpenAI models reject `temperature`. Input images: Gemini takes up to 14 at 7 MB each (jpeg/png/webp/gif/heic/heif), OpenAI up to 16 at 50 MB each (jpeg/png/webp only).

**Transparent deliverables** require OpenAI with PNG or WebP. No supported model combines transparency with 0.5K, 4K, 1:4, 4:1, 1:8 or 8:1. Explain the conflict and confirm which requirement can change before making a paid request. Set `transparent_background: true` and [read the automatic alpha check](#optional-inline-previews) in `images[].transparency`. Request a preview only when useful for visual inspection.

## Output sizes

The pixel size a call is expected to deliver is published before the call (in the `aspect_ratio` field description) and echoed after it (`settings.expected_size`). Both come from one function, `expectedSize` in `src/providers/`:

| Ratio | Gemini 1K (measured) | OpenAI 1K (exact) |
|-------|----------------------|-------------------|
| `1:1` | 1024x1024 | 1024x1024 |
| `2:3` | 848x1264 | 832x1248 |
| `3:2` | 1264x848 | 1248x832 |
| `3:4` | 896x1200 | 880x1184 |
| `4:3` | 1200x896 | 1184x880 |
| `4:5` | 928x1152 | 912x1152 |
| `5:4` | 1152x928 | 1152x912 |
| `9:16` | 768x1376 | 768x1360 |
| `16:9` | 1376x768 | 1360x768 |
| `21:9` | 1584x672 | 1568x672 |
| `1:4` | 512x2064 | _n/a_ |
| `4:1` | 2064x512 | _n/a_ |
| `1:8` | 352x2928 | _n/a_ |
| `8:1` | 2928x352 | _n/a_ |

- **OpenAI** sizes are what the server sends as `size`: 1K ≈ 1 megapixel, 2K ≈ 4, each edge rounded to a multiple of 16 (so 2K is close to, not exactly, twice 1K: 16:9 at 2K is 2736x1536).
- **Gemini** sizes are chosen by Google, which publishes no table; these were measured with live calls on 2026-09-24 (all ratios on Flash; spot checks found the same grid on Lite and Pro). 2K is exactly twice 1K (verified on Flash and Pro). 0.5K and 4K were not measured, so no size is published and `settings.expected_size` is absent there (the ratio is still applied).
- `aspect_ratio: "auto"` on an edit has no expected size; `match_input` has the size of the ratio it chose.

Neither provider's grid matches every ratio exactly (1:8 at 1K is 352x2928, about 1:8.32). Each saved image reports `aspect_error_pct`, the signed percentage by which its delivered ratio misses the requested one; resize or crop when an exact ratio matters.

## Performance & cost

**Speed¹** measures wall-clock time per image. Gemini figures come from 1K requests through this server. OpenAI figures are medians from 11 matched 1024×1024 jobs per model on 18 December 2026, using the Images API directly. These included generation and editing at default complexity, with up to four concurrent calls across models. Prompt, resolution and provider load affect timing. Hokuz sends one request per image in sequence.

**Gemini cost²** uses the [standard per-image prices](https://ai.google.dev/gemini-api/docs/pricing) for the requested resolution. Unsupported combinations fail locally.

| Resolution | Nano Banana 2 Lite | Nano Banana 2 (Flash) | Nano Banana Pro |
|------------|--------------------|-----------------------|-----------------|
| `0.5K`     | _n/a_              | ~$0.045               | _n/a_           |
| `1K`       | ~$0.034            | ~$0.067               | ~$0.134         |
| `2K`       | _n/a_              | ~$0.101               | ~$0.134         |
| `4K`       | _n/a_              | ~$0.151               | ~$0.240         |

These are the prices the server estimates a Gemini result's cost with (`GEMINI_PRICE_PER_IMAGE_USD` in `src/constants.ts`), charged per image for the requested resolution.

**GPT Image 2.6 estimated output cost** for one 1024×1024 image on Flare or Sunburst, excluding inputs. The [OpenAI calculator](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs) also covers other dimensions. Shape and size both affect the estimate.

| `quality` | Output cost |
|---|---:|
| `low` | ~$0.025 |
| `medium` (default) | ~$0.043 |
| `high` | ~$0.053 |
| `xhigh` | ~$0.094 |
| `max` | ~$0.211 |

The server estimates cost from reported usage at [standard OpenAI rates](https://developers.openai.com/api/docs/pricing) of $5 per million text input tokens, $8 per million image input tokens and $30 per million image output tokens. Our 1024×1024 edit reference added about $0.008 per request. Complexity has no separate fee. Allow room for input costs and variation in output tokens. The estimate cannot enforce a hard budget. Gemini estimates exclude inputs and text.

**Rule of thumb:** default to **Flash** for everyday work; drop to **Lite** for drafts, thumbnails, and high-volume batches where speed and cost matter most; reach for **Pro** for hero shots, photorealism, and cinematic lighting where the extra time and cost are justified. Reach for **Flare** or **Sunburst** when the image carries text or must match a precise composition, and raise `quality` only as far as the result needs.

## Prerequisites

- Node.js 22 or higher
- At least one provider API key:
  - Google AI Studio, for the `gemini-*` models ([get one here](https://aistudio.google.com/))
  - OpenAI, for the `gpt-image-*` models ([get one here](https://platform.openai.com/api-keys))

## Installation

```bash
# Clone the repository
git clone https://github.com/spinje/hokuz-image-gen.git
cd hokuz-image-gen

# Install dependencies
npm install

# Build the project
npm run build
```

## Configuration

Set at least one provider API key as an environment variable:

```bash
export GEMINI_API_KEY="your-api-key-here"
# or, for compatibility
export GOOGLE_API_KEY="your-api-key-here"

export OPENAI_API_KEY="your-api-key-here"
```

### Provider selection

By default Hokuz detects nonblank keys once at startup. `GEMINI_API_KEY` takes precedence over `GOOGLE_API_KEY`. Discovery checks key presence locally. Account access and credential validity are checked by the provider only on a paid call.

| `HOKUZ_PROVIDERS` | Required keys | Visible models | Default model |
|---|---|---|---|
| Unset or `auto` | At least one | Models with a configured provider | Flash when Gemini is enabled, otherwise Flare |
| `openai` | OpenAI | Flare and Sunburst | `gpt-image-2.6-flare` |
| `gemini` | Gemini | Flash, Flash Lite and Pro | `gemini-3.1-flash-image` |
| `openai,gemini` or `gemini,openai` | Both | All five | `gemini-3.1-flash-image` |

Set `HOKUZ_DEFAULT_MODEL` to an exact enabled ID to override the default for generation, editing and single-model preflight. For example, to use only OpenAI even if both keys are present, add these entries to the MCP server's `env` alongside its existing credentials.

```json
{
  "HOKUZ_PROVIDERS": "openai",
  "HOKUZ_DEFAULT_MODEL": "gpt-image-2.6-sunburst"
}
```

An explicit provider list requires every listed key. Use lowercase names and omit duplicates. Empty or unknown settings, missing keys and unavailable default IDs stop startup with a message on stderr. The server never substitutes another model for an explicit choice or retries on another provider. Restart and refresh client tools after any change. Adding or removing a key in auto mode can change the default on restart.

All three tools remain available. On OpenAI-only servers the schema offers 1K and 2K, ten ratios, a 32,000-character prompt ceiling and up to 16 references. On Gemini-only servers it offers JPEG output, up to 50,000 characters and 14 references. With both enabled the schema publishes the combined options and checks restrictions for each model.

## Usage

### Claude Code

Add the server to Claude Code as a local stdio MCP server:

```bash
export GEMINI_API_KEY="your-api-key-here"
export OPENAI_API_KEY="your-api-key-here"

claude mcp add hokuz-image-gen \
  --scope local \
  --transport stdio \
  --env GEMINI_API_KEY="$GEMINI_API_KEY" \
  --env OPENAI_API_KEY="$OPENAI_API_KEY" \
  -- node /absolute/path/to/hokuz-image-gen/dist/index.js

claude mcp list
```

`--scope local` stores the MCP server in your private Claude Code configuration for the current project, not in this repository. After starting Claude Code, run `/mcp` to verify that `hokuz-image-gen` is connected.

### Claude Desktop

Add to your Claude Desktop configuration file (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "hokuz-image-gen": {
      "command": "node",
      "args": ["/absolute/path/to/hokuz-image-gen/dist/index.js"],
      "env": {
        "GEMINI_API_KEY": "your-api-key-here",
        "OPENAI_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

### Running Directly

```bash
npm start
```

The server runs via stdio transport. You usually do not need to run this command yourself when using Claude Code or Claude Desktop because the MCP client starts the server process from its configuration. It is useful for local development, smoke testing, or wiring the server into another MCP-compatible client.

## Tools

The tables describe a server with both providers enabled. Use the connected server’s schema for the available fields, limits and default model.

All three tool descriptions and the server instructions are kept within Claude Code's 2,048-character limit (a test enforces it), so rules about a single parameter live in that parameter's schema description, which clients receive in full. The server instructions, which Claude Code shows before a tool's schema is loaded, point callers at URL inputs and at the `settings` a result reports.

For callers using `functions.exec` and `ALL_TOOLS`, the optional [discovery guide](guides/caller-discovery.md) shows how to inspect the needed tool without printing overlapping metadata. Give the guide to the caller explicitly; installing this server does not apply it automatically.

### hokuz_preflight_image

Use this optional, read-only tool for a quote or a compatibility check. Skip it when a supported paid action is already clear and authorized. The check never creates an image, reserves a slot or authorizes spending. It checks no credentials, prompts, files or URLs. A compatible request still needs to pass the paid tool's checks.

| Input | Meaning |
|---|---|
| `operation` | Required. Choose `generate` or `edit`. |
| `model` | [Enabled model ID](#models). Uses the [server default](#provider-selection) for a single check. |
| `compare_models` | Defaults to `false`. Set to `true` and omit `model` to check all enabled models in registry order. |
| `aspect_ratio`, `resolution` | Generation defaults to 1:1 at 1K. Edits default to auto. OpenAI auto edits require omitting resolution and have unknown size and cost. |
| `output_format` | Defaults to `jpeg`. Set `png` or `webp` explicitly when you plan to use that filename extension. |
| `quality`, `complexity`, `temperature`, `transparent_background` | Same provider rules and defaults as [generation](#hokuz_generate_image). |
| `num_images` | 1–4, default 1. Each image would require an independent request. |
| `input_count` | Edits only. Defaults to 1. Gemini allows up to 14 and OpenAI up to 16. |
| `first_input_size` | Only for `edit` with `aspect_ratio: "match_input"`. Use displayed width and height after orientation, e.g. `1200x896`. |

For example, to estimate three wide images, call `hokuz_preflight_image` with

```json
{"operation":"generate","model":"gpt-image-2.6-flare","aspect_ratio":"16:9","resolution":"2K","num_images":3}
```

The compatible row predicts 2736×1536 at default medium quality. The estimated **image output** is $0.04794 each and $0.14382 for all three. Text and reference inputs cost extra on each request. Allow headroom. Once authorized, send the same image options to `hokuz_generate_image`, omit `operation` and add `prompt` and `output_path`. For edits pass actual `image_paths` in place of the planning count and dimensions. Keep `match_input` to resolve the target from the file.

To compare transparent options, use `{"operation":"generate","compare_models":true,"output_format":"png","transparent_background":true}`. With both providers enabled expect three incompatible Gemini rows and two compatible OpenAI rows. With only OpenAI expect two rows. A Gemini-only server rejects these arguments at the schema boundary. Each row represents an alternative for the full quantity. Never add their prices. Omitting provider-specific options lets each model apply its defaults. Explicit options remain binding, so `quality: "medium"` excludes Gemini even though medium is the OpenAI default. No model is selected automatically. For a paid call, omit `compare_models` and `operation`, then pass the chosen row’s `model` explicitly.

Read `results` with `requests_per_option` and the edit `input_count`. A `compatible` row gives effective `settings`, `expected_size`, `size_basis`, `output_only_usd_each` and `output_only_usd_batch`. A null field means unknown. OpenAI reports requested pixels. Gemini predicts from measurements where available and can quote a price even without dimensions. For a known matched size, `predicted_aspect_change_pct` compares predicted width/height to the first input. Positive means wider. Check the paid result for actual delivery and usage.

An `incompatible` row lists the detected conflicts in `issue` and suggests a correction in `issue.next_step`. Confirm changes to requirements before spending. A `needs_dimensions` row asks for `first_input_size`. Both are successful checks. Malformed calls return `isError`.

Estimates use the [Gemini standard rates](https://ai.google.dev/gemini-api/docs/pricing) and a local approximation of the [OpenAI 2.6 calculator](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs) at [standard pricing](https://developers.openai.com/api/docs/pricing), checked 18 December 2026. Actual output tokens can vary. These figures cannot guarantee a spending limit.

### hokuz_generate_image

Generate images from text prompts.

**Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `prompt` | string | Yes | - | Describe the image and quote required lettering. Up to 32,000 characters on OpenAI or 50,000 on Gemini |
| `output_path` | string | Yes | - | File path to save the image (directory or full path). When `output_format` is omitted, .svg and .gif filenames are rejected. Use a trailing slash for a new directory. An existing file is never overwritten: `-2`, `-3`, … is appended. Missing parent directories are created |
| `model` | string | No | [Server default](#provider-selection) | Enabled model ID: `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst` |
| `aspect_ratio` | string | No | `"1:1"` | Target ratio; the delivered pixel size can differ from it by a few percent (the description lists the expected size per ratio; see [Output sizes](#output-sizes)). `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9`; plus `1:4`, `4:1`, `1:8`, `8:1` (flash only). OpenAI models accept the ten base ratios. Rejected if unsupported by the chosen model |
| `resolution` | string | No | `"1K"` | `0.5K`, `1K`, `2K`, `4K`. Rejected if unsupported by the chosen model (Lite is `1K` only; Pro is `1K`/`2K`/`4K`; OpenAI models are `1K`/`2K`, where `1K` ≈ 1 megapixel and `2K` ≈ 4, derived from `aspect_ratio` with each edge rounded to a multiple of 16) |
| `output_format` | string | No | Infer from path | An explicit value overrides the filename extension. Use `jpeg` for any model, or `png` or `webp` for OpenAI. If omitted, infer from .jpg, .jpeg, .png or .webp, reject .svg and .gif filenames, and default to JPEG for other names |
| `quality` | string | No | `"medium"` (OpenAI models) | **OpenAI models only.** `low`, `medium`, `high`, `xhigh`, `max` — see the [cost table](#performance--cost). Rejected on Gemini models |
| `complexity` | string | No | `"high"` (OpenAI models) | Planning effort. Choose `low`, `medium` or `high` independently of `quality`. Rejected on Gemini models |
| `transparent_background` | boolean | No | - | For transparency, choose OpenAI and PNG or WebP. Default is opaque. When true, check `images[].transparency` for original alpha or a reason it could not be measured |
| `include_preview` | boolean | No | `false` | Include a bounded derived JPEG preview and original-pixel alpha measurements; only displaying the JPEG requires image support. A preview failure adds `preview_warning` without failing the call (see [Optional inline previews](#optional-inline-previews)) |
| `num_images` | number | No | `1` | Number of images (1-4). Each is a separate request, made one after another, so time and cost scale linearly; each is saved before the next is requested, and a failure stops the batch |
| `temperature` | number | No | `1.0` (Gemini models) | **Gemini models only.** Creativity (0.0-2.0). Rejected on OpenAI models |

**Examples:**

```
prompt: "A serene mountain lake at sunset with snow-capped peaks"
output_path: ~/images/

prompt: "Professional headshot of a confident businesswoman, studio lighting"
output_path: ~/images/headshot.jpg
aspect_ratio: 3:4
```

**Returns** (generate and edit): `{ status, images: [{ path, format, width?, height?, aspect_error_pct?, input_aspect_change_pct?, transparency?, preview?, preview_warning? }], settings?, issue?: { code, message, next_step }, description?, usage? }`.

- `complete`: every requested image was saved.
- `partial`: some images were saved; keep them and read `issue` before requesting only the shortfall.
- `failed`: no image was saved. This does **not** mean generation never happened or that no charge was incurred.

`issue` explains what prevented completion and what to do next. The text response includes the same saved paths and recovery advice. Each provider response is saved before requesting another image; a save failure stops further generation. Unsaved images cannot be retrieved later through this tool. Generation requests are never automatically retried, and an interrupted request may have completed at the provider. Schema errors, including retired model IDs and prompts above the active schema’s `maxLength`, return `isError: true` with validation text. Read the text when there is no structured issue.

`images[].path` is authoritative. `width`/`height` describe the saved image when available and can differ from the requested aspect ratio by a few percent (1:8 at 1K gives 352x2928, about 1:8.32); preview dimensions are separate. `aspect_error_pct` (added in 2.2.0) is that difference: (delivered width/height ÷ requested ratio − 1) × 100, signed and rounded to 2 decimals, so 352x2928 for 1:8 is `-3.83` (narrower than requested). It is present only when an explicit ratio (or an edit's `match_input`, measured against the ratio chosen) was requested and the image's size is known. A preview failure leaves the original usable and adds `preview_warning`.

For an edit using `aspect_ratio: "match_input"`, use **`images[].input_aspect_change_pct`** to compare each saved image with the displayed shape of the first input. The tool selects the nearest supported target. Reaching that target exactly can still change the original proportions.

| Comparison | Field | Example for 1200×896 → target 4:3 → 2368×1776 |
|---|---|---:|
| Saved image vs first input | `images[].input_aspect_change_pct` | −0.44% (narrower) |
| Saved image vs target | `images[].aspect_error_pct` | 0% |
| First input vs target | `settings.match_error_pct` | +0.45% (wider) |

Each percentage uses the width-to-height ratios directly, rounded to two decimals. A rounded zero can hide a tiny difference. The per-image values are absent when delivered dimensions are unknown. This comparison measures shape only. Inspect the image before claiming that framing or content was preserved.

`settings` reports the effective model and options, including defaults, whenever the pipeline starts. OpenAI reports `quality` (default medium), `complexity` (default high) and `transparent_background`. Gemini reports `temperature` (default 1). OpenAI auto edits omit resolution. `expected_size` is absent for auto and unmeasured Gemini sizes. For `match_input`, `matched_input_size` is the first input’s displayed size and `aspect_ratio` is the nearest target.

Each file’s text line shows the delivered size, the direct comparison for `match_input`, target drift beyond ±0.5%, and the expected size when delivery differs. If the size is unknown, inspect the saved file.

`usage` contains optional `input_tokens`/`output_tokens`, `estimated_cost_usd`, `cost_basis`, `requests_completed`, and `requests_reported`. Estimates cover only reported responses, including responses without usable images or whose images could not be saved. Unreported charges may apply, including for failed or interrupted requests. `cost_basis` is `tokens` for OpenAI or `per_image` for Gemini. Missing token counts are omitted, not zero. `requests_reported` below `requests_completed` means the estimate covers only some completed requests.

Version 2 replaces `success`, `warning`, `error`, `error_type`, and `retryable` with `status` and `issue`, and renames `usage.requests_succeeded` to `usage.requests_completed` to include responses without usable images. MCP `isError` is true for failed delivery; partial delivery retains usable images and an issue.

### hokuz_edit_image

Edit existing images using text instructions. Generative edits on either provider can change composition and details; original framing and pixel-identical preservation are not guaranteed. Inspect the saved result for changes beyond the requested edit.

**Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `prompt` | string | Yes | - | Describe what should change and what must stay the same. OpenAI allows 32,000 characters including two per line break. The Gemini ceiling is 50,000 |
| `image_paths` | string[] | Yes | - | Array of local image paths or public HTTP(S) URLs (pass a URL directly; no need to download it first), in prompt order ("first image" / "second image"). Gemini models: up to 14 images, 7 MB each, jpeg/png/webp/gif/heic/heif. OpenAI models: up to 16 images, 50 MB each, jpeg/png/webp only. Combined inputs must fit 128 MiB. Count, type and size are checked before any provider call. OpenAI charges for input images on each request |
| `output_path` | string | Yes | - | File path to save result (directory or full path). When `output_format` is omitted, .svg and .gif filenames are rejected. Use a trailing slash for a new directory. An existing file is never overwritten: `-2`, `-3`, … is appended. Missing parent directories are created |
| `model` | string | No | [Server default](#provider-selection) | Enabled model ID: `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst` |
| `aspect_ratio` | string | No | `"auto"` | `auto`, `match_input` or any generate target ratio (expected sizes as in [Output sizes](#output-sizes); none for `auto`). Gemini `auto` omits the ratio and still applies `resolution`; OpenAI `auto` lets the provider choose the size and rejects explicit `resolution`. Auto does not guarantee original framing. `match_input` (added in 2.3.0) reads the first image's displayed size from its header (JPEG with EXIF orientation applied, PNG, WebP or GIF; not HEIC/HEIF, which is rejected before any provider call) and uses the ratio the chosen model supports nearest to it, exactly as if that ratio had been passed. It approximates shape only. Use `images[].input_aspect_change_pct` to check the actual change. OpenAI accepts `resolution` with it. For extreme shapes the nearest supported ratio can be far off (only `gemini-3.1-flash-image` has `1:4`–`8:1`); `settings.match_error_pct` gives the difference. Rejected if unsupported by the chosen model |
| `resolution` | string | No | `1K` (Gemini, or OpenAI with an explicit ratio or `match_input`) | `0.5K`, `1K`, `2K`, `4K`. Rejected if unsupported by the chosen model (Lite is `1K` only; Pro is `1K`/`2K`/`4K`; OpenAI models are `1K`/`2K`, where `1K` ≈ 1 megapixel and `2K` ≈ 4, derived from `aspect_ratio` with each edge rounded to a multiple of 16). No schema default here: on an OpenAI model it needs an explicit `aspect_ratio` or `match_input`, and `auto` plus a resolution is rejected |
| `output_format` | string | No | Infer from path | An explicit value overrides the filename extension. Use `jpeg` for any model, or `png` or `webp` for OpenAI. If omitted, infer from .jpg, .jpeg, .png or .webp, reject .svg and .gif filenames, and default to JPEG for other names |
| `quality` | string | No | `"medium"` (OpenAI models) | **OpenAI models only.** `low`, `medium`, `high`, `xhigh`, `max` — see the [cost table](#performance--cost). Rejected on Gemini models |
| `complexity` | string | No | `"high"` (OpenAI models) | Planning effort. Choose `low`, `medium` or `high` independently of `quality`. Rejected on Gemini models |
| `transparent_background` | boolean | No | - | For transparency, choose OpenAI and PNG or WebP. Default is opaque. When true, check `images[].transparency` for original alpha or a reason it could not be measured |
| `include_preview` | boolean | No | `false` | Include a bounded derived JPEG preview and original-pixel alpha measurements; only displaying the JPEG requires image support. A preview failure adds `preview_warning` without failing the call (see [Optional inline previews](#optional-inline-previews)) |
| `num_images` | number | No | `1` | Number of variations (1-4). Each is a separate request, made one after another, so time and cost scale linearly; each is saved before the next is requested, and a failure stops the batch |
| `temperature` | number | No | `1.0` (Gemini models) | **Gemini models only.** Creativity (0.0-2.0). Rejected on OpenAI models |

**Examples:**

```
prompt: "Change the record label to turquoise. Preserve the sleeve and lettering."
model: gpt-image-2.6-sunburst
image_paths: ["~/artwork/record.png"]
output_path: ~/edited/record.png
aspect_ratio: match_input
quality: high
complexity: low

prompt: "Remove the background and replace with pure white"
image_paths: ["~/photos/portrait.jpg"]
output_path: ~/edited/portrait-nobg.jpg

prompt: "Apply the artistic style of the second image to the first"
image_paths: ["~/photos/landscape.jpg", "~/styles/vangogh.jpg"]
output_path: ~/edited/

prompt: "Colorize this black and white photograph with realistic colors"
image_paths: ["~/old-photos/grandma-1950.jpg"]
output_path: ~/restored/
aspect_ratio: match_input
```

## Local resource and file controls

Optionally set `HOKUZ_OUTPUT_ROOT` to an existing absolute directory. Relative output paths then start in that directory; absolute paths, traversal and symlink targets outside it are rejected before provider work and checked again when saving. An empty or invalid root is rejected. Without this setting, output paths retain their existing behavior. `~` and `~/` expand to the current user's home (using the account home if `HOME` is unset); `~otheruser` is not expanded.

The output-root setting controls this MCP's writes. It is not an OS sandbox for other tools or a defense against a separate local process replacing directories between checks. Untrusted participant sessions still need filesystem permissions/sandboxing that cover all their tools.

Edit reference images have a combined **128 MiB input-byte limit**, in addition to each model's per-image limits. Oversized combinations are rejected before contacting the provider; images are never silently resized. Local files must be regular files, with size checked before opening and actual reads bounded in case a file grows. Remote declared lengths and streamed bytes are checked against the remaining budget. This is an input budget, not a total process-memory ceiling.

Each server process admits one generate/edit call at a time, including input loading, saving, alpha checks and previews. Preflight can run during a paid call. Overlapping calls return `SERVER_BUSY` before loading inputs or contacting a provider; wait for the active call to finish before retrying. Calls are not queued. This limit is shared across the two tools, but does not limit how many server processes a client starts.

Saved filenames are claimed with exclusive creation, including when different processes write to the same directory. Collisions try the next suffix without repeating the provider request, with a maximum of 10,000 candidate names. Other write failures stop immediately.

Client cancellation is forwarded to provider requests and input reads, and stops subsequent image requests and previews. Already-returned provider images are still saved. Cancellation does not guarantee that the provider has stopped or refunded an in-flight request. Preview processing checks cancellation between metadata, statistics, resizing and encoding stages. An already-running native stage must finish before the active-call slot is released; cancellation prevents subsequent stages but does not terminate native decoding. A cancellation issue advises against automatic retry.

Public HTTP(S) image URLs remain enabled by default. Every connection and redirect must resolve only to public addresses; loopback, private/link-local, reserved and translation/tunnel address ranges are rejected. The transport checks the addresses supplied directly to the socket, follows at most five redirects within the existing 30-second deadline, and closes rejected responses. It uses direct connections without a proxy and requests identity HTTP content encoding; servers that insist on encoded responses are rejected. Every request, including each redirect hop, sends `User-Agent: hokuz-image-gen/<version> (+https://github.com/spinje/hokuz-image-gen)`; some hosts, such as `upload.wikimedia.org`, refuse requests without one. For private-network sources, download the image separately and pass its local path.

## Optional inline previews

With `transparent_background: true`, the server measures alpha after saving all available originals, even when previews are off. Read `images[].transparency` for each file. A `complete` status describes file delivery. Check the evidence separately before claiming the requested transparency was delivered.

| Status | Meaning |
|---|---|
| `opaque` | Every pixel is opaque. The request for transparency was unmet. |
| `invisible` | Every pixel is fully transparent. There is no visible subject. |
| `nonopaque_visible` | At least one pixel is visible and some opacity is below 255. Only a minimum of 0 proves that any pixel is fully transparent. Uniform translucency can also produce this status. |
| `unavailable` | Read `reason` and inspect the saved file locally. Keep the original without repeating the paid request. |

For example, `{"status":"nonopaque_visible","has_channel":true,"min":0,"max":254}` confirms fully transparent and visible pixels. Inspect the original to evaluate the background and edges. These extrema cannot show how much of the image is transparent.

Set `include_preview: true` on generate or edit to inspect a reduced image in a client that supports MCP image content. The saved file remains the original provider bytes; its returned path, format, dimensions and cost are unchanged. Previews are derived JPEGs, never replacements for transparent originals. Nonopaque images appear twice, on white (left) and navy (right); opaque images appear once. Fine text, exact layouts and edge quality can still require opening the original.

`images[].preview` identifies the image block by its zero-based `content_index` and reports preview dimensions and original 8-bit alpha extrema. `has_channel` alone does not prove transparency: an opaque PNG can have an alpha channel. A minimum below 255 means some nonopaque pixels. A minimum of 0 confirms fully transparent pixels and a maximum above 0 confirms visible pixels. No alpha channel is reported as effective opacity 255–255. These measurements do not establish a clean cutout or preservation of the reference.

The optional native `sharp` dependency is installed by default on supported platforms. An already-built server can still generate/edit images when optional dependencies are omitted. Building, typechecking or testing this TypeScript checkout requires `sharp` installed, so use the normal install for development. When the decoder is unavailable, requested previews carry a per-image `preview_warning`; inspect the already-saved original instead of repeating a paid call. The same nonfatal notice applies to decoding failures or preview limits. A top-level `issue` describes a delivery shortfall independently.

Alpha checks and preview processing accept single-frame, 8-bit JPEG/PNG/WebP up to 32 MiB, 25 million pixels and 16,384 pixels on either edge. Each panel fits within 512×512 without upscaling or cropping; a two-panel result is at most 1024×512. Each preview is at most 200 KiB of JPEG (at most four images / 800 KiB before base64 encoding per call). Processing is sequential, with a three-second native timeout per output pipeline, excluding native queue time; original statistics and metadata are bounded by input size/pixels, not that timeout; it is not a total-call deadline. Original generation and saving are not subject to these preview limits. Preview payloads can add client image-token costs; no additional provider request is made.

For callers using `functions.exec`, forward image blocks to the image renderer; do not stringify the full result or print its base64 as text. Replace the illustrative tool name below with the discovered callable tool:

```javascript
const result = await tools.discovered_hokuz_tool({ ...args, include_preview: true });
for (const block of result.content) {
  if (block.type === "image") image(block);
  else if (block.type === "text") text(block.text);
}
```

Text-only clients can read the automatic check. With previews enabled, both fields share one measurement. A JPEG encoding failure leaves measured alpha available. Without either request, no decoder work runs.

## Development

```bash
npm install          # Install dependencies
npm run build        # Compile to dist/
npm run dev          # Development mode with auto-reload (tsx watch)
npm run clean        # Remove build artifacts

npm run typecheck    # tsc --noEmit
npm run lint         # ESLint (zero warnings allowed)
npm test             # Vitest (no network; includes native image tests)
npm run check        # typecheck + lint + test — the gate CI runs on every pull request

npm run build && npm run smoke -- --local  # free discovery and preflight checks
npm run build && npm run smoke   # paid check with configured providers (~$0.20 for both, requires sharp)
```

For the source layout and contributor guidance, see [CLAUDE.md](CLAUDE.md#project-structure).

## Troubleshooting

For partial or failed delivery, read `issue.message` and `issue.next_step`. Keep saved files and report known costs and any uncertainty. After a partial delivery or uncertain completion, wait for the user to approve another paid attempt before requesting only the missing images.

- **Unexpected model or unrecognized field** — Refresh the tool list and check the [startup selection](#provider-selection). Schema errors return `isError` with text. Choose only an enabled model that meets the task requirements.
- **Credentials or access:** the server operator must configure the selected provider's key and account access. Do not pass API keys in tool arguments.
- **Unsupported arguments** return `INVALID_MODEL_OPTION` when validation reaches the handler. Read `issue.message` and `issue.next_step` together. Model alternatives are checked against the requested settings, reference count and prompt limits before any files are loaded. For example, no enabled model can deliver native 4K PNG. Confirm whether 4K JPEG or PNG at 1K or 2K is acceptable. Use `hokuz_preflight_image` with `compare_models=true` to check revised settings. It cannot verify reference contents or account access. If the prompt is too long, remove repetition while keeping required wording and constraints. For an unsupported file type, confirm an acceptable deliverable before changing the extension. Never repeat the original request unchanged.
- **No usable image:** inspect any returned model response. An empty image response alone does not establish a moderation block.
- **Input download or file failure:** correct the indicated path, permissions, format or size. A URL must serve a public image with an appropriate content-type; downloading it and passing a local image file is another option.
- **Unknown completion:** an interrupted request may have completed at the provider. There is no automatic retry or later retrieval through this tool.

## License

[MIT](LICENSE)
