/**
 * The `settings` a result echoes must be what the provider was sent, including
 * the defaults the provider applied. Unlike the other tool suites this one
 * mocks the provider SDKs, not `providers/index.js`, so each test drives the
 * echo and the real request builder in the same call and compares the two.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { BASE_ASPECT_RATIOS, DEFAULTS, QUALITIES } from "../../constants.js";
import type { ImageToolOutput } from "../../schemas/output.js";
import { pngHeader } from "../../__tests__/fixtures.js";

const sdk = vi.hoisted(() => ({ interactions: vi.fn(), generate: vi.fn(), edit: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class { interactions = { create: sdk.interactions }; },
}));
vi.mock("openai", async (importOriginal) => ({
  ...await importOriginal<typeof import("openai")>(),
  default: class { images = { generate: sdk.generate, edit: sdk.edit }; },
}));
vi.stubEnv("GEMINI_API_KEY", "test-key");
vi.stubEnv("OPENAI_API_KEY", "test-key");

const { connectTestClient, firstText } = await import("../../__tests__/harness.js");

const IMG = Buffer.from("image bytes").toString("base64");
let harness: Awaited<ReturnType<typeof connectTestClient>>;
let tmp: string;
let input: string;

beforeEach(async () => {
  vi.resetAllMocks();
  sdk.interactions.mockResolvedValue({ output_image: { data: IMG, mime_type: "image/jpeg" } });
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hokuz-settings-"));
  input = path.join(tmp, "in.png");
  await fs.writeFile(input, "png bytes");
  harness = await connectTestClient();
});

afterEach(async () => {
  await harness.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

const settingsOf = (result: { structuredContent?: Record<string, unknown> }) =>
  (result.structuredContent as ImageToolOutput).settings;
const settingsLineOf = (result: Parameters<typeof firstText>[0]) =>
  firstText(result).split("\n").find((line) => line.startsWith("Settings: "));

it("matches every fixed OpenAI forecast to the actual Images API request", async () => {
  sdk.generate.mockResolvedValue({ data: [{ b64_json: IMG }] });
  for (const model of ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"]) {
    for (const aspect_ratio of BASE_ASPECT_RATIOS) {
      for (const resolution of ["1K", "2K"]) {
        for (const quality of QUALITIES) {
          const options = { model, aspect_ratio, resolution, quality };
          const check = await harness.callTool("hokuz_preflight_image", { operation: "generate", ...options });
          const paid = await harness.callTool("hokuz_generate_image", { prompt: "p", output_path: tmp, ...options });
          const { expected_size, ...settings } = settingsOf(paid)!;
          const [request] = sdk.generate.mock.calls.at(-1)!;
          expect(request).toMatchObject({ model, quality, size: expected_size });
          expect(check.structuredContent).toMatchObject({
            results: [{ status: "compatible", settings, expected_size: request.size, output_only_usd_each: expect.any(Number) }],
          });
        }
      }
    }
  }
  expect(sdk.generate).toHaveBeenCalledTimes(200);
});

describe("settings echo", () => {
  it("echoes the Gemini defaults the request was built with", async () => {
    const result = await harness.callTool("hokuz_generate_image", { prompt: "p", output_path: tmp });

    const [request] = sdk.interactions.mock.calls[0];
    expect(request).toMatchObject({
      model: DEFAULTS.model,
      response_format: { image_size: "1K", aspect_ratio: "1:1", mime_type: "image/jpeg" },
      generation_config: { temperature: DEFAULTS.temperature },
    });
    expect(settingsOf(result)).toEqual({
      model: DEFAULTS.model,
      aspect_ratio: request.response_format.aspect_ratio,
      resolution: request.response_format.image_size,
      // The measured Gemini size for 1:1 at 1K (GEMINI_OUTPUT_SIZE_1K).
      expected_size: "1024x1024",
      output_format: "jpeg",
      temperature: request.generation_config.temperature,
    });
    expect(settingsLineOf(result)).toBe(
      "Settings: gemini-3.1-flash-image, aspect_ratio 1:1 (target), 1K, expected_size 1024x1024, jpeg, temperature 1"
    );
  });

  it("echoes the measured Gemini size for the ratio and resolution requested, and none where it was not measured", async () => {
    const pro = await harness.callTool("hokuz_generate_image", {
      prompt: "p", output_path: tmp, model: "gemini-3-pro-image", aspect_ratio: "16:9", resolution: "2K",
    });
    expect(sdk.interactions.mock.calls[0][0].response_format).toMatchObject({ aspect_ratio: "16:9", image_size: "2K" });
    // 2K is exactly twice the measured 1K size (1376x768).
    expect(settingsOf(pro)).toMatchObject({ resolution: "2K", expected_size: "2752x1536" });

    const quarter = await harness.callTool("hokuz_generate_image", {
      prompt: "p", output_path: tmp, aspect_ratio: "1:8", resolution: "0.5K",
    });
    expect(sdk.interactions.mock.calls[1][0].response_format).toMatchObject({ aspect_ratio: "1:8", image_size: "512" });
    expect(settingsOf(quarter)).toMatchObject({ aspect_ratio: "1:8", resolution: "0.5K" });
    expect(settingsOf(quarter)).not.toHaveProperty("expected_size");
    expect(settingsLineOf(quarter)).toBe("Settings: gemini-3.1-flash-image, aspect_ratio 1:8 (target), 0.5K, jpeg, temperature 1");
  });

  it("echoes OpenAI's quality default and the transparent background it sent", async () => {
    sdk.generate.mockResolvedValue({ created: 0, data: [{ b64_json: IMG }], size: "1360x768", output_format: "png" });

    const result = await harness.callTool("hokuz_generate_image", {
      prompt: "p", output_path: path.join(tmp, "logo.png"), model: "gpt-image-2.6-flare",
      aspect_ratio: "16:9", transparent_background: true,
    });

    const [request] = sdk.generate.mock.calls[0];
    expect(request).toMatchObject({
      size: "1360x768", quality: DEFAULTS.quality, complexity: "high", output_format: "png", background: "transparent",
    });
    expect(settingsOf(result)).toEqual({
      model: "gpt-image-2.6-flare",
      aspect_ratio: "16:9",
      resolution: "1K",
      expected_size: request.size,
      output_format: request.output_format,
      quality: request.quality,
      complexity: request.complexity,
      transparent_background: true,
    });
    expect(settingsLineOf(result)).toBe(
      "Settings: gpt-image-2.6-flare, aspect_ratio 16:9 (target; delivered pixel size per image above), 1K, expected_size 1360x768, png, quality medium, complexity high, transparent_background true"
    );
  });

  it("sends Sunburst with independent quality and complexity and echoes the opaque background", async () => {
    sdk.generate.mockResolvedValue({ created: 0, data: [{ b64_json: IMG }], size: "1024x1024" });

    const result = await harness.callTool("hokuz_generate_image", {
      prompt: "p", output_path: tmp, model: "gpt-image-2.6-sunburst", quality: "high", complexity: "medium",
    });

    const [request] = sdk.generate.mock.calls[0];
    expect(request).toMatchObject({
      model: "gpt-image-2.6-sunburst", quality: "high", complexity: "medium", background: "opaque",
    });
    expect(settingsOf(result)).toMatchObject({
      model: request.model, quality: request.quality, complexity: request.complexity, transparent_background: false,
    });
    expect(settingsOf(result)).not.toHaveProperty("temperature");
  });

  it("echoes edit auto as auto: Gemini still applies its resolution", async () => {
    const result = await harness.callTool("hokuz_edit_image", {
      prompt: "p", image_paths: [input], output_path: tmp,
    });

    const [request] = sdk.interactions.mock.calls[0];
    expect(request.response_format).not.toHaveProperty("aspect_ratio");
    expect(request.response_format.image_size).toBe("1K");
    expect(settingsOf(result)).toEqual({
      model: DEFAULTS.model, aspect_ratio: "auto", resolution: "1K", output_format: "jpeg",
      temperature: request.generation_config.temperature,
    });
    expect(request.generation_config.temperature).toBe(DEFAULTS.temperature);
    expect(settingsLineOf(result)).toBe("Settings: gemini-3.1-flash-image, aspect_ratio auto, 1K, jpeg, temperature 1");
  });

  it("echoes edit auto as auto with no resolution on OpenAI, which chose the size", async () => {
    sdk.edit.mockResolvedValue({ created: 0, data: [{ b64_json: IMG }], size: "1536x1024" });

    const result = await harness.callTool("hokuz_edit_image", {
      prompt: "p", image_paths: [input], output_path: tmp, model: "gpt-image-2.6-flare",
    });

    expect(sdk.edit.mock.calls[0][0]).toMatchObject({ size: "auto", quality: DEFAULTS.quality, complexity: "high", background: "opaque" });
    expect(settingsOf(result)).toEqual({
      model: "gpt-image-2.6-flare", aspect_ratio: "auto", output_format: "jpeg",
      quality: DEFAULTS.quality, complexity: "high", transparent_background: false,
    });
    // The delivered size is known, but with no requested ratio there is no error to report.
    expect((result.structuredContent as ImageToolOutput).images).toEqual([
      { path: expect.any(String), format: "jpeg", width: 1536, height: 1024 },
    ]);
    expect(settingsLineOf(result)).toBe(
      "Settings: gpt-image-2.6-flare, aspect_ratio auto, jpeg, quality medium, complexity high, transparent_background false"
    );
  });

  describe("edit match_input", () => {
    it("reports the nearest target without inferring the delivered shape from the expected size", async () => {
      await fs.writeFile(input, pngHeader(1200, 896));
      const result = await harness.callTool("hokuz_edit_image", {
        prompt: "p", image_paths: [input], output_path: tmp, aspect_ratio: "match_input",
      });

      const [request] = sdk.interactions.mock.calls[0];
      expect(request.response_format).toMatchObject({ aspect_ratio: "4:3", image_size: "1K" });
      expect(settingsOf(result)).toEqual({
        model: DEFAULTS.model,
        aspect_ratio: request.response_format.aspect_ratio,
        matched_input_size: "1200x896",
        match_error_pct: 0.45,
        resolution: request.response_format.image_size,
        expected_size: "1200x896",
        output_format: "jpeg",
        temperature: DEFAULTS.temperature,
      });
      expect(settingsLineOf(result)).toBe(
        "Settings: gemini-3.1-flash-image, aspect_ratio 4:3 (nearest supported to input 1200x896, input +0.45% vs 4:3; target), 1K, expected_size 1200x896, jpeg, temperature 1"
      );
      expect((result.structuredContent as ImageToolOutput).images[0]).not.toHaveProperty("input_aspect_change_pct");
      expect(firstText(result)).toContain("size unknown");
    });

    it("compares each delivered shape directly to the input even when target error is zero", async () => {
      await fs.writeFile(input, pngHeader(1200, 896));
      sdk.edit.mockResolvedValueOnce({ data: [{ b64_json: IMG }], size: "2368x1776" })
        .mockResolvedValueOnce({ data: [{ b64_json: IMG }], size: "1200x896" });
      const result = await harness.callTool("hokuz_edit_image", {
        prompt: "p", image_paths: [input], output_path: tmp, aspect_ratio: "match_input",
        model: "gpt-image-2.6-flare", resolution: "2K", num_images: 2,
      });
      expect(result.structuredContent).toMatchObject({
        settings: { aspect_ratio: "4:3", match_error_pct: 0.45 },
        images: [
          { aspect_error_pct: 0, input_aspect_change_pct: -0.44 },
          { aspect_error_pct: 0.45, input_aspect_change_pct: 0 },
        ],
      });
      expect(firstText(result)).toContain("2368x1776; aspect ratio 0.44% narrower than input 1200x896");
      expect(firstText(result)).toContain("1200x896; 0% aspect change vs input 1200x896 (rounded)");
    });

    it("echoes on OpenAI the size it requested and does not call a far-off shape matched", async () => {
      // 1:8 has no OpenAI ratio: the nearest is 9:16, and the input is 77.78% narrower than it.
      await fs.writeFile(input, pngHeader(256, 2048));
      sdk.edit.mockResolvedValue({ created: 0, data: [{ b64_json: IMG }], size: "1536x2736" });

      const result = await harness.callTool("hokuz_edit_image", {
        prompt: "p", image_paths: [input], output_path: tmp, aspect_ratio: "match_input",
        model: "gpt-image-2.6-sunburst", resolution: "2K", complexity: "low",
      });

      const [request] = sdk.edit.mock.calls[0];
      expect(request).toMatchObject({ model: "gpt-image-2.6-sunburst", size: "1536x2736", complexity: "low" });
      expect(settingsOf(result)).toEqual({
        model: request.model,
        aspect_ratio: "9:16",
        matched_input_size: "256x2048",
        match_error_pct: -77.78,
        resolution: "2K",
        expected_size: request.size,
        output_format: "jpeg",
        quality: DEFAULTS.quality,
        complexity: request.complexity,
        transparent_background: false,
      });
      // aspect_error_pct is still measured against the ratio sent (1536x2736 is -0.19% from 9:16).
      expect((result.structuredContent as ImageToolOutput).images[0]).toMatchObject({
        width: 1536, height: 2736, aspect_error_pct: -0.19, input_aspect_change_pct: 349.12,
      });
      expect(firstText(result)).toContain("349.12% wider than input 256x2048");
      expect(settingsLineOf(result)).toBe(
        "Settings: gpt-image-2.6-sunburst, aspect_ratio 9:16 (nearest supported to input 256x2048, input -77.78% vs 9:16; target; delivered pixel size per image above), 2K, expected_size 1536x2736, jpeg, quality medium, complexity low, transparent_background false"
      );
    });
  });

  it("carries no settings when the call is rejected before generation", async () => {
    const result = await harness.callTool("hokuz_generate_image", {
      prompt: "p", output_path: tmp, model: "gpt-image-2.6-flare", temperature: 0.5,
    });

    expect(result.structuredContent).toMatchObject({ status: "failed", issue: { code: "INVALID_MODEL_OPTION" } });
    expect(result.structuredContent).not.toHaveProperty("settings");
    expect(settingsLineOf(result)).toBeUndefined();
    expect(sdk.generate).not.toHaveBeenCalled();
  });
});

describe("selected provider routing", () => {
  it.each([
    ["openai", undefined, "gpt-image-2.6-flare"],
    ["gemini", undefined, "gemini-3.1-flash-image"],
    ["openai,gemini", "gpt-image-2.6-sunburst", "gpt-image-2.6-sunburst"],
    ["gemini", "gemini-3-pro-image", "gemini-3-pro-image"],
  ])("aligns omitted models across preflight, generation and editing for %s with override %s", async (setting, override, model) => {
    const { resolveProviderSelection } = await import("../../services/provider-selection.js");
    const client = await connectTestClient(resolveProviderSelection(["openai", "google"], setting, override));
    const response = { data: [{ b64_json: IMG }], size: "1024x1024" };
    sdk.generate.mockResolvedValue(response);
    sdk.edit.mockResolvedValue(response);
    try {
      for (const operation of ["generate", "edit"]) {
        const preflight = await client.callTool("hokuz_preflight_image", { operation });
        const paid = await client.callTool(`hokuz_${operation}_image`, {
          prompt: "p", output_path: tmp, ...(operation === "edit" && { image_paths: [input] }),
        });
        expect(paid.structuredContent).toMatchObject({ status: "complete", settings: { model } });
        const { expected_size, ...settings } = settingsOf(paid)!;
        expect(preflight.structuredContent?.results).toMatchObject([{ model, settings, expected_size: expected_size ?? null }]);
      }
      const requests = [...sdk.interactions.mock.calls, ...sdk.generate.mock.calls, ...sdk.edit.mock.calls];
      expect(requests.map(([request]) => request.model)).toEqual([model, model]);
      expect(sdk.interactions).toHaveBeenCalledTimes(model.startsWith("gemini") ? 2 : 0);
    } finally { await client.close(); }
  });

  it("rejects stale IDs, inferred formats and hidden options before loading or charging, even with both keys set", async () => {
    const { resolveProviderSelection } = await import("../../services/provider-selection.js");
    const client = await connectTestClient(resolveProviderSelection(["openai", "google"], "gemini"));
    const files = await import("../../services/file-utils.js");
    const load = vi.spyOn(files, "loadInputImage");
    const args = { prompt: "p", image_paths: [input], output_path: tmp };
    try {
      for (const stale of [
        { model: "gpt-image-2.6-flare" }, { model: "gpt-image-2.5-flare" }, { quality: "low" }, { transparent_background: false },
      ]) {
        const result = await client.callTool("hokuz_edit_image", { ...args, ...stale });
        expect(result.isError).toBe(true);
        expect(firstText(result)).toContain("Input validation error");
        expect(firstText(result)).not.toMatch(/OpenAI|gpt-image/);
      }
      const inferred = await client.callTool("hokuz_edit_image", { ...args, output_path: path.join(tmp, "logo.png") });
      expect(inferred.structuredContent).toMatchObject({ issue: { next_step: expect.stringContaining(".jpg") } });
      expect(firstText(inferred)).not.toMatch(/OpenAI|gpt-image/);
      expect(load).not.toHaveBeenCalled();
      expect(sdk.edit).not.toHaveBeenCalled();
      expect(sdk.interactions).not.toHaveBeenCalled();
      const valid = await client.callTool("hokuz_edit_image", args);
      expect(valid.structuredContent).toMatchObject({ status: "complete" });
      expect(load).toHaveBeenCalledTimes(1);
      expect(sdk.interactions).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
      await client.close();
    }
  });
});
