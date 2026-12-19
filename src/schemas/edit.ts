import { z } from "zod";
import { LIMITS } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";
import { outputSizesDescription } from "./output-sizes.js";
import { paidFields, promptSchema, resolutionDescription } from "./shared-input.js";

export function editImageInputSchema(selection: ProviderSelection) {
  const { openai, gemini, maxInputImages } = selection;
  return z.strictObject({
    prompt: promptSchema(selection,
      "State what to change and what to preserve. Refer to inputs by order and quote any text that must appear exactly." +
      (openai ? " OpenAI edit uploads count each line break as two characters." : "")
    ),
    image_paths: z.array(z.string())
      .min(1, "At least one image path is required")
      .max(maxInputImages, `Maximum ${maxInputImages} input images allowed`)
      .describe([
        "Pass local file paths (~ expands) or public HTTP(S) image URLs directly. Private network destinations and redirects to them are rejected.",
        gemini && "Gemini accepts up to 14 images, 7 MB each (jpeg/png/webp/gif/heic/heif).",
        openai && "OpenAI accepts up to 16 images, 50 MB each (jpeg/png/webp).",
        `All references combined must fit ${LIMITS.maxTotalInputImageBytes / (1024 * 1024)} MiB. The first invalid reference stops the call before generation.`,
        "Refer to inputs in this order. For style transfer, give the content image first, then the style reference.",
        openai && "OpenAI charges for input images on each request. One 1024x1024 reference cost about $0.008 in our test.",
      ].filter(Boolean).join(" ")),
    ...paidFields(selection),
    aspect_ratio: z.enum(["auto", "match_input", ...selection.aspectRatios]).default("auto").describe([
      "Default auto lets the model choose the ratio.",
      openai && "For OpenAI edits with resolution, choose match_input or an explicit ratio. Auto rejects resolution on OpenAI.",
      gemini && "Gemini auto still applies resolution (default 1K).",
      "match_input targets the nearest supported ratio to the first image after EXIF orientation.",
      gemini && "Use JPEG, PNG, WebP or a Gemini GIF first. HEIC and HEIF dimensions are unavailable.",
      "Framing can change. Check images[].input_aspect_change_pct for actual shape change versus the original.",
      outputSizesDescription(selection),
    ].filter(Boolean).join(" ")),
    // Omission must remain distinct from an explicit resolution for automatic edits.
    resolution: z.enum(selection.resolutions).optional().describe([
      resolutionDescription(selection),
      openai && "Omit for OpenAI auto edits. For match_input OpenAI defaults to 1K.",
      gemini && "Gemini defaults to 1K even with auto. Higher resolution does not guarantee retention of input detail.",
    ].filter(Boolean).join(" ")),
  });
}

export type EditImageInput = z.infer<ReturnType<typeof editImageInputSchema>>;
