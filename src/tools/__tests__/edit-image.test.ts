import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import sharp from "sharp";
import { DEFAULTS } from "../../constants.js";
import { pngHeader } from "../../__tests__/fixtures.js";
import * as files from "../../services/file-utils.js";

const { editMock } = vi.hoisted(() => ({ editMock: vi.fn() }));

vi.mock("../../providers/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../providers/index.js")>();
  return { ...actual, requireProviderKey: vi.fn(), editImage: editMock };
});

const { connectTestClient, firstText } = await import("../../__tests__/harness.js");

const TOOL = "hokuz_edit_image";
const OUT = Buffer.from("edited-bytes").toString("base64");

let tmp: string;
let harness: Awaited<ReturnType<typeof connectTestClient>>;
let first: string;
let second: string;

beforeEach(async () => {
  editMock.mockReset();
  editMock.mockResolvedValue({ images: [{ data: OUT, mimeType: "image/jpeg" }] });
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hokuz-edit-"));
  first = path.join(tmp, "first.png");
  second = path.join(tmp, "second.webp");
  await fs.writeFile(first, "first-image");
  await fs.writeFile(second, "second-image");
  harness = await connectTestClient();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await harness.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe(TOOL, () => {
  it("defaults aspect_ratio to 'auto', which reaches the service as undefined", async () => {
    const result = await harness.callTool(TOOL, {
      prompt: "make it blue",
      image_paths: [first],
      output_path: path.join(tmp, "out.jpg"),
    });

    expect(result.isError).toBeFalsy();
    // Provider-specific options and edit resolution have no schema default.
    const config = editMock.mock.calls[0][2];
    expect(config).toEqual({
      model: DEFAULTS.model,
      aspectRatio: undefined,
      resolution: undefined,
      temperature: undefined,
      outputFormat: DEFAULTS.outputFormat,
      quality: undefined,
      complexity: undefined,
      transparentBackground: undefined,
    });
    expect(await fs.readFile(path.join(tmp, "out.jpg"))).toEqual(Buffer.from("edited-bytes"));
  });

  it("rejects retired Sunburst and Gemini complexity before loading the first reference", async () => {
    const load = vi.spyOn(files, "loadInputImage");
    const args = { prompt: "p", image_paths: [first], output_path: tmp, complexity: "low" };
    const retired = await harness.callTool(TOOL, { ...args, model: "gpt-image-2.5-sunburst" });
    expect(retired.isError).toBe(true);
    expect(firstText(retired)).toMatch(/Invalid arguments.*gpt-image-2\.6-sunburst.*model/s);

    const gemini = await harness.callTool(TOOL, { ...args, aspect_ratio: "match_input" });
    expect(gemini).toMatchObject({
      isError: true,
      structuredContent: { status: "failed", issue: {
        code: "INVALID_MODEL_OPTION",
        message: expect.stringContaining("Model 'gemini-3.1-flash-image' (Nano Banana 2) does not accept 'complexity'."),
        next_step: "To keep these settings, choose an enabled model: gpt-image-2.6-flare, gpt-image-2.6-sunburst.",
      } },
    });
    expect(load).not.toHaveBeenCalled();
    expect(editMock).not.toHaveBeenCalled();

    const accepted = await harness.callTool(TOOL, { ...args, model: "gpt-image-2.6-sunburst" });
    expect(accepted.structuredContent).toMatchObject({ status: "complete", settings: { complexity: "low" } });
    expect(load).toHaveBeenCalledTimes(1);
    expect(editMock).toHaveBeenCalledTimes(1);
  });

  it("passes an explicit aspect ratio through unchanged", async () => {
    await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first],
      output_path: tmp,
      aspect_ratio: "9:16",
    });
    expect(editMock.mock.calls[0][2]).toMatchObject({ aspectRatio: "9:16" });
  });

  it("explains unsupported GIF output and oversized prompts before reading match_input", async () => {
    const load = vi.spyOn(files, "loadInputImage");
    await fs.writeFile(first, pngHeader(800, 800));
    const args = { prompt: "p", output_path: tmp, image_paths: [first], aspect_ratio: "match_input" };
    const gif = await harness.callTool(TOOL, { ...args, output_path: path.join(tmp, "loop.GiF") });
    expect(gif).toMatchObject({ isError: true, structuredContent: { status: "failed", issue: {
      code: "INVALID_MODEL_OPTION",
      message: "output_path ends in '.gif'. This tool cannot save GIF files. Generation did not start.",
      next_step: "For GIF output, use a GIF encoder. If a still image is acceptable, change output_path to end in .jpg.",
    } } });
    const openai = { ...args, model: "gpt-image-2.6-flare" };
    const long = await harness.callTool(TOOL, { ...openai, prompt: "x".repeat(32_123) });
    expect(long.isError).toBe(true);
    expect(firstText(long)).toContain("The limit for 'gpt-image-2.6-flare' is 32,000. Generation did not start.");
    expect(firstText(long)).toContain("Shorten prompt by at least 123 characters.");
    const multiline = await harness.callTool(TOOL, { ...openai, prompt: "x".repeat(31_998) + "\nx" });
    expect(firstText(multiline)).toContain("32,001 characters after counting each edit line break as two characters");
    expect(load).not.toHaveBeenCalled();
    expect(editMock).not.toHaveBeenCalled();

    const accepted = await harness.callTool(TOOL, { ...openai, prompt: "x".repeat(32_000) });
    expect(accepted.structuredContent).toMatchObject({ status: "complete", settings: { aspect_ratio: "1:1" } });
    expect(load).toHaveBeenCalledTimes(1);
    expect(editMock).toHaveBeenCalledTimes(1);
  });

  it("loads input images in the given order with MIME types from their extensions", async () => {
    await harness.callTool(TOOL, {
      prompt: "compose",
      image_paths: [second, first],
      output_path: tmp,
    });

    const [prompt, images] = editMock.mock.calls[0];
    expect(prompt).toBe("compose");
    expect(images).toEqual([
      { data: Buffer.from("second-image").toString("base64"), mimeType: "image/webp" },
      { data: Buffer.from("first-image").toString("base64"), mimeType: "image/png" },
    ]);
  });

  it("validates model options before loading any image", async () => {
    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [path.join(tmp, "does-not-exist.png")],
      output_path: tmp,
      model: "gemini-3-pro-image",
      aspect_ratio: "1:8",
    });

    expect(result.isError).toBe(true);
    expect(firstText(result)).toMatch(/does not support aspect ratio '1:8'/);
    expect(firstText(result)).not.toMatch(/not found/);
    expect(editMock).not.toHaveBeenCalled();
  });

  it("reports a missing input image as INVALID_IMAGE_PATH without calling the service", async () => {
    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [path.join(tmp, "missing.png")],
      output_path: tmp,
    });

    expect(result.isError).toBe(true);
    expect(firstText(result)).toMatch(/Image file not found/);
    expect(editMock).not.toHaveBeenCalled();
  });

  it("rejects more input images than the model accepts before reading any of them", async () => {
    // Within the schema bound (16) but over the Gemini limit; the paths do not
    // exist, so a "not found" here would mean a file was read first.
    const missing = Array.from({ length: 15 }, (_, i) => path.join(tmp, `missing-${i}.png`));

    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: missing,
      output_path: tmp,
    });

    expect(result.isError).toBe(true);
    expect(firstText(result)).toContain(
      "Model 'gemini-3.1-flash-image' (Nano Banana 2) accepts at most 14 input images; 15 were given."
    );
    expect(editMock).not.toHaveBeenCalled();
  });

  it("applies the selected model's own byte limit to an input image", async () => {
    // 7 MB + 1 byte: over the Gemini limit, far inside the OpenAI one. This is
    // the only test that observes maxInputImageBytes reaching the loader.
    const big = path.join(tmp, "big.png");
    await fs.writeFile(big, Buffer.alloc(7 * 1024 * 1024 + 1));

    const rejected = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [big],
      output_path: tmp,
    });

    expect(rejected.isError).toBe(true);
    expect(firstText(rejected)).toContain(
      `Image at '${big}' is 7.00MB, above the 7MB limit for 'gemini-3.1-flash-image' (Nano Banana 2).`
    );
    expect(editMock).not.toHaveBeenCalled();

    const accepted = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [big],
      output_path: tmp,
      model: "gpt-image-2.6-flare",
    });

    expect(accepted.isError).toBeFalsy();
    expect(editMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an input type the model does not accept before any API call", async () => {
    const gif = path.join(tmp, "loop.gif");
    await fs.writeFile(gif, "gif-image");

    const rejected = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [gif],
      output_path: tmp,
      model: "gpt-image-2.6-flare",
    });

    expect(rejected.isError).toBe(true);
    expect(firstText(rejected)).toContain(
      `Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) does not accept image/gif input ('${gif}'). Supported input formats: jpeg, png, webp.`
    );
    expect(editMock).not.toHaveBeenCalled();

    // The same model takes the PNG next to it.
    const accepted = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first],
      output_path: tmp,
      model: "gpt-image-2.6-flare",
    });
    expect(accepted.isError).toBeFalsy();
    expect(editMock).toHaveBeenCalledTimes(1);
  });

  it("takes the output format from the output_path's extension, which then faces validation", async () => {
    // The generate tool proves the precedence; this guards edit's own copy of
    // the line, which nothing else here would notice going missing.
    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first],
      output_path: path.join(tmp, "out.png"),
    });

    expect(result.isError).toBe(true);
    expect(firstText(result)).toMatch(/does not support output_format 'png'/);
    expect(editMock).not.toHaveBeenCalled();
  });

  it("hands its own count, summary line and activity word to the shared pipeline", async () => {
    // The pipeline is tested through generate; these three inputs are the only
    // things edit contributes to the reply, and nothing else here observes them.
    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first, second],
      output_path: tmp,
      num_images: 2,
    });

    expect(editMock).toHaveBeenCalledTimes(2);
    expect(firstText(result)).toContain(
      "complete: 2 of 2 requested image(s) saved."
    );

    editMock.mockRejectedValue(new Error("boom"));
    const failed = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first],
      output_path: tmp,
    });

    expect(failed.isError).toBe(true);
    expect(firstText(failed)).toContain("An unexpected error prevented completion");
    expect(firstText(failed)).not.toContain("boom");
  });

  describe("aspect_ratio match_input", () => {
    it("names the real transparency conflict before loading, without exposing the stand-in ratio", async () => {
      const load = vi.spyOn(files, "loadInputImage");
      const args = {
        prompt: "p", image_paths: [first], output_path: path.join(tmp, "art.png"),
        transparent_background: true, model: "gpt-image-2.6-flare", resolution: "2K",
      };
      const rejected = await harness.callTool(TOOL, { ...args, aspect_ratio: "match_input", resolution: "4K" });
      expect(rejected.structuredContent).toMatchObject({ issue: {
        code: "INVALID_MODEL_OPTION",
        message: "No supported model combines transparent_background=true with resolution '4K'. Generation did not start.",
      } });
      const wrongModel = await harness.callTool(TOOL, { ...args, model: "gemini-3.1-flash-lite-image" });
      expect(firstText(wrongModel)).toContain("gpt-image-2.6-flare");
      expect(firstText(wrongModel)).toContain("set aspect_ratio to 'match_input'");
      expect(load).not.toHaveBeenCalled();
      expect(editMock).not.toHaveBeenCalled();
      await fs.writeFile(first, pngHeader(1200, 896));
      const accepted = await harness.callTool(TOOL, { ...args, aspect_ratio: "match_input" });
      expect(accepted.structuredContent).toMatchObject({ status: "complete", settings: { aspect_ratio: "4:3" } });
      expect(load).toHaveBeenCalledTimes(1);
      expect(editMock).toHaveBeenCalledTimes(1);
    });

    async function pngFile(name: string, width: number, height: number): Promise<string> {
      const file = path.join(tmp, name);
      await fs.writeFile(file, pngHeader(width, height));
      return file;
    }

    it("sends the model's ratio nearest the first image's shape, with resolution accepted on OpenAI", async () => {
      const portrait = await pngFile("portrait.png", 720, 1000);
      const landscape = await pngFile("landscape.png", 1200, 896);

      const gemini = await harness.callTool(TOOL, {
        prompt: "p", image_paths: [portrait, landscape], output_path: tmp, aspect_ratio: "match_input",
      });
      expect(gemini.isError).toBeFalsy();
      // The first image decides; the second only rides along.
      expect(editMock.mock.calls[0][2]).toMatchObject({ aspectRatio: "3:4", resolution: undefined });

      // 'auto' plus a resolution is rejected on OpenAI (the test below); match_input is an explicit ratio.
      const openai = await harness.callTool(TOOL, {
        prompt: "p", image_paths: [landscape], output_path: tmp, aspect_ratio: "match_input",
        model: "gpt-image-2.6-flare", resolution: "2K",
      });
      expect(openai.isError).toBeFalsy();
      expect(editMock.mock.calls[1][2]).toMatchObject({ aspectRatio: "4:3", resolution: "2K" });
    });

    it("still validates the other options before loading any image", async () => {
      const result = await harness.callTool(TOOL, {
        prompt: "p", image_paths: [path.join(tmp, "missing.png")], output_path: tmp,
        aspect_ratio: "match_input", model: "gemini-3.1-flash-lite-image", resolution: "2K",
      });
      expect(firstText(result)).toMatch(/does not support resolution '2K'/);
      expect(firstText(result)).not.toMatch(/not found/);
      expect(editMock).not.toHaveBeenCalled();
    });

    it("rejects a first image whose size cannot be read before loading the rest or calling the provider", async () => {
      const heic = path.join(tmp, "photo.heic");
      await fs.writeFile(heic, "heic-bytes");
      // "first-image" is not a PNG header, whatever its extension says.
      for (const [source, message] of [
        [heic, `aspect_ratio 'match_input' cannot read the pixel size of the HEIC/HEIF first image '${heic}'.`],
        [first, `aspect_ratio 'match_input' could not read the pixel size of the first image '${first}': its header is not a readable JPEG, PNG, WebP or GIF.`],
      ]) {
        const result = await harness.callTool(TOOL, {
          prompt: "p", image_paths: [source, path.join(tmp, "missing.png")], output_path: tmp, aspect_ratio: "match_input",
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          status: "failed",
          issue: {
            code: "INVALID_IMAGE_PATH",
            message: `${message} Generation did not start.`,
            next_step: "Pass an explicit aspect_ratio, or convert the first image to JPEG/PNG/WebP.",
          },
        });
        expect(result.structuredContent).not.toHaveProperty("settings");
      }
      expect(editMock).not.toHaveBeenCalled();

      // The same HEIC is a valid Gemini input with any other aspect_ratio.
      const accepted = await harness.callTool(TOOL, { prompt: "p", image_paths: [heic], output_path: tmp });
      expect(accepted.isError).toBeFalsy();
      expect(editMock).toHaveBeenCalledTimes(1);
    });
  });

  it("rejects an explicit resolution on an OpenAI model with the default 'auto' ratio", async () => {
    // With a schema default on resolution the handler could not tell this from
    // "the caller said nothing", and the 2K would be silently ignored.
    const result = await harness.callTool(TOOL, {
      prompt: "p",
      image_paths: [first],
      output_path: tmp,
      model: "gpt-image-2.6-flare",
      resolution: "2K",
    });

    expect(result.isError).toBe(true);
    expect(firstText(result)).toContain(
      "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) cannot apply resolution '2K' when aspect_ratio is 'auto' because the provider chooses the output size."
    );
    expect(editMock).not.toHaveBeenCalled();
  });
});


it("forwards include_preview only to the shared pipeline while keeping edit input order", async () => {
  const bytes = await sharp({ create: { width: 2, height: 1, channels: 3, background: "blue" } }).jpeg().toBuffer();
  editMock.mockResolvedValue({ images: [{ data: bytes.toString("base64"), mimeType: "image/jpeg" }] });
  const result = await harness.callTool(TOOL, { prompt: "p", image_paths: [second, first], output_path: path.join(tmp, "preview.jpg"), include_preview: true });
  expect(result.isError).toBeFalsy();
  expect(result.content[2]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
  expect(editMock).toHaveBeenCalledExactlyOnceWith("p", [
    { data: Buffer.from("second-image").toString("base64"), mimeType: "image/webp" },
    { data: Buffer.from("first-image").toString("base64"), mimeType: "image/png" },
  ], { model: DEFAULTS.model, aspectRatio: undefined, resolution: undefined, outputFormat: "jpeg", temperature: undefined, quality: undefined, transparentBackground: undefined }, expect.any(AbortSignal), expect.objectContaining({ defaultModel: DEFAULTS.model }));
  expect(await fs.readFile(path.join(tmp, "preview.jpg"))).toEqual(bytes);
});

it("checks reference count, auto sizing and multipart length before suggesting a model", async () => {
  const load = vi.spyOn(files, "loadInputImage");
  const args = { prompt: "p", output_path: tmp, image_paths: Array(15).fill(first) };
  for (const extra of [{ resolution: "4K", aspect_ratio: "match_input" }, { temperature: 0 },
    { prompt: "a".repeat(31_999) + "\n" }]) {
    const rejected = await harness.callTool(TOOL, { ...args, ...extra });
    expect(firstText(rejected)).toContain("Confirm which requirement can change");
    expect(firstText(rejected)).not.toMatch(/OpenAI|gpt-image/);
    if ("prompt" in extra) expect(firstText(rejected)).toContain("prompt limit");
  }
  const auto = await harness.callTool(TOOL, { ...args, resolution: "2K" });
  expect(firstText(auto)).toContain("match_input");
  const withRatio = await harness.callTool(TOOL, { ...args, resolution: "2K", aspect_ratio: "match_input" });
  expect(firstText(withRatio)).toContain("gpt-image-2.6-flare");
  expect(load).not.toHaveBeenCalled();
  expect(editMock).not.toHaveBeenCalled();
  const valid = await harness.callTool(TOOL, { ...args, model: "gpt-image-2.6-flare" });
  expect(valid.structuredContent).toMatchObject({ status: "complete" });
  expect(load).toHaveBeenCalledTimes(15);
  expect(editMock).toHaveBeenCalledTimes(1);
});
