import { z } from "zod";
import { DEFAULTS, LIMITS, PROMPT_LIMITS } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";
import { modelIdSchema, modelOptions } from "./model-options.js";

export function promptSchema(selection: ProviderSelection, guidance: string) {
  const max = selection.maxPromptLength;
  const promptLimits = [
    selection.openai && `OpenAI accepts up to ${PROMPT_LIMITS.openai.toLocaleString("en-US")} characters.`,
    selection.gemini && `Gemini accepts up to ${PROMPT_LIMITS.google.toLocaleString("en-US")} characters.`,
    "Prompts are never truncated.",
  ].filter(Boolean).join(" ");
  return z.string().min(1, "Provide a nonempty prompt.")
    // Bound the conversion before counting code points, even for oversized input.
    .refine(text => text.length <= max || (text.length <= 2 * max && Array.from(text).length <= max),
      `Shorten prompt before submitting it again. ${promptLimits}`)
    .meta({ maxLength: max })
    .describe(`${guidance} ${promptLimits}`);
}

export function resolutionDescription({ gemini, openai }: ProviderSelection) {
  return [
    `Default ${DEFAULTS.resolution} for explicit ratios.`,
    gemini && "Gemini Flash accepts 0.5K through 4K, Lite only 1K and Pro 1K, 2K or 4K.",
    openai && "OpenAI accepts 1K (~1 megapixel) or 2K (~4 megapixels). Each edge rounds to a multiple of 16.",
  ].filter(Boolean).join(" ");
}

export function paidFields(selection: ProviderSelection) {
  const { models, defaultModel, openai, gemini } = selection;
  const formats = openai ? "jpeg for any model, or png or webp for OpenAI" : "jpeg only";
  const extensions = openai ? ".jpg, .jpeg, .png or .webp" : ".jpg or .jpeg";
  return {
    output_path: z.string().min(1, "Provide a file or directory in output_path.").describe(
      "Local file or directory. Use a trailing slash for a new directory. Existing directories and paths with a trailing slash " +
      "get a timestamped filename. Missing parents are created. ~ expands to the home directory. If HOKUZ_OUTPUT_ROOT is set, " +
      `relative paths start there and all outputs must stay inside it. Without output_format, use ${extensions}. ` +
      "File paths ending in .svg or .gif are rejected unless you explicitly select a supported output_format. " +
      "A name collision adds -2, -3, etc. to the new file. Use images[].path for each saved file."
    ),
    model: modelIdSchema(selection).default(defaultModel).describe(
      `Choose ${models.join(", ")}. The default is ${defaultModel}. ` +
      (openai ? "Use Flare for speed or Sunburst for detailed layouts and precise edits. See quality for OpenAI cost estimates." :
        "Output is JPEG only.")
    ),
    // No schema default. An explicit format overrides the path, including .svg and .gif.
    output_format: z.enum(selection.outputFormats, {
      error: `Set output_format to ${formats}. For SVG or GIF output, use another tool.`,
    }).optional().describe(
      `An explicit output_format overrides the filename extension. Choose ${formats}. Omit to infer from ${extensions}. ` +
      (gemini ? "Gemini rejects inferred .png and .webp output. " : "") +
      "Unknown extensions default to jpeg except .svg and .gif, which are rejected. Use another tool for vector artwork or animation."
    ),
    ...modelOptions(selection),
    include_preview: z.boolean().default(false).describe(
      "Set true for a reduced JPEG. " + (openai ? "Transparent requests get an alpha check even when false. " : "") +
      "images[].preview.alpha.min below 255 confirms nonopaque pixels, 0 confirms fully transparent pixels and max above 0 " +
      "confirms visible pixels. Inspect edges visually. Nonopaque originals appear on white and navy. Adds local processing " +
      "and payload, no provider request. If preview_warning appears, inspect the saved file without regenerating. Default is false."
    ),
    num_images: z.number().int("Number of images must be a whole number")
      .min(1, "Must generate at least 1 image")
      .max(LIMITS.maxOutputImages, `Maximum ${LIMITS.maxOutputImages} images per request`)
      .default(DEFAULTS.numImages).describe(
        `Number of images to generate (1-${LIMITS.maxOutputImages}). Each image uses a separate paid request. ` +
        "Requests run one at a time. Each image is saved before the next request. A failure stops the batch " +
        `and the result lists the images already saved. Default is ${DEFAULTS.numImages}.`
      ),
  };
}
