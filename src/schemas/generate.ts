import { z } from "zod";
import { DEFAULTS } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";
import { outputSizesDescription } from "./output-sizes.js";
import { paidFields, promptSchema, resolutionDescription } from "./shared-input.js";

export function generateImageInputSchema(selection: ProviderSelection) {
  return z.strictObject({
    prompt: promptSchema(selection, "Describe the subject, composition and style. Quote any text that must appear exactly."),
    ...paidFields(selection),
    aspect_ratio: z.enum(selection.aspectRatios).default(DEFAULTS.aspectRatio).describe(
      `Target aspect ratio, default ${DEFAULTS.aspectRatio}. Delivered proportions can differ by a few percent. ` +
      outputSizesDescription(selection)
    ),
    resolution: z.enum(selection.resolutions).default(DEFAULTS.resolution).describe(resolutionDescription(selection)),
  });
}

export type GenerateImageInput = z.infer<ReturnType<typeof generateImageInputSchema>>;
