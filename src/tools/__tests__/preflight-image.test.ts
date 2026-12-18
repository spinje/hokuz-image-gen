import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connectTestClient, firstText } from "../../__tests__/harness.js";
import { acquireImageOperation } from "../../services/image-operation.js";
import { IMAGE_MODELS } from "../../constants.js";
import * as providers from "../../providers/index.js";
import * as files from "../../services/file-utils.js";
import * as remote from "../../services/remote-image.js";
import * as previews from "../../services/image-preview.js";
import type { PreflightOutput } from "../../schemas/preflight.js";

const flare = "gpt-image-2.6-flare";
const name = "hokuz_preflight_image";
let client: Awaited<ReturnType<typeof connectTestClient>>;

beforeEach(async () => {
  client = await connectTestClient();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await client.close();
});

async function check(args: Record<string, unknown>) {
  const result = await client.callTool(name, args);
  expect(result.isError, firstText(result)).not.toBe(true);
  const output = result.structuredContent as PreflightOutput;
  expect(output.results.length).toBeGreaterThan(0);
  return { ...output, text: firstText(result) };
}

it("quotes output separately from billing without requiring a key, valid root or paid slot", async () => {
  for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY"]) vi.stubEnv(key, undefined);
  vi.stubEnv("HOKUZ_OUTPUT_ROOT", "invalid-relative-root");
  const release = acquireImageOperation();
  try {
    const plan = await check({ operation: "generate", model: flare, aspect_ratio: "16:9", resolution: "2K", num_images: 3 });
    expect(plan.requests_per_option).toBe(3);
    expect(plan.results).toEqual([{
      model: flare, status: "compatible", expected_size: "2736x1536", size_basis: "requested_pixels",
      settings: {
        model: flare, aspect_ratio: "16:9", resolution: "2K", quality: "medium", complexity: "high",
        output_format: "jpeg", transparent_background: false,
      },
      output_only_usd_each: 0.04794, output_only_usd_batch: 0.14382,
    }]);
    expect(plan.scope).toContain("exclude");
    expect(plan.text).toContain(plan.scope);
    for (const part of ["2736x1536", "$0.14382 for the batch ($0.04794 each)", "3 request"]) expect(plan.text).toContain(part);
    const paid = await client.callTool("hokuz_generate_image", { model: flare, prompt: "p", output_path: "out.jpg" });
    expect(paid.structuredContent).toMatchObject({ issue: { code: "MISSING_API_KEY" } });
  } finally {
    release();
  }
});

it("keeps per-image pricing independent of Gemini size measurements", async () => {
  const auto = await check({ operation: "edit", temperature: 0, transparent_background: false });
  expect(auto.input_count).toBe(1);
  expect(auto.results[0]).toMatchObject({
    settings: { temperature: 0, aspect_ratio: "auto", resolution: "1K" },
    expected_size: null, size_basis: "provider_chooses", output_only_usd_each: 0.067,
  });
  const large = await check({ operation: "generate", resolution: "4K" });
  expect(large.results[0]).toMatchObject({ expected_size: null, size_basis: "unmeasured", output_only_usd_each: 0.151 });
  const largeAuto = await check({ operation: "edit", resolution: "4K" });
  expect(largeAuto.results[0]).toMatchObject({
    expected_size: null, size_basis: "provider_chooses", output_only_usd_each: 0.151,
    next_step: expect.stringContaining("No measured size"),
  });
  const lite = await check({ operation: "generate", model: "gemini-3.1-flash-lite-image", aspect_ratio: "3:2", num_images: 4 });
  expect(lite.results[0]).toMatchObject({ expected_size: "1264x848", size_basis: "measured_prediction", output_only_usd_batch: 0.1344 });
});

it("distinguishes unknown OpenAI auto costs from invalid explicit resolution", async () => {
  const args = { operation: "edit", model: flare };
  const auto = await check(args);
  expect(auto.results[0]).toMatchObject({
    status: "compatible", expected_size: null, size_basis: "provider_chooses",
    output_only_usd_each: null, output_only_usd_batch: null,
    next_step: expect.stringContaining("match_input"),
  });
  expect(auto.text).toContain("match_input");
  const invalid = await check({ ...args, resolution: "2K" });
  expect(invalid.results[0]).toMatchObject({
    status: "incompatible", issue: { code: "INVALID_MODEL_OPTION", next_step: expect.stringContaining("match_input") },
  });
  expect(invalid.text).toContain("cannot apply resolution");
});

it("checks conflicts before missing dimensions and never quotes a stand-in ratio", async () => {
  const args = { operation: "edit", model: flare, aspect_ratio: "match_input", resolution: "2K" };
  const pending = await check(args);
  expect(pending.results).toEqual([{ model: flare, status: "needs_dimensions", next_step: expect.stringContaining("first_input_size") }]);
  expect(pending.text).toContain("first_input_size");
  expect(pending.text).not.toContain("1:1");
  const invalid = await check({ ...args, resolution: "4K", transparent_background: true });
  expect(invalid.results[0]).toEqual({
    model: flare, status: "incompatible", issue: {
      code: "INVALID_MODEL_OPTION", message: expect.stringContaining("No supported model combines"), next_step: expect.stringContaining("1K or 2K"),
    },
  });
  expect(invalid.text).toContain("4K");
});

it.each([
  ["1200x896", "2K", "4:3", "2368x1776", -0.44],
  ["256x2048", "1K", "9:16", "768x1360", 351.76],
])("predicts shape change directly from %s", async (first_input_size, resolution, ratio, expected_size, change) => {
  const plan = await check({
    operation: "edit", model: flare, aspect_ratio: "match_input", first_input_size, resolution,
    quality: "high", complexity: "low", output_format: "webp", transparent_background: true,
  });
  expect(plan.results[0]).toMatchObject({
    settings: { aspect_ratio: ratio, complexity: "low", output_format: "webp", transparent_background: true },
    first_input_size, expected_size, predicted_aspect_change_pct: change,
  });
  if (resolution === "2K") expect(plan.results[0]).toMatchObject({ output_only_usd_each: 0.08043 });
  expect(plan.text).toContain(`${change}%`);
  expect(plan.text).toContain(first_input_size);
});

it.each([
  [{ prompt: "p" }, "prompt"],
  [{ image_paths: ["a"] }, "image_paths"],
  [{ output_path: "x.png" }, "output_path"],
  [{ include_preview: true }, "include_preview"],
  [{ aspect_ratio: "auto" }, "auto"],
  [{ input_count: 2 }, "input_count"],
  [{ aspect_ratio: "match_input", input_count: 1, first_input_size: "900x600" }, "omit input_count and first_input_size"],
  [{ first_input_size: "10x10" }, "match_input"],
  [{ operation: "edit", aspect_ratio: "match_input", first_input_size: "0x4" }, "first_input_size"],
  [{ model: "gpt-image-2.5-flare" }, "replaced 'gpt-image-2.5-flare' with 'gpt-image-2.6-flare'"],
] as const)("explains malformed planning input %o", async (args, hint) => {
  const result = await client.callTool(name, { operation: "generate", ...args });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain(hint);
});

it("avoids every paid I/O boundary on both success and incompatibility", async () => {
  const response = { images: [{ data: "YWJj", mimeType: "image/jpeg" }] };
  const boundaries = [
    vi.spyOn(providers, "requireProviderKey").mockImplementation(() => {}),
    vi.spyOn(providers, "generateImage").mockResolvedValue(response),
    vi.spyOn(providers, "editImage").mockResolvedValue(response),
    vi.spyOn(files, "preflightOutputPath").mockResolvedValue(undefined),
    vi.spyOn(files, "loadInputImage"),
    vi.spyOn(remote, "fetchRemoteImage").mockResolvedValue(new Response("abc", { headers: { "content-type": "image/jpeg" } })),
    vi.spyOn(files, "saveBase64Image").mockResolvedValue("out.jpg"),
    vi.spyOn(previews, "inspectImage").mockRejectedValue(new Error("test")),
  ];
  await check({ operation: "generate", compare_models: true });
  await check({ operation: "edit", model: flare, aspect_ratio: "match_input", first_input_size: "900x600" });
  await check({ operation: "edit", model: flare, temperature: 0 });
  for (const boundary of boundaries) expect(boundary).not.toHaveBeenCalled();
  const paid = { prompt: "p", output_path: "out.jpg", include_preview: true };
  await client.callTool("hokuz_generate_image", paid);
  await client.callTool("hokuz_edit_image", { ...paid, image_paths: ["https://example.com/image.jpg"] });
  for (const boundary of boundaries) expect(boundary).toHaveBeenCalled();
});

it("keeps internal failures distinct from incompatibility without exposing their cause", async () => {
  vi.spyOn(providers, "estimateOutputUsd").mockImplementationOnce(() => { throw new Error("private diagnostic"); });
  const result = await client.callTool(name, { operation: "generate" });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain("failed unexpectedly");
  expect(firstText(result)).not.toContain("private diagnostic");
});

it("checks reference limits before matching and avoids suggesting a model that cannot keep 4K", async () => {
  const args = { operation: "edit", aspect_ratio: "match_input", input_count: 15 };
  const auto = await check({ operation: "edit", input_count: 15 });
  expect(auto.results[0]).toMatchObject({ status: "incompatible", issue: { message: expect.stringContaining("15 were given") } });
  const large = await check({ ...args, resolution: "4K" });
  expect(large.input_count).toBe(15);
  expect(large.results[0]).toMatchObject({
    status: "incompatible", issue: { message: expect.stringContaining("at most 14"), next_step: expect.stringContaining("14") },
  });
  expect(large.text).not.toContain("OpenAI");
  const combined = await check({ ...args, quality: "high", resolution: "2K", compare_models: true });
  for (const row of combined.results.slice(0, 3)) {
    expect(row).toMatchObject({ status: "incompatible", issue: { message: expect.stringMatching(/(quality|resolution).*at most 14/) } });
  }
  const supported = await check({ ...args, model: flare, first_input_size: "900x900", quality: "max" });
  expect(supported.results[0]).toMatchObject({ status: "compatible", output_only_usd_each: 0.21072 });
});

it("corrects a transparent JPEG without asking for a path", async () => {
  const args = { operation: "generate", model: flare, transparent_background: true };
  const gemini = await check({ operation: "generate", transparent_background: true });
  expect(gemini.text).toContain("recheck all constraints with OpenAI and PNG or WebP");
  const invalid = await check(args);
  expect(invalid.text).toContain("output_format");
  expect(invalid.text).not.toContain("output_path");
  const fixed = await check({ ...args, output_format: "png" });
  expect(fixed.results[0]).toMatchObject({ status: "compatible", settings: { transparent_background: true, output_format: "png" } });
});

it("compares default settings and batch prices in model order without combining alternatives", async () => {
  const plan = await check({ operation: "generate", compare_models: true, num_images: 2 });
  expect(plan.scope).toContain("alternatives");
  expect(plan.results.map(row => row.model)).toEqual([
    "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image", flare, "gpt-image-2.6-sunburst",
  ]);
  expect(plan.results.map(row => row.status === "compatible" && row.output_only_usd_batch))
    .toEqual([0.134, 0.0672, 0.268, 0.08694, 0.08694]);
  expect(plan.text.match(/for the batch/g)).toHaveLength(5);
  for (const row of plan.results) {
    const single = await check({ operation: "generate", model: row.model, num_images: 2 });
    expect(single.results).toEqual([row]);
  }
});

it.each([
  [{ quality: "medium" }, 0, 2],
  [{ complexity: "high" }, 0, 2],
  [{ transparent_background: true, output_format: "png" }, 0, 2],
  [{ input_count: 15 }, 0, 2],
  [{ temperature: 0, transparent_background: false }, 3, 0],
  [{ aspect_ratio: "1:8" }, 1, 0],
] as const)("retains explicit constraints %o in every comparison row", async (options, gemini, openai) => {
  const args = { operation: "edit", ...options };
  const { results, scope, text } = await check({ ...args, compare_models: true });
  expect(scope).toContain("Rows are alternatives");
  expect(scope).not.toContain("No model meets all constraints");
  expect(results.map(row => row.model)).toEqual(IMAGE_MODELS);
  for (const model of IMAGE_MODELS) expect(text).toContain(model);
  const compatible = results.filter(row => row.status === "compatible");
  expect(compatible.filter(row => row.model.startsWith("gemini"))).toHaveLength(gemini);
  expect(compatible.filter(row => row.model.startsWith("gpt"))).toHaveLength(openai);
  for (const row of results) {
    const single = await check({ ...args, model: row.model });
    expect(single.results).toEqual([row]);
  }
});

it("resolves matching separately by model and gives known conflicts priority", async () => {
  const args = { operation: "edit", compare_models: true, resolution: "2K", aspect_ratio: "match_input" };
  const pending = await check(args);
  expect(pending.results.map(row => row.status)).toEqual([
    "needs_dimensions", "incompatible", "needs_dimensions", "needs_dimensions", "needs_dimensions",
  ]);
  const resolved = await check({ ...args, first_input_size: "256x2048" });
  expect(resolved.results[0]).toMatchObject({ settings: { aspect_ratio: "1:8" }, expected_size: "704x5856" });
  expect(resolved.results[3]).toMatchObject({ settings: { aspect_ratio: "9:16" }, predicted_aspect_change_pct: 349.12 });
});

it("reports an impossible comparison as a completed check and refuses an ambiguous model choice", async () => {
  const args = { operation: "generate", compare_models: true, resolution: "4K", transparent_background: true, output_format: "png" };
  const plan = await check(args);
  expect(plan.results.map(row => row.status)).toEqual(Array(5).fill("incompatible"));
  expect(plan.text).toContain("No model");
  expect(plan.text).not.toContain("$");
  const invalid = await client.callTool(name, { ...args, model: "gemini-3.1-flash-image" });
  expect(invalid.isError).toBe(true);
  expect(firstText(invalid)).toContain("Omit model");
});

it.each([
  { resolution: "4K", quality: "low" },
  { output_format: "png", temperature: 0 },
  { aspect_ratio: "4:1", complexity: "high" },
])("avoids circular model recommendations for %o", async options => {
  const plan = await check({ operation: "generate", compare_models: true, ...options });
  expect(plan.scope).toContain("No model meets all constraints");
  for (const row of plan.results) {
    if (row.status !== "incompatible") throw new Error("Expected an incompatible row");
    expect(row.issue.next_step).toMatch(/choose|omit|use/i);
    expect(row.issue.next_step).not.toMatch(/gpt-image-|gemini-3/);
  }
});

it("names all simultaneous constraints on a model while keeping alternatives separate", async () => {
  const plan = await check({
    operation: "edit", resolution: "4K", quality: "high", complexity: "medium", input_count: 15,
    aspect_ratio: "1:8", output_format: "png", model: "gemini-3.1-flash-lite-image",
  });
  const [row] = plan.results;
  if (row.status !== "incompatible") throw new Error("expected incompatibility");
  for (const reason of ["resolution '4K'", "aspect ratio '1:8'", "output_format 'png'", "quality", "complexity", "at most 14"]) {
    expect(row.issue.message).toContain(reason);
  }
  expect(row.issue.next_step).toMatch(/resolution.*input_count/);
  expect(plan.text).toContain(row.issue.message);
  expect(plan.text).toContain(row.issue.next_step);
});
