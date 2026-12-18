#!/usr/bin/env node
/**
 * Paid live check of the built server over stdio: `npm run build && npm run smoke`.
 * Four OpenAI requests (both models, including a transparent preview with sharp)
 * and three Gemini requests when both keys are set, plus free rejections.
 * About $0.20 combined. Automatic edit size can change the cost.
 * Keys are passed to the child process and never printed. This is a CLI, not
 * the server, so stdout is its report channel.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "dist", "index.js");
const HAS_GEMINI = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const HAS_OPENAI = Boolean(process.env.OPENAI_API_KEY);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let failures = 0;
let costUsd = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function step(name, run) {
  const started = Date.now();
  try {
    const note = await run();
    console.log(`ok   ${name} (${Date.now() - started}ms) ${note ?? ""}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name} (${Date.now() - started}ms) ${error.message}`);
  }
}

/** Call a tool and require a successful result; accumulate any reported cost. */
async function callOk(client, tool, args) {
  const result = await client.callTool({ name: tool, arguments: args });
  assert(!result.isError, `tool returned an error: ${result.content?.[0]?.text}`);
  const output = result.structuredContent;
  assert(output?.status === "complete", "structuredContent.status is not complete");
  if (output.usage) costUsd += output.usage.estimated_cost_usd;
  assert(output.settings?.model === args.model, `settings.model is ${output.settings?.model}, expected ${args.model}`);
  if (args.model.startsWith("gpt-image-")) {
    const complexity = args.complexity ?? "high";
    assert(output.settings.complexity === complexity, `expected complexity ${complexity}, got ${output.settings.complexity}`);
    assert(output.settings.quality === args.quality, `expected quality ${args.quality}, got ${output.settings.quality}`);
    assert(output.usage?.estimated_cost_usd > 0 && output.usage.cost_basis === "tokens", "missing token-based estimate");
  }
  return output;
}

/**
 * A real, decodable RGB PNG: the top half sky blue, the bottom half green. Built
 * here so the match_input step needs no paid generate and no image library.
 */
function portraitPng(width, height) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit truecolour, no interlace
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3); // filter byte 0, then RGB
    const [r, g, b] = y < height / 2 ? [135, 190, 235] : [70, 140, 60];
    for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
    rows.push(row);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function assertJpeg(file) {
  const bytes = await fs.readFile(file);
  assert(bytes[0] === 0xff && bytes[1] === 0xd8, `${file} is not a JPEG`);
}

async function main() {
  await fs.access(SERVER).catch(() => {
    throw new Error(`Error: ${SERVER} is missing. Run 'npm run build' first.`);
  });
  if (!HAS_GEMINI && !HAS_OPENAI) {
    throw new Error(
      "Error: no provider key in the environment. Set GEMINI_API_KEY (or GOOGLE_API_KEY) and/or OPENAI_API_KEY and run again."
    );
  }
  if (!HAS_GEMINI) console.log("skip Gemini steps - no GEMINI_API_KEY/GOOGLE_API_KEY");
  if (!HAS_OPENAI) console.log("skip OpenAI steps - no OPENAI_API_KEY");

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hokuz-smoke-"));
  console.log(`Writing into ${dir}`);

  const client = new Client({ name: "hokuz-smoke", version: "0.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: process.env,
  });
  await client.connect(transport);

  await step("local comparison of three wide transparent outputs", async () => {
    const plan = await client.callTool({
      name: "hokuz_preflight_image",
      arguments: {
        operation: "generate", compare_models: true, num_images: 3, resolution: "2K",
        aspect_ratio: "16:9", output_format: "png", transparent_background: true,
      },
    });
    const rows = plan.structuredContent?.results;
    assert(rows?.length === 5, "expected five model alternatives");
    assert(rows.slice(0, 3).every(row => row.status === "incompatible"), "Gemini cannot provide transparency");
    assert(rows.slice(3).every(row => row.status === "compatible" && row.expected_size === "2736x1536" &&
      row.output_only_usd_batch === 0.14382), "incorrect OpenAI batch estimate");
  });

  let geminiImage;
  if (HAS_GEMINI) {
    await step("Gemini Lite generate 1K 4:3", async () => {
      const out = await callOk(client, "hokuz_generate_image", {
        prompt: "A single red apple on a white table, studio lighting",
        output_path: path.join(dir, "gemini.jpg"),
        model: "gemini-3.1-flash-lite-image",
        resolution: "1K",
        aspect_ratio: "4:3",
      });
      const [image] = out.images;
      const size = `${image.width}x${image.height}`;
      assert(size === "1200x896", `expected 1200x896, got ${size}`);
      // The measured Gemini grid (GEMINI_OUTPUT_SIZE_1K) against a live delivery.
      assert(out.settings.expected_size === size, `settings.expected_size is ${out.settings.expected_size}, delivered ${size}`);
      assert(
        out.usage?.estimated_cost_usd === 0.0336,
        `expected an estimated cost of $0.0336, got ${out.usage?.estimated_cost_usd}`
      );
      // The only live observation of which basis each provider reports.
      assert(
        out.usage?.cost_basis === "per_image",
        `expected cost_basis per_image, got ${out.usage?.cost_basis}`
      );
      geminiImage = image.path;
      await assertJpeg(geminiImage);
      return `${geminiImage} ${size} $${out.usage.estimated_cost_usd.toFixed(4)}`;
    });

    await step("Gemini Lite edit, aspect_ratio omitted", async () => {
      assert(geminiImage, "the generate step produced no image to edit");
      const out = await callOk(client, "hokuz_edit_image", {
        prompt: "Make the apple green",
        image_paths: [geminiImage],
        output_path: path.join(dir, "gemini-edit.jpg"),
        model: "gemini-3.1-flash-lite-image",
      });
      const [image] = out.images;
      assert(image.width > 0 && image.height > 0, "no pixel size reported");
      assert(out.usage?.estimated_cost_usd > 0, "no estimated cost reported");
      await assertJpeg(image.path);
      return `${image.path} ${image.width}x${image.height}`;
    });

    await step("Gemini Lite edit, match_input on a 720x1000 portrait", async () => {
      const portrait = path.join(dir, "portrait.png");
      await fs.writeFile(portrait, portraitPng(720, 1000));
      const out = await callOk(client, "hokuz_edit_image", {
        prompt: "Add a small white cloud in the sky",
        image_paths: [portrait],
        output_path: path.join(dir, "gemini-match.jpg"),
        model: "gemini-3.1-flash-lite-image",
        aspect_ratio: "match_input",
      });
      // 0.72 is nearest 3:4; the measured Gemini 1K size for 3:4 is 896x1200.
      assert(out.settings.aspect_ratio === "3:4", `settings.aspect_ratio is ${out.settings.aspect_ratio}, expected 3:4`);
      assert(out.settings.matched_input_size === "720x1000", `settings.matched_input_size is ${out.settings.matched_input_size}`);
      // 0.72 is 4% narrower than 3:4.
      assert(out.settings.match_error_pct === -4, `settings.match_error_pct is ${out.settings.match_error_pct}, expected -4`);
      const [image] = out.images;
      const size = `${image.width}x${image.height}`;
      assert(out.settings.expected_size === "896x1200", `settings.expected_size is ${out.settings.expected_size}`);
      assert(image.input_aspect_change_pct === 3.7, `expected 3.7% wider than input, got ${image.input_aspect_change_pct}%`);
      assert(size === out.settings.expected_size, `expected ${out.settings.expected_size}, delivered ${size}`);
      await assertJpeg(image.path);
      return `${image.path} ${size}`;
    });
  }

  if (HAS_OPENAI) {
    const { jpegPixelSize } = await import("../dist/services/image-size.js");
    let flareImage;
    await step("Flare generate low 16:9", async () => {
      const out = await callOk(client, "hokuz_generate_image", {
        prompt: "A quiet harbour at dawn",
        output_path: path.join(dir, "flare.jpg"),
        model: "gpt-image-2.6-flare",
        quality: "low",
        aspect_ratio: "16:9",
      });
      const [image] = out.images;
      const size = `${image.width}x${image.height}`;
      assert(size === "1360x768", `expected 1360x768, got ${size}`);
      assert(out.settings.expected_size === size, `settings.expected_size is ${out.settings.expected_size}, delivered ${size}`);
      await assertJpeg(image.path);
      flareImage = image.path;
      return `${size} $${out.usage.estimated_cost_usd.toFixed(4)}`;
    });

    await step("Flare edit low, aspect_ratio omitted", async () => {
      assert(flareImage, "the generate step produced no image to edit");
      const out = await callOk(client, "hokuz_edit_image", {
        prompt: "Add a lighthouse on the far pier",
        image_paths: [flareImage],
        output_path: path.join(dir, "flare-edit.jpg"),
        model: "gpt-image-2.6-flare",
        quality: "low",
        complexity: "low",
      });
      const [image] = out.images;
      const actual = jpegPixelSize(await fs.readFile(image.path));
      assert(actual && actual.width === image.width && actual.height === image.height, "auto size differs from JPEG");
      assert(out.settings.aspect_ratio === "auto" && out.settings.expected_size === undefined, "auto size was overridden");
      return `${image.path} ${image.width}x${image.height}`;
    });

    await step("Sunburst generate low, .png path, transparent", async () => {
      const out = await callOk(client, "hokuz_generate_image", {
        prompt: "A flat sticker of a smiling star",
        output_path: path.join(dir, "star.png"),
        model: "gpt-image-2.6-sunburst",
        quality: "low",
        complexity: "medium",
        transparent_background: true,
        include_preview: true,
      });
      const file = out.images[0].path;
      assert(file.endsWith(".png"), `expected a .png file, got ${file}`);
      const bytes = await fs.readFile(file);
      assert(bytes.subarray(0, 8).equals(PNG_SIGNATURE), `${file} is not a PNG`);
      const measured = out.images[0].transparency;
      const alpha = out.images[0].preview?.alpha;
      assert(measured?.status === "nonopaque_visible" && measured.min === alpha?.min && measured.max === alpha?.max,
        "automatic and preview alpha must agree");
      assert(alpha?.has_channel && alpha.min === 0 && alpha.max > 0, out.images[0].preview_warning ?? "expected transparent and visible pixels");
      return file;
    });

    await step("Sunburst edit with match_input and high complexity", async () => {
      assert(flareImage, "the generate step produced no image to edit");
      const out = await callOk(client, "hokuz_edit_image", {
        prompt: "Add a small sailboat near the pier",
        image_paths: [flareImage],
        output_path: path.join(dir, "sunburst-edit.jpg"),
        model: "gpt-image-2.6-sunburst",
        quality: "low",
        complexity: "high",
        aspect_ratio: "match_input",
      });
      const [image] = out.images;
      const actual = jpegPixelSize(await fs.readFile(image.path));
      assert(out.settings.matched_input_size === "1360x768" && out.settings.aspect_ratio === "16:9", "input ratio did not resolve to 16:9");
      assert(image.input_aspect_change_pct === 0, "delivered ratio differs from the original");
      assert(out.settings.expected_size === "1360x768" && image.width === 1360 && image.height === 768, "unexpected size");
      assert(actual && actual.width === image.width && actual.height === image.height, "matched size differs from JPEG");
      return image.path;
    });
  }

  const missing = Array.from({ length: 15 }, (_, i) => path.join(dir, `nope-${i}.png`));
  // A HEIC's size has no cheap header, so match_input rejects it after loading, before any request.
  const heic = path.join(dir, "photo.heic");
  await fs.writeFile(heic, "not really a heic");
  const rejections = [
    ["Lite + 2K", "resolution", { model: "gemini-3.1-flash-lite-image", resolution: "2K" }],
    ["Flare + 4K", "resolution", { model: "gpt-image-2.6-flare", resolution: "4K" }],
    ["Flare + 1:4", "aspect ratio", { model: "gpt-image-2.6-flare", aspect_ratio: "1:4" }],
    ["Gemini + quality", "quality", { quality: "low" }],
    ["Gemini + complexity", "complexity", { complexity: "low" }],
    ["Flare + temperature", "temperature", { model: "gpt-image-2.6-flare", temperature: 0.5 }],
    ["Flare + transparent + jpeg", "transparent_background", { model: "gpt-image-2.6-flare", transparent_background: true, output_format: "jpeg" }],
    ["Gemini edit with 15 images", "input images", { image_paths: missing }],
  ];

  for (const [name, option, args] of rejections) {
    await step(`reject ${name}`, async () => {
      const started = Date.now();
      const result = await client.callTool({
        name: args.image_paths ? "hokuz_edit_image" : "hokuz_generate_image",
        arguments: { prompt: "a placeholder prompt", output_path: dir, ...args },
      });
      const elapsed = Date.now() - started;
      const text = result.content?.[0]?.text ?? "";
      assert(result.isError === true, `expected an error result, got: ${text}`);
      const issue = result.structuredContent?.issue;
      assert(result.structuredContent?.status === "failed" && issue?.next_step, `missing failure/recovery information: ${text}`);
      assert(issue.code === "INVALID_MODEL_OPTION" && issue.message.includes(option), `wrong rejection for ${option}: ${text}`);
      assert(elapsed < 1000, `took ${elapsed}ms, so it was not rejected pre-flight`);
      return text.slice(0, 90);
    });
  }

  // Needs the Gemini key: without it the call fails on MISSING_API_KEY before the image loads.
  if (HAS_GEMINI) {
    await step("reject Gemini edit match_input on HEIC", async () => {
      const started = Date.now();
      const result = await client.callTool({
        name: "hokuz_edit_image",
        arguments: { prompt: "a placeholder prompt", output_path: dir, image_paths: [heic], aspect_ratio: "match_input" },
      });
      const elapsed = Date.now() - started;
      const text = result.content?.[0]?.text ?? "";
      const issue = result.structuredContent?.issue;
      assert(result.isError === true, `expected an error result, got: ${text}`);
      assert(issue?.code === "INVALID_IMAGE_PATH", `expected issue.code INVALID_IMAGE_PATH, got ${issue?.code}: ${text}`);
      assert(issue.message.includes("match_input"), `the message does not name match_input: ${issue.message}`);
      assert(elapsed < 1000, `took ${elapsed}ms, so it was not rejected pre-flight`);
      return text.slice(0, 90);
    });
  }

  await client.close();

  // The only check that ties our Gemini error mapping to the real SDK. The
  // classification duck-types `status` off an internal error class, so a bump
  // that renames or re-types it leaves every unit test green while every live
  // failure degrades to a generic retry. A rejected key is free.
  if (HAS_GEMINI) {
    await step("live: a rejected Gemini key maps to MISSING_API_KEY", async () => {
      const badKeyClient = new Client({ name: "hokuz-smoke-badkey", version: "0.0.0" });
      const badKeyTransport = new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        env: { ...process.env, GEMINI_API_KEY: "not-a-real-key", GOOGLE_API_KEY: "" },
      });
      await badKeyClient.connect(badKeyTransport);
      try {
        const result = await badKeyClient.callTool({
          name: "hokuz_generate_image",
          arguments: {
            prompt: "a placeholder prompt",
            output_path: dir,
            model: "gemini-3.1-flash-lite-image",
          },
        });
        const text = result.content?.[0]?.text ?? "";
        assert(result.isError === true, `expected an error result, got: ${text}`);
        assert(
          result.structuredContent?.issue?.code === "MISSING_API_KEY",
          `expected issue.code MISSING_API_KEY, got ${result.structuredContent?.issue?.code}: ${text}`
        );
        return text.slice(0, 90);
      } finally {
        await badKeyClient.close();
      }
    });
  }

  console.log(`Estimated cost: $${costUsd.toFixed(4)}`);
  console.log(failures === 0 ? `All steps passed. Files in ${dir}` : `${failures} step(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
