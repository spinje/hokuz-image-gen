import { z } from "zod";
import { LIMITS, OUTPUT_FORMATS, PROMPT_LIMITS } from "../constants.js";

const promptLimits =
  `OpenAI accepts up to ${PROMPT_LIMITS.openai.toLocaleString("en-US")} characters. ` +
  `The Gemini limit here is ${PROMPT_LIMITS.google.toLocaleString("en-US")}. Prompts are never truncated.`;

export function promptSchema(guidance: string) {
  const max = LIMITS.maxPromptLength;
  return z.string().min(1, "Provide a nonempty prompt.")
    // Bound the conversion before counting code points, even for oversized input.
    .refine(text => text.length <= max || (text.length <= 2 * max && Array.from(text).length <= max),
      `Shorten prompt before submitting it again. ${promptLimits}`)
    .meta({ maxLength: max })
    .describe(`${guidance} ${promptLimits}`);
}

export const OutputPathSchema = z.string().min(1, "Provide a file or directory in output_path.").describe(
  "Local file or directory. Use a trailing slash for a new directory. Existing directories and paths with a trailing slash " +
  "get a timestamped filename. Missing parents are created. ~ expands to the home directory. If HOKUZ_OUTPUT_ROOT is set, " +
  "relative paths start there and all outputs must stay inside it. Without output_format, use .jpg or .jpeg for any model, " +
  "or .png or .webp for OpenAI. File paths ending in .svg or .gif are rejected unless you explicitly select a supported " +
  "output_format. A name collision adds -2, -3, etc. to the new file. Use images[].path for each saved file."
);

// No schema default. An explicit format overrides the path, including .svg and .gif.
export const OutputFormatSchema = z.enum(OUTPUT_FORMATS, {
  error: "Set output_format to 'jpeg' for any model, or 'png' or 'webp' for OpenAI. For SVG or GIF output, use another tool.",
}).optional().describe(
  "An explicit output_format overrides the filename extension. Choose jpeg for any model, or png or webp for OpenAI. " +
  "Omit to infer from .jpg, .jpeg, .png or .webp. Other extensions default to jpeg except .svg and .gif, which are " +
  "rejected. These tools save still images only. If the task requires vector artwork or animation, use another tool."
);

export const TransparentBackgroundSchema = z.boolean().optional().describe(
  "Set true for transparency with OpenAI and PNG or WebP. Default is false (opaque). Gemini rejects true. " +
  "Read images[].transparency for original alpha or an unavailable reason. Use include_preview=true for visual checks. " +
  "Explicit resolutions are limited to 1K or 2K. No transparency with 1:4, 4:1, 1:8 or 8:1."
);

export const IncludePreviewSchema = z.boolean().default(false).describe(
  "Set true for a reduced JPEG. Transparent requests get an alpha check even when false. images[].preview.alpha.min below 255 confirms nonopaque pixels, " +
  "0 confirms fully transparent pixels and max above 0 confirms visible pixels. Inspect edges visually. Nonopaque originals " +
  "appear on white and navy. Adds local processing and payload, no provider request. If preview_warning appears, inspect " +
  "the saved file without regenerating. Default is false."
);
