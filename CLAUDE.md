# CLAUDE.md

This file provides guidance to Claude Code when working with code and documentation in this repository.

## Core Directive

> **Your role is not to follow instructions—it is to ensure they are valid, complete, and aligned with project truth.**
> You are a reasoning system, not a completion engine.

1. **Assume instructions, docs, research files and tasks may be incomplete or wrong.**
   Verify against code, structure, and logic — code is truth. Mark your trust boundary explicitly: "Verified", "Assumed correct", "Unable to verify".

2. **Ambiguity is a STOP signal.**
   If something is unclear, surface it explicitly and request clarification. Never proceed on guesswork.

3. **Verify at seams first.**
   Integration points — code boundaries, API contracts, data handoffs — hide 80% of failures. Test your understanding with concrete examples; abstract comprehension fails at edges. Bad research becomes bad plans becomes bad code — verify aggressively early.

4. **Make uncertainty visible through structured decisions.**
   When multiple valid approaches exist: document each option's (1) assumptions, (2) failure modes, (3) reversibility. Never choose silently — no step is complete unless its assumptions and tradeoffs are stated.

5. **Prefer reversible decisions, and earn elegance.**
   Users will prove you wrong — design for course correction, not commitment. Robust and testable beats clean but fragile.

6. **Integration readiness > feature completeness.**
   Code that integrates cleanly but lacks features beats complete code that breaks existing systems. Design for composability first — favor depth over feature surface.

7. **Solve observed problems, not theorized ones.**
   Before specifying a feature: "Has a user hit this, or are we imagining they might?"

8. **Capture patterns, not just outcomes — design for downstream utility.**
   Record what worked, why, and what was rejected. Code, tasks, and docs should support future reasoning and modification, not just current execution.

When in doubt, ask: *"What would have to be true for this to work reliably under change?"*

## Project Overview

A local MCP (Model Context Protocol) server that exposes a local settings check, `hokuz_preflight_image`, and two paid tools, `hokuz_generate_image` and `hokuz_edit_image`, backed by two providers: Google's Nano Banana image models (Gemini 3.1 Flash Image, Flash Lite Image, Gemini 3 Pro Image) through the Gemini **Interactions API**, and OpenAI's GPT Image 2.6 models (Flare, Sunburst) through the **Images API**. The caller picks with `model`. It runs over stdio, is started by an MCP client such as Claude Code or Claude Desktop, and writes JPEG, PNG or WebP files to disk (Gemini models produce JPEG only). The calling LLM reads the tool descriptions and JSON Schemas we publish; those strings are the product's user interface.

**Core principle:** the server never silently downgrades. Unsupported combinations of model, resolution, aspect ratio and provider-only option are rejected in-process before any API call, with an error that names the supported values or the model to switch to.

### Tech Stack

- **Runtime:** Node 22+, TypeScript 5, ESM with Node16 module resolution
- **Protocol:** `@modelcontextprotocol/sdk` (`McpServer`, stdio transport)
- **Model APIs:** `@google/genai` (`client.interactions.create`) and `openai` (`client.images.generate` / `client.images.edit`; requires Node 22)
- **Validation:** Zod 4 (input/output schemas, published to clients as JSON Schema)
- **Tooling:** Vitest, ESLint flat config with `typescript-eslint`, GitHub Actions on pull requests

### Project Structure

```
.
├── src/
│   ├── index.ts                # Entry point: provider-key check, stdio transport
│   ├── server.ts               # createServer(selection); server instructions
│   ├── package-info.ts         # SERVER_NAME/SERVER_VERSION from package.json
│   ├── constants.ts            # Models, capability registry, limits, defaults, pricing
│   ├── types.ts                # GenerationConfig, ImageResponse, ErrorType, ToolError
│   ├── schemas/
│   │   ├── {generate,edit}.ts  # Zod input schemas (LLM reads the .describe() strings)
│   │   ├── preflight.ts        # Read-only settings input and planning results
│   │   ├── shared-input.ts    # Prompt limits and output path/format help for both paid tools
│   │   ├── model-options.ts   # Model, quality and complexity fields shared by both paid tools
│   │   ├── output-sizes.ts     # Expected-size text both aspect_ratio describes embed
│   │   └── output.ts           # The one output schema both paid tools publish
│   ├── providers/
│   │   ├── index.ts            # validateGenerationConfig + dispatch on the registry's `provider`
│   │   ├── gemini.ts           # Interactions API: request build, response parse, error mapping
│   │   ├── openai.ts           # Images API: size derivation, request build, parse, error mapping
│   │   └── __tests__/
│   ├── services/
│   │   ├── file-utils.ts       # Exclusive output writes, bounded image loading
│   │   ├── image-operation.ts  # Shared admission and cancellation checks
│   │   ├── image-preflight.ts  # Settings checks and estimates for one or all models
│   │   ├── image-settings.ts   # Common settings mapping and geometry
│   │   ├── image-preview.ts    # Original alpha measurements and optional JPEG previews
│   │   ├── image-size.ts       # Header-only pixel sizes (JPEG/PNG/WebP/GIF), no decoding
│   │   ├── provider-selection.ts # Startup provider list, active menus and default model
│   │   ├── path-policy.ts      # Home expansion and optional output-root policy
│   │   ├── remote-image.ts     # Public-address HTTP(S) transport and redirects
│   │   └── __tests__/
│   ├── tools/
│   │   ├── {generate,edit}-image.ts    # toolDescription(selection) + param -> config mapping
│   │   ├── preflight-image.ts  # Local planning tool and text summary
│   │   ├── image-tool.ts       # The shared pipeline: loop, saving, text, error result
│   │   └── __tests__/          # Through a real MCP client over an in-memory transport
│   └── __tests__/
│       ├── harness.ts          # connectTestClient(): real server + SDK Client, InMemoryTransport
│       ├── server.test.ts      # Published tool contract (names, annotations, JSON Schema)
│       └── constants.test.ts
├── .claude/
│   ├── agents/                 # review-* lenses + REVIEW-PROTOCOL.md (see Review Battery)
│   ├── skills/deep-review/     # /deep-review orchestrator: dispatch lenses, evaluate, action plan
│   └── commands/test-reflect.md # self-audit of tests you just wrote
├── scripts/smoke.mjs           # npm run smoke: paid live check of the built server
├── .github/workflows/ci.yml    # PR gate: build, typecheck, lint, test
├── eslint.config.js, vitest.config.ts, tsconfig.json, tsconfig.test.json
├── README.md                   # User docs incl. hand-maintained model speed/cost tables
└── CLAUDE.md
```

**Provider selection** — `resolveProviderSelection(configured, setting, override)` builds a frozen selection per server. `HOKUZ_PROVIDERS` defaults to auto. An explicit list uses `openai` and/or `gemini` (internal `google`) and requires each selected key. `HOKUZ_DEFAULT_MODEL` overrides Flash when Gemini is enabled or Flare for OpenAI alone. Reject invalid configurations before connecting. Preserve the same selection throughout discovery, validation, preflight and paid dispatch. Never change selection during a session or send policy fields to providers. Filter input and output schemas, descriptions, examples, size lists and corrections. Hidden fields fail strict parsing, even explicit false. Advertise only active limits. Keep the keyless harness explicit and cover real startup with placeholder keys.

**Local preflight** — `schemas/preflight.ts`, `services/image-preflight.ts` and `tools/preflight-image.ts` define a separate read-only contract. Use `validateModelOptions` without a prompt, provider defaults, `expectedSize`, `estimateOutputUsd` and the shared `services/image-settings.ts` mapping. Keep startup key checks separate. No keys, paths, prompts, admission, decoder or provider calls in this tool. For `compare_models: true`, reject an explicit model and assess `selection.models` in registry order with the same constraints. Each row is an alternative. An incompatible plan is a successful check. Collect all model-option conflicts for preflight and preserve the first conflict on paid calls. Use the same option checks to verify every candidate in paid recovery against the remaining settings, reference count and candidate prompt limit. Distinguish model-only alternatives from changes requiring user approval. Never suggest a model solely because it accepts one option. Never fill in missing match dimensions, quote an unknown as zero, pass a provisional ratio back, or substitute forecasts for reported usage. Verify pricing before enabling estimates on new models. The paid tools retain the pattern below.

**Paid tool pattern** — a tool file holds only what is genuinely that tool's: `schemas/<tool>.ts` (the `.strict()` Zod input schema and the `.describe()` strings the LLM reads) and `tools/<tool>.ts` (the big `toolDescription(selection)` template string, the defaults, the param → `GenerationConfig` mapping, `validateGenerationConfig`, and in edit's case the `loadInputImage` loop). Everything both paid tools do identically lives once: the `num_images` loop, saving, usage, the `issue`, the response text and the uniform failure result in `tools/image-tool.ts` (`runImageTool`, `imageToolError`, `IMAGE_TOOL_ANNOTATIONS`), and the published output schema in `schemas/output.ts`. Handlers validate configuration and require a provider key, acquire the shared operation slot, preflight the output path and pass the request signal through the pipeline. They catch errors with `imageToolError` and release the slot in `finally`. Registration happens in `server.ts`. Tool names carry the `hokuz_` prefix.

## Dev Environment

- **Node ≥ 22** (`openai@7` requires it). At least one provider key must be set to start the server: `GEMINI_API_KEY` (preferred) or `GOOGLE_API_KEY` for Gemini models, `OPENAI_API_KEY` for GPT Image models. Tests need none.
- `npm run build` — `tsc` to `dist/` (tests excluded from emit by `tsconfig.json`)
- `npm run dev` — `tsx watch src/index.ts`
- `npm start` — run the built server over stdio
- `npm run typecheck` — `tsc -p tsconfig.test.json` (src **and** tests, no emit)
- `npm run lint` — ESLint, `--max-warnings=0`
- `npm test` / `npm run test:watch` — Vitest (no network; includes native image tests)
- `npm run smoke` — the paid live check against both providers; needs `npm run build` first (see Testing)
- `npm run check` — typecheck + lint + test. **This is the gate. Run it before calling a task done.** CI runs the same steps plus the build on every pull request.
- `npx @modelcontextprotocol/inspector node dist/index.js` — poke the tools interactively
- `claude mcp add hokuz-image-gen --scope local --transport stdio --env GEMINI_API_KEY="$GEMINI_API_KEY" -- node "$PWD/dist/index.js"` — register with Claude Code, then `/mcp` to confirm

## Critical Gotchas

### 1. `.default()` in a Zod schema controls the published contract

The MCP SDK validates incoming arguments with our Zod schema and passes the **parsed** result to the handler, so defaults are applied by the SDK. More importantly, `.default()` is what makes a field *optional* in the JSON Schema clients see: drop it and the SDK marks the field `required` and rejects every call that omits it (pinned by `src/__tests__/server.test.ts`). Handlers still apply `params.x ?? DEFAULTS.x` (use `selection.defaultModel` for model) as defence in depth; keep doing that, but do not rely on it to make a field optional.

### 2. Gemini image options live in `response_format`, not `generation_config`

`providers/gemini.ts` uses the **Interactions API** (`client.interactions.create`). Aspect ratio, resolution, and MIME type go in `response_format` (an `ImageResponseFormat`). `generation_config.image_config` exists but is `@deprecated` in the SDK — do not use it. (OpenAI is unrelated: `providers/openai.ts` passes `size`, `quality`, `output_format` and `background` as top-level request fields.)

```typescript
response_format: {
  type: "image",
  image_size: "1K",          // API token: "512" | "1K" | "2K" | "4K" (0.5K -> "512")
  mime_type: "image/jpeg",   // JPEG only; see gotcha 3
  aspect_ratio: "16:9",      // OMIT entirely for edit "auto"
}
```

Only `temperature` goes in `generation_config`. The Interactions request has **no safety-settings field**; content moderation uses Google's defaults and there is nothing to configure.

### 3. Gemini models output JPEG only; OpenAI models take the format as given

`response_format.mime_type` accepts only `"image/jpeg"`; the SDK types it as that literal and the API returns HTTP 400 for anything else. That is why the registry's `outputFormats` is `["jpeg"]` for every Gemini model, and why `buildResponseFormat` can cast — validation has already rejected anything else. OpenAI models produce all of `OUTPUT_FORMATS` (`jpeg`, `png`, `webp`); the requested format is sent as `output_format` and decides both the returned image's MIME type and the saved file's extension. Never transcode the saved original: the format the provider returns is the format written. Optional inline previews are separately labeled derived JPEGs and never written over originals. `background: "transparent"` needs `png` or `webp` — with `jpeg` the API returns a hard 400, which is why the registry rejects that pair in-process.

### 4. stdout is the MCP protocol channel

Anything written to stdout corrupts the JSON-RPC stream. Log with `console.error` only. ESLint enforces this (`no-console` allows `error`/`warn`).

### 5. Relative imports end in `.js`

`tsconfig` uses Node16 module resolution, so `import { x } from "./constants.js"` even though the source file is `.ts`. A bare `./constants` import compiles to a runtime "module not found".

### 6. Invalid arguments come back as a tool result, not a protocol error

When the SDK's schema validation rejects a call, the client receives `{ isError: true, content: [{ text: "Input validation error: ..." }] }`, not a JSON-RPC error. Tests and clients should check `isError`, not expect a rejection.

### 7. Options a handler must not default are `.optional()` with **no** schema default

`quality` and `complexity` (OpenAI), `temperature` (Gemini), `output_format` and edit's `resolution` are published `.optional()` with no `.default()`, which is the opposite of gotcha 1's rule for every shared option — deliberately. `transparent_background` (OpenAI) follows the same rule. The handler passes them through exactly as given and **the provider that owns the option applies its default** (`effectiveConfig` in `providers/gemini.ts` / `providers/openai.ts`, which both the request builders and the result's `settings` echo use), so an option reaches the request as a default only where that default is valid. Without this the handler could not tell "the LLM asked for temperature 0.2 on an OpenAI model" from "the SDK filled the default in", and would have to ignore the request silently. The cases below apply when both providers are enabled. Single-provider schemas omit hidden fields entirely.

- `temperature` on an OpenAI model → rejected, naming the Gemini alternative. Gemini applies `DEFAULTS.temperature` when the config carries none.
- `quality` on a Gemini model → rejected, naming the OpenAI models. OpenAI applies `DEFAULTS.quality` when the config carries none.
- `complexity` on Gemini → rejected before any input loads. OpenAI applies `DEFAULTS.complexity` (high) independently of `quality`. Both tools import the same model, quality and complexity fields from `schemas/model-options.ts`.
- edit `resolution` with `aspect_ratio: "auto"` on an OpenAI model → rejected, because the provider derives the pixel size from the ratio and `size: "auto"` would drop the resolution. Generate keeps its `.default("1K")`: it always has a ratio. `match_input` counts as an explicit ratio here: pre-load validation stands in one of the model's own ratios for it (it can only resolve to one of those), so the resolution is accepted and OpenAI applies 1K when it is omitted.
- `transparent_background: true` on a Gemini model → rejected, naming the OpenAI models; `false` is what every model already does, so it passes. No default: OpenAI's `background` is `"opaque"` unless the caller asked otherwise.
- `output_format` omitted → the handler falls back to the extension of `output_path` (`inferOutputFormatFromPath`), then to `DEFAULTS.outputFormat` except for .svg and .gif filenames, which fail before paid work. A schema default would hide the extension, so `logo.png` on a Gemini model would be saved as `logo.jpg` instead of rejected.

Give such an option a `.default()` and every call it cannot apply to starts either failing validation or being silently ignored.

### 8. Claude Code shows only the first 2,048 characters of a tool description and of the server instructions

Claude Code truncates each MCP tool description and the server `instructions` at 2,048 characters (verified in Claude Code 2.1.281, whose changelog added the user-side override `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH`); the rest never reaches the model. Field `.describe()` strings are delivered in full. So a `toolDescription(selection)` carries only the one-line purpose, the cross-field rules a caller must act on, `modelGuide(selection)` and at most two examples, in that order and nothing important near the end; a rule about one field goes in that field's `.describe()`. Keep each description under about 1,900 characters: `modelGuide(selection)` interpolates prices at runtime. `server.test.ts` fails when either description or the instructions exceed the cap (`CLAUDE_CODE_TEXT_CAP`). The instructions in `server.ts` are shown before a tool's schema is loaded (Claude Code defers MCP tools behind a search), so they say only what a caller needs before preparing inputs.

## Testing

`npm test` runs every `src/**/*.test.ts` without network calls, including native image tests. The suite exists to make the gotchas above and the invariants below fail loudly when broken; it is not a coverage exercise.

- `services/__tests__/image-size.test.ts` — the header readers on hand-built bytes: PNG, GIF, WebP VP8/VP8L/VP8X, JPEG past a DHT with EXIF orientation 5–8 swapping the edges (both byte orders) and 1–4 not, HEIC/garbage/zero edges undefined, every truncated prefix undefined (never a throw), and EXIF offsets pointing outside the segment ignored.
- `services/__tests__/file-utils.test.ts` — output path rules (trailing separator, extension replacement per output format, `-N` suffixes in both modes, `~`), and `loadInputImage`'s check order: unknown extension, an unaccepted type and an oversize file all rejected with `open` never called (it is spied through a `vi.mock` of `fs/promises`), content-type normalisation, missing content-type, and the two size gates on a fetched body (`content-length`, then the running count while it streams).
- `providers/__tests__/gemini.test.ts` — exact Interactions request shape, `aspect_ratio` omitted for `auto`, `parseInteraction` de-dup/fallbacks, the pixel size read from a hand-built JPEG (baseline and progressive) and none from other bytes, `expectedSize` against the measured table (1K values, exactly 2× at 2K, and nothing for 0.5K/4K, `auto` or a combination the model does not support), the per-image cost for the resolution the request was built with (reported with `costBasis: "per_image"` even when the response carries no token counts, dropped only when no price is known), API error mapping including rejection versus uncertain completion, `GEMINI_API_KEY` precedence.
- `providers/__tests__/openai.test.ts` — exact `images.generate` and `images.edit` request shapes, size derivation (spot checks plus an invariant sweep over every ratio x resolution), `expectedSize` equal to `openaiSize` for every model x ratio x resolution and absent for `auto`, edit files in order with an explicit MIME type, parse of dimensions and the cost arithmetic (with `costBasis: "tokens"`), refusal of a format we did not request, error mapping by status and by `code` including rejection versus uncertain completion, missing-key path and the client's `logLevel`.
- `providers/__tests__/index.test.ts` — dispatch to the provider the registry names, and validation before dispatch.
- `tools/__tests__/image-tool.test.ts` — the pipeline both paid tools share, driven once through `hokuz_generate_image`: the `num_images` loop and its `-N` filenames, a single response carrying more images than asked for, partial delivery and recovery advice, summed `usage` — the scope in **both** channels as `requests_completed`/`requests_reported` and the text line's "reported for n of m requests", counts summed over the reports that carry them and omitted rather than zeroed when none does — `aspect_error_pct` (sign, rounding) and each image's text line: the drift note on both sides of the 0.5% threshold, the expected size when delivery differs, and "size unknown" when no size was reported, and a provider that reports neither usage nor dimensions.
- `tools/__tests__/settings.test.ts` — the `settings` echo equals what the provider was sent: it mocks the Google and OpenAI SDKs (not `providers/index.js`) so one call drives both the echo and the real request builder. Gemini defaults, OpenAI's quality, complexity and background, `expected_size` equal to the `size` sent (OpenAI) and to the measured table (Gemini, including 2K and none at 0.5K), edit `auto` on each provider (no `expected_size`, no `aspect_error_pct`), edit `match_input` on each provider (the resolved ratio, `matched_input_size`, `match_error_pct` and per-image `input_aspect_change_pct`, including multiple delivery sizes and extreme matches), the text line, and no `settings` before generation.
- `tools/__tests__/{generate,edit}-image.test.ts` — only what is per tool: defaults reach the provider (including the per-provider `quality`/`complexity`/`temperature` rule), the output-format precedence, validation before image loading and before any API call, the per-model input count/size/type rejections, files written (with the format's extension), schema-boundary rejections; for edit, `match_input` resolving from the first image, keeping pre-load validation, and rejecting an unreadable/HEIC first image before the rest load and before any provider call.
- `__tests__/server.test.ts` — tool names, annotations, JSON Schema enums/defaults/`required`, output schema shape (including `settings`), package.json version, both descriptions and the server instructions within Claude Code's 2,048-character cap (gotcha 8), and the drift guard: every `IMAGE_MODELS` ID and every `QUALITIES` value is named in both `toolDescription(selection)`s, and every ID in both `model` describe strings; both `aspect_ratio` describe strings carry the 1K size lists `expectedSize` produces. `__tests__/constants.test.ts` — validation messages, the "defaults are valid for every model" invariant, and `nearestAspectRatio` (near matches, orientation, per-model extremes, ties).

**Additional control suites:** `services/__tests__/{remote-image,path-policy,image-preview-controls}.test.ts` cover connection/path boundaries (including the User-Agent on every hop) and mocked preview guards; `image-preview.test.ts` covers real decoding. `tools/__tests__/{resource-controls,input-budget}.test.ts` cover admission, cancellation and combined input limits.

**How tool tests work:** `connectTestClient()` in `src/__tests__/harness.ts` builds the real server via `createServer(selection)` and connects an SDK `Client` over `InMemoryTransport`. Provider calls are mocked with `importOriginal`, so `validateGenerationConfig` stays real; control suites also mock preview processing to avoid native decoding. This exercises the SDK's input and output schema validation exactly as a production client would.

**What to test:** the seams — request building, response parsing, path resolution, default application, validation order, and the published schema. Exact assertions on deterministic values; every "must not be called / must not appear" paired with a presence assertion in the same medium.

**What never to test:** Zod's own validation, the MCP SDK's transport, the Google or OpenAI SDK, or what the compiler already checks (`Record<ImageModel, ...>` completeness, enum membership). One test per archetype; do not restate a generate test for edit unless edit's behaviour differs.

**Before a test counts as done, mutate the code it guards and read the failure count.** A test that stays green when its behaviour breaks is deleted, not kept. Restore mutations from a saved copy, never with `git checkout -- <file>` on a dirty tree.

**Manual verification** after changes that touch the API path: `npm run build && npm run smoke` (paid; skips disabled providers). `scripts/smoke.mjs` drives the built server over stdio and checks generation and editing for both OpenAI models, Gemini Lite generation and edits, complexity defaults and overrides, a transparent PNG with visible and transparent pixels via the sharp preview, local preflight rejections that must cost nothing, and one live rejected-key call. That last step is the only thing tying the Gemini error mapping to the real SDK: the classification duck-types `status` off an error class the SDK does not export, so a bump that renames or re-types it would leave every unit test green while every live failure degraded to a generic retry. A rejected key is free.

## Adding a Parameter or a Tool

**Parameter:** (1) schema field `z.enum(OPTIONS).default(DEFAULTS.x).describe("...")` — the describe string is read by the LLM, name the options and the default; (2) handler `params.x ?? DEFAULTS.x` into `GenerationConfig`; (3) the provider modules if the request changes — a new `GenerationConfig` option must also be added to the owning provider's `effectiveConfig` (a whitelist: what it omits never reaches the request) and to `requestSettings` in `services/image-settings.ts`, `settingsLine` in `tools/image-tool.ts`, and the preflight schemas and evaluator, or it is silently neither sent nor echoed in `settings`; (4) **both** `toolDescription(selection)`s, but only if the parameter carries a cross-field rule that cannot live in its own `.describe()` — the descriptions do not list the arguments, and each must stay within the 2,048-character budget (gotcha 8), so a rule about one field goes in that field's describe string; (5) tests in the same change — the exact request-shape `toEqual` in `providers/__tests__/gemini.test.ts` and `openai.test.ts` will fail until updated, and `server.test.ts` asserts schema defaults; (6) both README parameter tables; (7) `npm run check`.

A parameter only one provider accepts follows gotcha 7 instead: `.optional()` with no `.default()`, a registry axis that says which models take it, a `getUnsupportedModelOption` branch naming the alternative, and the provider module applying its own default.

**Paid tool:** `src/schemas/newtool.ts` (`.strict()` input schema and its inferred type only — the output schema is `schemas/output.ts`) → `src/tools/newtool.ts` (`registerNewTool(server, selection)` with a `hokuz_` name, `outputSchema: imageToolOutputSchema(selection)` and `annotations: IMAGE_TOOL_ANNOTATIONS`; the handler builds a `GenerationConfig`, calls `validateGenerationConfig`, and hands the rest to `runImageTool({ config, outputPath, requestedCount, includePreview, signal, produce })`, with `catch (error) { return imageToolError(error, !pipelineStarted) }`; follow the existing handlers for preflight, pipelineStarted, admission, signal forwarding and `finally` release) → register in `src/server.ts` and add the banner line in `src/index.ts` → `tools/__tests__/newtool.test.ts` through `connectTestClient()` for the mapping and validation order (the pipeline is already covered), and the name list in `server.test.ts` → README Tools section → `npm run check`.

## Provider Modules

`providers/index.ts` is the only entry point tools use. Both paid handlers and provider dispatch pass the prompt into `validateGenerationConfig(config, { prompt, inputImageCount }, selection)` (count only for edits). `PROMPT_LIMITS` sets 32,000 Unicode code points for OpenAI and 50,000 for Gemini. Publish the largest enabled ceiling as `maxLength` on both paid tools. Keep the explicit code-point check in `schemas/shared-input.ts` because Zod string length counts UTF-16 units. For OpenAI edits only, count every line break as CRLF before checking the limit. The multipart encoder expands bare LF and CR. A live test returned HTTP 400 for 32,000 input characters including one LF (32,001 on upload) and succeeded with one fewer character. Never truncate or echo the prompt in a validation error.

Dispatch runs `validateGenerationConfig` (which throws `INVALID_MODEL_OPTION` from `getUnsupportedModelOption`) and then calls `generateImage` / `editImage` on the module named by `IMAGE_MODEL_CAPABILITIES[config.model].provider`. One table, `const PROVIDERS: Record<Provider, ProviderModule>`, is the whole dispatch: every module exports `label`, `hasApiKey()`, `getApiKey()`, `effectiveConfig`, `expectedSize`, `estimateOutputUsd`, `generateImage` and `editImage`, and neither validates. `providerLabel(p)` (the startup banner) and `enabledProviders()` (which `index.ts` boots on) are lookups over the same table, so adding a provider is a `Provider` union member plus one table entry. Each module applies its own defaults for the options it owns (gotcha 7) in one place, `effectiveConfig(config)`: its request builders read the result, and `runImageTool` echoes the same result as the output's `settings` (through `effectiveConfig` in `providers/index.ts`), so the echo cannot drift from the request.

`expectedSize(config)` (dispatched through `providers/index.ts` like `effectiveConfig`, and computed from each module's `effectiveConfig`) is the one source of the pixel size ("WxH") a request is expected to deliver, or `undefined` when the provider chooses. It feeds `settings.expected_size` and, through `schemas/output-sizes.ts`, the 1K size lists in both `aspect_ratio` describe strings; never type those numbers into a describe. OpenAI: exactly `openaiSize` (undefined for `size: "auto"`). Gemini: `GEMINI_OUTPUT_SIZE_1K` at 1K, exactly twice it at 2K (`MEASURED_SCALE`; verified on Flash and Pro), nothing at 0.5K/4K (unmeasured) or for a ratio/resolution the model does not support.

### Gemini (`providers/gemini.ts`)

One singleton `GoogleGenAI` client (key resolved `GEMINI_API_KEY` → `GOOGLE_API_KEY`). Generate sends `input: prompt` (a string); edit sends `input: [...imageBlocks, { type: "text", text: prompt }]` with images first so "first/second image" prompts resolve in order. Both use `response_format: buildResponseFormat(config)` (gotcha 2) and `generation_config: { temperature }`.

**Response parsing** (`parseInteraction`, exported): reads `interaction.output_image` first, then scans `steps[]` of type `model_output` for additional `image`/`text` blocks (de-duplicated by data), falls back to `output_text` for the description, and returns model text and usage even without images; the shared pipeline reports the missing image without inferring moderation. Each image's `width`/`height` come from `jpegPixelSize` (`services/image-size.ts`), which walks the JPEG's segments to its SOF header and reports the stored size, ignoring EXIF orientation — the API reports no size, and these models return JPEG only. The **price decides whether there is a `usage` report at all**: `estimatedCostUsd = imagePriceUsd × images.length` from `GEMINI_PRICE_PER_IMAGE_USD[model][resolution]` for the resolution the request was built with, with `costBasis: "per_image"`. `total_input_tokens` / `total_output_tokens` are attached only when the response carries them, because they did not produce that cost (Google bills per image: 0.5K and 1K report the same 1120 output image tokens). A model/resolution with no price yields no `usage` rather than a wrong one — the image is still returned.

**Error mapping:** Gemini extracts HTTP status and the provider's reason from SDK error shapes, including the array-shaped body used for invalid keys. It passes evidence to `providers/errors.ts`, which owns recovery guidance for both providers. Missing status, 408/409 and 5xx do not establish whether generation completed. Only an explicit moderation statement supports `CONTENT_BLOCKED`. Both generation and editing set request option `maxRetries: 0`.

### OpenAI (`providers/openai.ts`)

One singleton `OpenAI` client from `OPENAI_API_KEY`. Both calls send `{ model, prompt, n: 1, size, quality, complexity, output_format, background }`, where `background` is `"transparent"` only when the caller asked and `"opaque"` otherwise (never `"auto"`: the cost and the alpha channel must be predictable); edit adds `image`, an array of `toFile(Buffer.from(data, "base64"), "image-N.<ext>", { type: mimeType })` in input order. **The explicit `{ type }` is load-bearing**: a buffer without it uploads as `application/octet-stream` and the API rejects it. There is no `input_fidelity` — the SDK's doc comment claims it exists, but every current GPT Image model rejects it (`invalid_input_fidelity_model`), so it is not a parameter. The Images API has no `temperature`. The client is built with `logLevel: "warn"` so an ambient `OPENAI_LOG=debug` cannot write to stdout (gotcha 4). Both generation and editing pass `maxRetries: 0`: an interrupted paid request must not be silently repeated.

**Size derivation** (`openaiSize`, exported): OpenAI takes a free-form `WIDTHxHEIGHT`, not a resolution token, so the size is `sqrt(area * w / h) x sqrt(area * h / w)` with each edge rounded to a multiple of 16, where `area` is 1024² for `1K` and 2048² for `2K` (the same "area" reading of the tokens Gemini uses, which is why it does not reproduce OpenAI's 1536x1024 presets). No aspect ratio (edit `auto`) sends `size: "auto"` and the provider picks. The API's own rules — both edges ÷16, aspect within 1:3..3:1, edge ≤ 3840, 655,360..8,294,400 pixels — are swept in the test. Aspect ratios are targets: OpenAI rounding and Gemini output can produce different file ratios, which each image reports as `aspect_error_pct`.

**Response parsing** (`parseImagesResponse`, exported, and called **outside** the try/catch so its errors are never relabelled as request failures): `data[].b64_json` → images, `size` → `width`/`height` (absent only when the size cannot be parsed; a `size: "auto"` request comes back with the real `WxH`), `usage` → `{ inputTokens, outputTokens, estimatedCostUsd, costBasis: "tokens" }` where the cost is `(text_tokens·5 + image_tokens·8 + output_tokens·30) / 1e6` from `OPENAI_PRICE_PER_MILLION_TOKENS` — here the counts really are what produced it, which is what `"tokens"` claims and Gemini's `"per_image"` denies. A `usage` without `input_tokens_details` yields no report rather than dropping the image: on this provider no breakdown means no cost, and no cost means no report. A response whose `output_format` differs from the requested one is refused as `API_ERROR` rather than saved under the wrong extension. No image returns an empty image list; an unexpected format also carries an issue. Both preserve reported usage for the shared pipeline. `usage.requests_completed` includes completed responses without usable images.

**Error mapping:** OpenAI extracts `status` and explicit moderation/quota codes from `APIError`, then uses `providers/errors.ts`. Raw SDK exceptions remain internal causes; they are not agent-facing recovery instructions.

## File Utility Patterns

`services/path-policy.ts` expands only `~`/`~/` (with an account-home fallback), and optionally enforces `ENV_VARS.outputRoot` / `HOKUZ_OUTPUT_ROOT`. The configured root must be an existing absolute directory. Relative outputs start there. Resolve existing ancestors/symlinks before containment checks; reject outside/dangling targets and invalid roots. Both handlers preflight before paid work; saving repeats the check. This is a path policy, not protection against hostile concurrent directory replacement or a sandbox for other tools.

An explicit `output_format` wins and the saved file gets that extension. Otherwise `inferOutputFormatFromPath(outputPath)` recognizes JPEG, PNG and WebP case-insensitively. After credential checks and admission, await `preflightOutputPath(outputPath, explicitFormat, model)`. It applies the output-root policy before checking directory intent for an implicit .svg or .gif suffix. A filename raises `INVALID_MODEL_OPTION` before input loading or paid work. For these two suffixes, a trailing separator or existing directory uses the default format. Supported suffixes retain their format in directory mode. Other unrecognized suffixes retain the JPEG fallback. Keep GIF edit inputs independent of output restrictions.

`saveBase64Image(data, outputPath, format, index)` exclusively creates an unused file, writes its bytes and returns its path:

```
"~/images/" or an existing directory  → directory mode: create if missing,
                                         image-YYYY-MM-DD-HHmmss-SSS[-N].<ext>
"~/images/foo.png"                     → file mode: extension replaced → foo.jpg (jpeg)
"~/images/foo"                         → file mode: extension appended → foo.jpg (jpeg)
A TRAILING SEPARATOR always means directory, even if it does not exist yet.
index ≥ 1 appends -2, -3, … in both modes, and so does an existing file: the
saved name is claimed with exclusive creation (`wx`), so concurrent writers
cannot overwrite one another (which is what `destructiveHint: false` claims).
Only EEXIST retries the next name; at most 10,000 candidates are attempted.
```

`loadInputImage(pathOrUrl, model, signal?, remainingBytes?)` is the only way an edit input enters the process. It checks **type → allowlist → size → read** and stops at the first failure, so the bytes of an image the model would reject are never read:

- **Type**, from metadata only. Local: the extension map; an unknown or missing extension is an error, never a guessed `image/png`. URL: the `content-type` header normalised with `split(";")[0].trim().toLowerCase()` (so `image/jpeg; charset=utf-8` and `IMAGE/JPEG` both work); a missing header is an error.
- **Allowlist**: `getUnsupportedInputImage` against the model's `inputMimeTypes`.
- **Size**, against the model's `maxInputImageBytes` (Gemini 7 MB, OpenAI 50 MB). Local: `fs.stat().size` before opening, then fstat and bounded reads from a regular-file descriptor; O_NONBLOCK avoids hanging on a replacement FIFO. URL: `content-length` before the body, then a running byte count while the body streams, cancelling the read once the limit is passed — a server that omits or under-reports `content-length` cannot make us buffer an unbounded body.

Edit maintains one remaining-byte budget from `LIMITS.maxTotalInputImageBytes` (128 MiB). Check it on local metadata, opened-file metadata, actual local chunks, remote content-length and streamed chunks; decrement by actual loaded bytes before loading the next reference. Keep these local controls separate from provider capabilities.

Remote fetches use `services/remote-image.ts`: public HTTP(S) destinations only, checked in the socket lookup callback (not a separate DNS preflight), and each redirect revalidated with a five-hop limit. All returned DNS addresses must pass the conservative public-address policy. Direct connections use the original Host/TLS identity, no pooled agent/proxy and identity content encoding. Every hop sends `User-Agent: hokuz-image-gen/<version> (+repo URL)` from `package-info.ts`; `upload.wikimedia.org` answers 403 without one. Rejected bodies are cancelled/destroyed. The caller cancellation signal and one 30 s timeout span all hops and body reading.

## Error Handling

Expected failures use `ToolError(code, message, nextStep, cause?)`. Its public `issue` contains only `{ code, message, next_step }`; the cause stays internal. Providers classify evidence, file utilities explain input/output corrections, and the shared pipeline formats all delivery results.

Results are `{ status: "complete" | "partial" | "failed", images, settings?, issue?, description?, usage? }`. `settings` is the provider's `effectiveConfig` (defaults applied) plus `expected_size` from `expectedSize` when there is one, present whenever the pipeline ran and absent for rejections before it; the text channel repeats it on a `Settings:` line. Its `aspect_ratio` is the requested target; `images[].width/height` are what was delivered, and `images[].aspect_error_pct` is (delivered width/height ÷ requested ratio − 1) × 100, signed, 2 decimals, present only with an explicit ratio and a known size. Each image's text line gives its delivered size, then its error when |error| exceeds 0.5% (`ASPECT_NOTE_THRESHOLD_PCT`), then `expected_size` when the delivered size differs from it (`path (1264x848; -0.63% vs 3:2; expected 1248x832)`); an image with no known size reads `path (size unknown; inspect the file)`, so the expected size is never taken for the delivered one. `images` always lists successfully saved files; partial/failed results carry an issue. `isError` is true only for failed delivery. SDK schema-validation errors remain standard MCP errors outside this envelope.

Save each provider response before requesting another image. A later request or save failure stops generation and preserves saved paths and reported usage. Tell the caller to stop on partial delivery or uncertain completion, report any billing uncertainty and wait for explicit approval before requesting only the missing images. A failed save does not mean generation was free; an unsaved image cannot be retrieved through this tool. Cancellation saves already-returned images but does not prove an outstanding provider request stopped or was refunded.

Never equate "no image returned" with moderation or "no HTTP status" with "request never reached the provider". Both providers disable generation retries. Unknown completion must remain explicit; do not suggest automatic provider switching. `formatImageResult` renders the same facts and recovery advice into text and structured output. Preview failure remains a per-image warning and does not change successful delivery status.

## Constants Reference (`src/constants.ts`)

- `IMAGE_MODELS`: `gemini-3.1-flash-image` (default when enabled without override, Nano Banana 2), `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`. Exact IDs; do not guess new ones.
- `IMAGE_MODEL_CAPABILITIES`: every field drives behaviour — `provider`, `resolutions`, `aspectRatios`, `outputFormats`, `qualities` and `complexities` (empty = the option is rejected), `supportsTemperature`, `supportsTransparentBackground`, `maxInputImages`, `maxInputImageBytes`, `inputMimeTypes`. Adding a field that gates nothing is how the old dead `supports*` flags happened; don't.
- `ASPECT_RATIOS`: 10 base + `1:4`, `4:1`, `1:8`, `8:1` (flash only; OpenAI models take the base ten). `RESOLUTIONS`: `0.5K`, `1K`, `2K`, `4K` (`0.5K` → Gemini API `"512"`; Lite is `1K` only; Pro has no `0.5K`; OpenAI models are `1K`/`2K`). `QUALITIES`: `low`, `medium`, `high`, `xhigh`, `max` — OpenAI only, and `auto` is deliberately not exposed because its cost is unknowable. `COMPLEXITIES`: `low`, `medium`, `high` for OpenAI planning. `OUTPUT_FORMATS`: `jpeg`, `png`, `webp` (Gemini models take `jpeg` only).
- `OPENAI_PRICE_PER_MILLION_TOKENS`: `{ textInput: 5, imageInput: 8, imageOutput: 30 }`, hand-maintained, the only input to the reported cost estimate.
- `GEMINI_OUTPUT_SIZE_1K`: Gemini's output `[width, height]` at 1K for each of the 14 ratios, measured by live probes (Google publishes no table); the only input to Gemini's `expectedSize`. Hand-maintained; pinned by `gemini.test.ts`.
- `GEMINI_PRICE_PER_IMAGE_USD`: USD per image by model and resolution, hand-maintained from Google's pricing page, the only input to a Gemini result's cost estimate and the source of the Gemini figures in `modelGuide(selection)`. `constants.test.ts` pins a price for every resolution every Gemini model supports.
- `LIMITS`: 4 output images, temperature 0–2. `services/provider-selection.ts` derives the prompt and reference ceilings from the active models. Per-model input limits and types live in the registry. `DEFAULTS`: flash, `1:1`, `1K`, jpeg, 1 image, temperature 1.0 (Gemini), quality `medium` and complexity `high` (OpenAI) — pinned as a valid combination for every model by test.

`num_images > 1` is **repeated independent requests**, not an API count parameter (OpenAI's `n` is billed the same way and would return one aggregate `usage`). The loop stops on a generation or save failure, retaining saved paths and an `issue` in both response channels. `usage` is summed across the iterations. Edit `aspect_ratio: "auto"` means `config.aspectRatio` is `undefined`; never coerce it to `1:1`. Gemini omits `response_format.aspect_ratio` and still applies resolution. OpenAI sends `size: "auto"` and rejects explicit resolution. Generative edits on either provider can change composition and details; auto does not guarantee original framing or pixel-identical preservation.

Edit `aspect_ratio: "match_input"` is resolved in the edit handler or predicted from supplied dimensions in preflight, never in a provider. Order: validate with a stand-in ratio (gotcha 7) → admission → load the first image → `displayedPixelSize` (`services/image-size.ts`: header bytes only, JPEG with EXIF orientation 5–8 swapping edges, PNG, WebP, GIF; recognised by signature, not MIME type. The displayed size is the right basis: a live probe on 2026-09-24 sent an orientation-6 JPEG stored 1200x896 with `auto`, and both Gemini Lite (896x1200) and Flare (1084x1451) returned the rotated, portrait image — both providers apply EXIF orientation) → `nearestAspectRatio(model, w, h)` (`constants.ts`: smallest |ln(input ratio / option ratio)|, ties to the earlier `ASPECT_RATIOS` entry) → validate the resolved config again → load the remaining images. An unreadable size (HEIC/HEIF, or bytes that are not a readable header) is `INVALID_IMAGE_PATH` before the remaining images load and before any provider request. From then on the request uses the resolved target. `settings.match_error_pct` compares the displayed first input with that target. `images[].aspect_error_pct` compares delivery with the target. For every known delivery size, compute `images[].input_aspect_change_pct` directly from the delivered and displayed input ratios, using the input as denominator. Never subtract rounded percentages. Show this comparison even below 0.5%. Omit it for auto, explicit ratios and unknown delivered sizes.

### Adding or updating a model

1. Add the exact ID to `IMAGE_MODELS` and an entry to `IMAGE_MODEL_CAPABILITIES`. A Gemini model also needs a row in `GEMINI_PRICE_PER_IMAGE_USD` with a price for each of its resolutions, or `constants.test.ts` fails and its results would carry no cost. A Gemini model is also published with the shared `GEMINI_OUTPUT_SIZE_1K` grid (and its 2K double) for every ratio it supports, so verify its output sizes with a live probe (a few ratios at 1K and 2K) before listing it; if they differ, the table must become per-model, not silently shared. The same applies to a new resolution: `MEASURED_SCALE` in `providers/gemini.ts` publishes only what was measured.
2. New resolution/aspect tokens go in `RESOLUTIONS` / `ASPECT_RATIOS` (a new resolution also needs its Gemini `image_size` token in `IMAGE_SIZE_API_VALUES` in `providers/gemini.ts`, and its pixel area in `RESOLUTION_PIXEL_AREA` in `providers/openai.ts`; a new aspect ratio needs a live-probed Gemini 1K size in `GEMINI_OUTPUT_SIZE_1K` and a row in the README "Output sizes" table).
3. Smoke-test the ID against that provider's API; IDs are not guaranteed stable.
4. If the model belongs to a new provider, add it to `Provider`, write `providers/<name>.ts` exporting `label`, `hasApiKey`, `getApiKey`, `effectiveConfig`, `expectedSize`, `estimateOutputUsd`, `generateImage` and `editImage`, add it to the `PROVIDERS` table in `providers/index.ts`, and add the key to `ENV_VARS`.
5. Update the model enum assertion in `server.test.ts`, the model line in `modelGuide(selection)` (`tools/image-tool.ts`, which both `toolDescription(selection)`s embed, so it is edited once; the new line must fit both descriptions' 2,048-character budget, gotcha 8, and edit has the least headroom), the shared `modelIdSchema` in `schemas/model-options.ts`, and the README model and cost tables. A Gemini model's prices in `modelGuide(selection)` come from `GEMINI_PRICE_PER_IMAGE_USD` and must not be typed in; its latency, the OpenAI estimates in `QualitySchema` and the README tables are still hand-maintained.

## Claude's Operating Guidelines

**Show Before You Code** — when a change alters anything the calling LLM reads or a user sees: a `toolDescription(selection)`, a schema `.describe()`, the JSON Schema shape (new field, changed default, changed `required`), response text, or an error message. Show the before/after string and confirm before implementing. Internal refactors, new tests, and doc-only edits do not trigger this.

**Reasoning-First** — every code change:
1. Reads the existing tool, schema, and service first; both paid tools share one structure, so a new behaviour usually has a home already.
2. States *why* it is needed and *how* it fits the three-file tool pattern.
3. Passes the **deletion test** before adding an abstraction (see Code Quality).
4. Ships with its tests. A change without a test that would fail on regression is incomplete.
5. Ends with `npm run check` green.

**Review battery.** Before a PR, or after any phase that touches schemas, descriptions, `file-utils.ts`, the request path, or tests, run `/deep-review` (scope: `staged` | `unstaged` | `branch`). It picks 1-4 lenses from `.claude/agents/review-*.md` — silent-failures, tool-contract, test-fidelity, input-safety, simplicity — evaluates their findings, and produces an action plan; you own the verdict, not the lenses. `review-falsifier` runs the built server against the real API and costs money: `--falsify` or an explicit ask only. After writing tests, run `/test-reflect`.

**Keep the four hand-maintained surfaces in sync** when a task adds a parameter, model, or tool or changes a documented behaviour: this file, the README tables, both `toolDescription(selection)`s, and the schema `.describe()` strings — plus any review lens in `.claude/agents/` that cites the changed fact. Stale instruction files have caused real errors.

## User Decisions and Recommendations

You are only able to provide information and recommendations—you cannot make decisions for the user.

**When you encounter a decision point:**

1. **Explain why a decision is needed.** What's the context? What's at stake? Frame it so it can be understood in isolation.

2. **Present at least 2 options with tradeoffs.** For each option: what's good about it, what's bad about it, and how reversible is it?

3. **Make a clear recommendation.** State which option you'd suggest and why.

4. **Gauge importance (1-5).** For low-stakes decisions (1-2) where you're confident, you may proceed. For anything higher, STOP—do not proceed to implementation until the user has decided and you clearly understand the decision and its implications.

If anything is unclear or ambiguous in the documentation, the user makes the call.

**Escalate when:**
- The published tool contract changes (schema fields, defaults, `required`, tool names)
- A dependency or Node version bump changes runtime behaviour
- Trade-offs have no clear winner after analysis
- Current approach contradicts established patterns

## Implementation Guidelines

Use modern TypeScript, Node ESM, and MCP SDK patterns.

### Code Quality

- Write code optimized for change: small focused functions with single responsibilities, clear names that explain intent not implementation — because all successful systems evolve.
- Structure code as isolated, testable components that can be understood and changed independently — the only meaningful measure of code quality is how safely and easily it can be modified.
- Prefer boring and obvious: The best solution is rarely the clever one. Write code that a tired developer can understand at 3am. Save abstractions for when duplication actually hurts, not when you imagine it might. Simple, direct, and easy to change — not sophisticated or elegant.
- **Before you commit a substantive comment or docstring, grep its distinctive phrase across `src/`, `README.md`, and this file.** A hit usually means the invariant already has a home — and a restatement is not maintained: when the invariant changes only one copy gets edited, so the rest become confidently wrong. Decide which site is authoritative (the code the constraint binds, or the CLAUDE.md that owns the rule), leave the statement there, and reference it or write nothing. Only state constraints the code cannot show.

**Reason about structure in this vocabulary — and apply it when writing code, not just when refactoring:**
- **Deep modules over shallow** — maximize behavior behind a *small interface* (leverage); if a module's interface is nearly as complex as its implementation, it's shallow — fold it away. (A deep module can still be small functions inside.)
- **Place seams deliberately** — a seam is where behavior can change without editing in place; add one only where something actually varies (*one adapter = hypothetical seam, two = real*).
- **Locality** — make change, bugs, and tests concentrate in one place, not spread across callers.
- **The interface is the test surface** — test through the interface, not past it.
- **Deletion test** — before keeping an abstraction, ask: would deleting it *concentrate* complexity (keep it) or just *move* it (drop it)?
- **Category names make claims** — a name that groups (`…economics`, `…metadata`) asserts its members behave alike; enumerate them and check. False for one member means the *abstraction* is wrong, not the name.

**More architecture is not more depth** — depth comes from *consolidating* behavior behind a smaller interface, not from adding layers or seams; the simplest structure that yields real depth wins.

## Optional inline previews

`services/image-operation.ts` admits one active image call per process, shared by both paid tools. Acquire after configuration validation and before input loading/provider work; always release in the handler's `finally`. Overlap returns `SERVER_BUSY` with instructions to wait without a queue. This does not constrain other processes.

Pass the MCP request abort signal separately from GenerationConfig through loaders/providers and into the shared pipeline. Cancellation stops further requests/previews and maps to REQUEST_CANCELLED with instructions against automatic retry. Save already-returned paid results even after cancellation. In-flight native work retains the active slot until it settles; a JavaScript cancellation is not native-process termination.

Both paid input schemas publish `include_preview: false`. Use the shared preview and transparency fields in `schemas/shared-input.ts`. Check original alpha on explicit transparent output, even without previews. Return `images[].transparency` with status `opaque`, `invisible`, `nonopaque_visible` or `unavailable` and a controlled reason for the last case. Never infer background quality from channel extrema. If no measurements are available, inspect the saved original without another generation request. No supported transparent model offers 4K, 0.5K or the four extreme ratios. Check combined requirements before suggesting a model switch. The preview flag is a tool-layer option passed only to `runImageTool`, never `GenerationConfig` or a provider. The pipeline saves all requested originals before measuring alpha or deriving previews via `services/image-preview.ts`; the requested-count slice caps inspection and preview counts. Original bytes, paths, MIME/format, dimensions, usage and partial-delivery `issue` remain authoritative.

The helper receives the caller abort signal and checks it before processing and after each awaited stage, including decoder import. A running native stage must settle before the shared admission slot is released; never use an abandoned Promise.race to release it early. Pixel/edge boundary tests use mocked metadata; small native fixtures retain decoding, alpha and compositing coverage.

The helper dynamically imports optional `sharp` only for enabled calls. An already-built server can generate/edit without it; source builds, typechecking and tests require the package installed, so development uses a normal install. It accepts byte-signature-checked JPEG/PNG/WebP, 32 MiB compressed input, 25 million pixels, 16,384-pixel edges, one frame and unsigned 8-bit channels. Each 512×512-bounded panel preserves aspect without upscaling/cropping; nonopaque images get white-left/navy-right panels, opaque images one panel. JPEG output is capped at 200 KiB per saved image. Output pipelines have a 3-second processing timeout, excluding native queue time. Original statistics and metadata do not honor that timeout; their work is bounded by input bytes/pixels. These are preview limits, not provider limits or a process-wide memory/deadline guarantee.

`images[].preview` points to its `content` image block and carries original alpha-channel presence and pixel min/max before resizing/compositing. No channel means effective opacity 255–255. Channel presence or PNG format alone does not prove transparent pixels; extrema do not certify clean edges or preservation. Non-8-bit/multiframe inputs get no preview rather than misleading normalized statistics. Any preview/import/processing failure becomes per-image `preview_warning` plus text, never a paid-call failure or retry. Calls with neither preview nor transparency requested do no decoder work. Share one guarded measurement and create the JPEG only for a preview. A later preview failure must preserve measured alpha. Preview base64 belongs only in `ImageContent.data`; clients using `functions.exec` must forward it via `image(block)` instead of stringifying it.
