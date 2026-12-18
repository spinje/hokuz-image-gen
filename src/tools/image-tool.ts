/**
 * The pipeline both image tools run once their arguments are mapped and
 * validated: the num_images loop, saving, usage, the issue, the response
 * text and the uniform failure result.
 *
 * A tool file keeps only what is genuinely its own — the TOOL_DESCRIPTION, its
 * input schema, and the param -> GenerationConfig mapping.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  GEMINI_PRICE_PER_IMAGE_USD,
  type AspectRatio,
  type ImageModel,
  type Resolution,
} from "../constants.js";
import { inspectImage, PreviewUnavailable } from "../services/image-preview.js";
import { throwIfImageCancelled } from "../services/image-operation.js";
import type { ImageToolOutput } from "../schemas/output.js";
import { ratioChangePct, requestSettings } from "../services/image-settings.js";
import { expectedSize } from "../providers/index.js";
import { saveBase64Image } from "../services/file-utils.js";
import {
  ErrorType,
  ToolError,
  type GeneratedImage,
  type GenerationConfig,
  type ImageResponse,
  type ToolIssue,
  type UsageReport,
} from "../types.js";

/**
 * A Gemini per-image price as the guide quotes it ("$0.034", "$0.24"). The
 * table is `Partial`, so a missing row is not a type error: the throw fires
 * while this module loads and the server refuses to start. `constants.test.ts`
 * pins a price for every resolution a Gemini model supports, so CI sees it first.
 */
function usd(model: ImageModel, resolution: Resolution): string {
  const price = GEMINI_PRICE_PER_IMAGE_USD[model]?.[resolution];
  if (price === undefined) {
    throw new Error(`No Gemini price for ${model} at ${resolution}`);
  }
  return `$${price.toFixed(3).replace(/0$/, "")}`;
}

/**
 * The model guidance both TOOL_DESCRIPTIONs embed verbatim: which model to pick.
 * The Gemini figures come from the price table. The quality field carries
 * the OpenAI estimates. Both descriptions have a character budget (CLAUDE.md
 * gotcha 8): a rule about one field belongs in its describe string, not here.
 */
export const MODEL_GUIDE = `Models (Gemini estimates per 1K image)
- gemini-3.1-flash-lite-image (Nano Banana 2 Lite): ~5s, ${usd("gemini-3.1-flash-lite-image", "1K")}; 1K only. Cheapest Gemini; drafts and batches.
- gemini-3.1-flash-image (Nano Banana 2, DEFAULT): ~11s, ${usd("gemini-3.1-flash-image", "1K")} (0.5K ${usd("gemini-3.1-flash-image", "0.5K")}, 2K ${usd("gemini-3.1-flash-image", "2K")}, 4K ${usd("gemini-3.1-flash-image", "4K")}); the only model with 1:4, 4:1, 1:8, 8:1. Best everyday choice.
- gemini-3-pro-image (Nano Banana Pro): ~17s, ${usd("gemini-3-pro-image", "1K")} (1K/2K; 4K ${usd("gemini-3-pro-image", "4K")}). Photorealism, hero shots, factual content.
- gpt-image-2.6-flare for fast generation and edits.
- gpt-image-2.6-sunburst for detailed layouts and precise edits.
- OpenAI quality levels are low, medium (default), high, xhigh and max. See quality for cost estimates. Use complexity to control planning.
Gemini outputs jpeg only. OpenAI outputs jpeg, png or webp, including transparent PNG/WebP at 1K or 2K. No transparency with 4K, 0.5K, 1:4, 4:1, 1:8 or 8:1.
With transparent_background=true read images[].transparency. Use include_preview=true for a visual check.`;

/** Annotations shared by both tools (same file-writing, never-overwriting behaviour). */
export const IMAGE_TOOL_ANNOTATIONS = {
  readOnlyHint: false, // Always writes the result to output_path
  destructiveHint: false, // Never deletes or overwrites an existing file
  idempotentHint: false, // The same arguments produce a different image
  openWorldHint: true, // Interacts with an external provider API
} as const;

export interface ImageToolRun {
  /** The validated config every request is sent with; echoed as `settings`. */
  config: GenerationConfig;
  /** Edit match_input only: the first input's displayed size the ratio was chosen from. */
  matchedInput?: { width: number; height: number };
  outputPath: string;
  requestedCount: number;
  includePreview?: boolean;
  signal?: AbortSignal;
  /** One paid provider request, without automatic retries. */
  produce: () => Promise<ImageResponse>;
}

/**
 * Add up the per-request usage reports of one tool call (num_images makes one
 * request per image). Undefined when no request reported usage.
 *
 * A token count is summed over the reports that carry it and omitted entirely
 * when none does: a 0 would claim the provider charged nothing for it, which is
 * a different statement from "the provider did not say". Every request in one
 * call goes to one model, so they share one cost basis: the first report's.
 */
function sumUsage(usages: UsageReport[]): UsageReport | undefined {
  const [first] = usages;
  if (!first) return undefined;

  const sum = (count: (usage: UsageReport) => number | undefined) => {
    const reported = usages.flatMap((usage) => count(usage) ?? []);
    return reported.length ? reported.reduce((total, n) => total + n, 0) : undefined;
  };
  const inputTokens = sum((usage) => usage.inputTokens);
  const outputTokens = sum((usage) => usage.outputTokens);

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    estimatedCostUsd: usages.reduce((total, usage) => total + usage.estimatedCostUsd, 0),
    costBasis: first.costBasis,
  };
}

/**
 * The settings the provider requests were built with, as the result reports
 * them, plus the size they are expected to deliver (exact on OpenAI, a
 * measured prediction on Gemini). Derived from
 * the same `effectiveConfig` the provider builds its request from, so the echo
 * cannot drift from what was sent.
 */
function settingsOutput(
  config: GenerationConfig,
  matchedInput: ImageToolRun["matchedInput"]
): NonNullable<ImageToolOutput["settings"]> {
  const settings = requestSettings(config);
  const size = expectedSize(config);
  return {
    ...settings,
    ...(matchedInput && settings.aspect_ratio !== "auto" && {
      matched_input_size: `${matchedInput.width}x${matchedInput.height}`,
      match_error_pct: aspectErrorPct(settings.aspect_ratio, matchedInput.width, matchedInput.height),
    }),
    ...(size !== undefined && { expected_size: size }),
  };
}

/** Beyond this |aspect_error_pct| an image's text line states it. */
const ASPECT_NOTE_THRESHOLD_PCT = 0.5;

/**
 * How far a delivered width/height ratio is from the requested one, in signed
 * percent to 2 decimals: negative is narrower than requested, positive wider.
 */
function aspectErrorPct(aspectRatio: AspectRatio, width: number, height: number): number {
  const [w, h] = aspectRatio.split(":").map(Number);
  return ratioChangePct(width / height, w / h);
}

/** "+0.63%", "-3.83%": an aspect error as both text lines print it. */
function signedPct(pct: number): string {
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

/** Save each response before requesting more; a later failure never hides files. */
export async function runImageTool({
  config, matchedInput, outputPath, requestedCount, includePreview = false, signal, produce,
}: ImageToolRun): Promise<CallToolResult> {
  const { outputFormat } = config;
  const outputImages: ImageToolOutput["images"] = [];
  const inspectionInputs: GeneratedImage[] = [];
  const descriptions: string[] = [];
  const usages: UsageReport[] = [];
  let completedRequests = 0;
  let issue: ToolIssue | undefined;

  while (outputImages.length < requestedCount) {
    let response: ImageResponse;
    try {
      throwIfImageCancelled(signal);
      response = await produce();
    } catch (error) {
      issue = issueFromError(error);
      break;
    }
    completedRequests++;
    if (response.description) descriptions.push(response.description);
    if (response.usage) usages.push(response.usage);
    if (!response.images.length) {
      issue = response.issue ?? {
        code: ErrorType.API_ERROR,
        message: "The provider returned no usable image.",
        next_step: "Read any model response for context. If another paid attempt is appropriate, submit a new request; the original request may still incur a charge.",
      };
      break;
    }
    const images = response.images.slice(0, requestedCount - outputImages.length);
    let savedFromResponse = 0;
    try {
      // Even after cancellation, save images already returned by the provider.
      for (const image of images) {
        const filePath = await saveBase64Image(image.data, outputPath, outputFormat, outputImages.length);
        outputImages.push({
          path: filePath, format: outputFormat, width: image.width, height: image.height,
          ...(config.aspectRatio && image.width && image.height && {
            aspect_error_pct: aspectErrorPct(config.aspectRatio, image.width, image.height),
          }),
          ...(matchedInput && image.width && image.height && {
            input_aspect_change_pct: ratioChangePct(image.width / image.height, matchedInput.width / matchedInput.height),
          }),
        });
        if (includePreview || config.transparentBackground) inspectionInputs.push(image);
        savedFromResponse++;
      }
    } catch (error) {
      const failure = issueFromError(error);
      issue = {
        ...failure,
        message: `${failure.message} Generation returned ${images.length} requested image(s) in this request, but only ${savedFromResponse} were saved.`,
        next_step: `${failure.next_step} The unsaved image(s) cannot be retrieved through this tool; generating replacements requires another paid request.`,
      };
      break;
    }
  }

  // Save every original before inspecting any of them.
  const previewContent: CallToolResult["content"] = [];
  for (const [i, image] of inspectionInputs.entries()) {
    const saved = outputImages[i];
    try {
      throwIfImageCancelled(signal);
      const { alpha, createPreview } = await inspectImage(image.data, image.mimeType, signal);
      if (config.transparentBackground) {
        const status = alpha.min === 255 ? "opaque" : alpha.max === 0 ? "invisible" : "nonopaque_visible";
        saved.transparency = { status, ...alpha };
      }
      if (!includePreview) continue;
      const { data, ...preview } = await createPreview();
      throwIfImageCancelled(signal);
      // One summary precedes previewContent; each label precedes its image.
      saved.preview = { ...preview, content_index: previewContent.length + 2 };
      const background = preview.background === "white_and_navy"
        ? "White background left; navy right."
        : "Original opaque appearance.";
      previewContent.push({
        type: "text",
        text: `Derived JPEG preview for ${saved.path} (${preview.width}x${preview.height}). ${background} ` +
          `Original alpha: channel ${alpha.has_channel ? "present" : "absent"}, min ${alpha.min}, max ${alpha.max} ` +
          "(0 transparent; 255 opaque). Saved original unchanged; inspect the original for fine detail. " +
          "This preview does not establish clean edges or preservation.",
      }, { type: "image", mimeType: "image/jpeg", data });
    } catch (error) {
      const reason = signal?.aborted ? "request cancelled"
        : error instanceof PreviewUnavailable ? error.message : "image decoding or processing failed";
      if (config.transparentBackground && !saved.transparency) saved.transparency = { status: "unavailable", reason };
      if (includePreview) {
        saved.preview_warning = `Preview unavailable: ${reason}. Original saved successfully; inspect ${saved.path} without repeating the image request.`;
      }
    }
  }

  if (issue && outputImages.length) {
    const missing = requestedCount - outputImages.length;
    issue = {
      ...issue,
      next_step: "Stop and report the partial result. Keep the saved files. " +
        `${issue.next_step} Only after the user approves another paid attempt, set num_images to ${missing} for the missing images.`,
    };
  }
  const usage = sumUsage(usages);
  return formatImageResult({
    status: issue ? (outputImages.length ? "partial" : "failed") : "complete",
    images: outputImages,
    settings: settingsOutput(config, matchedInput),
    ...(issue && { issue }),
    ...(descriptions.length && { description: [...new Set(descriptions)].join("\n---\n") }),
    ...(usage && { usage: {
      ...(usage.inputTokens !== undefined && { input_tokens: usage.inputTokens }),
      ...(usage.outputTokens !== undefined && { output_tokens: usage.outputTokens }),
      estimated_cost_usd: usage.estimatedCostUsd,
      cost_basis: usage.costBasis,
      requests_completed: completedRequests,
      requests_reported: usages.length,
    } }),
  }, previewContent, requestedCount);
}

/** One formatter keeps recovery facts identical for text-only and structured clients. */
function formatImageResult(
  output: ImageToolOutput,
  previewContent: CallToolResult["content"] = [],
  requestedCount?: number,
): CallToolResult {
  const { images, issue, usage } = output;
  const count = requestedCount === undefined ? "" : ` of ${requestedCount} requested`;
  const lines = [`${output.status}: ${images.length}${count} image(s) saved.`];
  for (const image of images) {
    lines.push(imageLine(image, output.settings));
    if (image.transparency) lines.push(transparencyLine(image.transparency));
  }
  if (output.settings) lines.push(settingsLine(output.settings, images.some((image) => image.width && image.height)));
  if (issue) lines.push(`\n${issue.message}`, `Next step: ${issue.next_step}`);
  if (usage) {
    const counts = [
      usage.input_tokens !== undefined ? `${usage.input_tokens} input` : undefined,
      usage.output_tokens !== undefined ? `${usage.output_tokens} output` : undefined,
    ].filter((count) => count !== undefined);
    const tokens = counts.length ? `${counts.join(" + ")} tokens, ` : "";
    const basis = usage.cost_basis === "tokens" ? "from those token counts" : "the provider's per-image price, not derived from those tokens";
    lines.push(`\nUsage (reported for ${usage.requests_reported} of ${usage.requests_completed} completed requests): ${tokens}estimated cost $${usage.estimated_cost_usd.toFixed(4)} (${basis}). Only reported usage is included; unreported charges may apply.`);
  }
  if (output.description) lines.push(`\nModel response: ${output.description}`);
  for (const image of images) if (image.preview_warning) lines.push(`\n${image.preview_warning}`);
  return {
    content: [{ type: "text", text: lines.join("\n") }, ...previewContent],
    structuredContent: output,
    ...(output.status === "failed" && { isError: true }),
  };
}

function transparencyLine(value: NonNullable<ImageToolOutput["images"][number]["transparency"]>): string {
  if (value.status === "unavailable") {
    return `Alpha unavailable (${value.reason}). Inspect the saved file without repeating the paid request.`;
  }
  const range = `Original alpha ${value.min}–${value.max} (channel ${value.has_channel ? "present" : "absent"}). `;
  if (value.status === "opaque") return range + "Transparency request unmet. The image is fully opaque.";
  if (value.status === "invisible") return range + "No visible pixels. The image is fully transparent.";
  return range + (value.min === 0 ? "Fully transparent and visible pixels detected." : "No fully transparent pixels. Some pixels are translucent.") +
    " Alpha alone cannot identify the subject. Inspect the original for background and edge quality.";
}

/** The text twin of structured `settings`: same fields, same omissions. */
function settingsLine(settings: NonNullable<ImageToolOutput["settings"]>, sizesListed: boolean): string {
  const matchError = settings.match_error_pct;
  const note = [
    matchError === undefined ? undefined
      : `nearest supported to input ${settings.matched_input_size}, input ${signedPct(matchError)} vs ${settings.aspect_ratio}`,
    "target",
    sizesListed ? "delivered pixel size per image above" : undefined,
  ].filter((part) => part !== undefined).join("; ");
  return "Settings: " + [
    settings.model,
    `aspect_ratio ${settings.aspect_ratio}${settings.aspect_ratio === "auto" ? "" : ` (${note})`}`,
    settings.resolution,
    settings.expected_size !== undefined ? `expected_size ${settings.expected_size}` : undefined,
    settings.output_format,
    settings.quality !== undefined ? `quality ${settings.quality}` : undefined,
    settings.complexity !== undefined ? `complexity ${settings.complexity}` : undefined,
    settings.temperature !== undefined ? `temperature ${settings.temperature}` : undefined,
    settings.transparent_background !== undefined ? `transparent_background ${settings.transparent_background}` : undefined,
  ].filter((part) => part !== undefined).join(", ");
}

/**
 * One saved image as the text reports it: its delivered size, then its
 * aspect_error_pct when beyond the note threshold, then settings.expected_size
 * when the delivered size differs from it. An unknown size says so, so the
 * expected size is never read as the delivered one.
 */
function imageLine(image: ImageToolOutput["images"][number], settings: ImageToolOutput["settings"]): string {
  if (!image.width || !image.height) return `${image.path} (size unknown; inspect the file)`;
  const size = `${image.width}x${image.height}`;
  const pct = image.aspect_error_pct;
  const change = image.input_aspect_change_pct;
  const input = settings?.matched_input_size;
  return `${image.path} (` + [
    size,
    change === undefined ? undefined : change === 0
      ? `0% aspect change vs input ${input} (rounded)`
      : `aspect ratio ${Math.abs(change)}% ${change < 0 ? "narrower" : "wider"} than input ${input}`,
    pct !== undefined && Math.abs(pct) > ASPECT_NOTE_THRESHOLD_PCT
      ? `${signedPct(pct)} vs ${settings?.aspect_ratio}` : undefined,
    settings?.expected_size !== undefined && settings.expected_size !== size
      ? `expected ${settings.expected_size}` : undefined,
  ].filter((part) => part !== undefined).join("; ") + ")";
}

function issueFromError(error: unknown): ToolIssue {
  return error instanceof ToolError ? error.issue : {
    code: ErrorType.UNKNOWN_ERROR,
    message: "An unexpected error prevented completion; the interrupted operation's outcome could not be confirmed.",
    next_step: "Do not automatically repeat the call; report the problem before trying again.",
  };
}

/** The handler knows whether generation was ruled out by preflight. */
export function imageToolError(error: unknown, beforeGeneration: boolean): CallToolResult {
  const issue = issueFromError(error);
  return formatImageResult({
    status: "failed", images: [],
    issue: beforeGeneration ? {
      ...issue,
      message: `${error instanceof ToolError ? issue.message : "An unexpected error prevented the call from starting."} Generation did not start.`,
    } : issue,
  });
}
