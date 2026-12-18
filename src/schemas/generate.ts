/**
 * Zod input schema for the generate_image tool
 */

import { z } from "zod";
import {
  ASPECT_RATIOS,
  RESOLUTIONS,
  DEFAULTS,
  LIMITS,
} from "../constants.js";
import { ComplexitySchema, ModelSchema, QualitySchema } from "./model-options.js";
import { IncludePreviewSchema, OutputFormatSchema, OutputPathSchema, promptSchema, TransparentBackgroundSchema } from "./shared-input.js";
import { OUTPUT_SIZES_DESCRIPTION } from "./output-sizes.js";

/**
 * Input schema for hokuz_generate_image tool
 */
export const GenerateImageInputSchema = z
  .object({
    prompt: promptSchema("Describe the subject, composition and style. Quote any text that must appear exactly."),

    output_path: OutputPathSchema,

    model: ModelSchema,

    aspect_ratio: z
      .enum(ASPECT_RATIOS)
      .default(DEFAULTS.aspectRatio)
      .describe(
        `Target aspect ratio; the delivered pixel size can differ from it by a few percent. Options: ${ASPECT_RATIOS.join(", ")}. The extreme ratios (1:4, 4:1, 1:8, 8:1) are ` +
          "supported only by gemini-3.1-flash-image; OpenAI models accept the other ten. " +
          `${OUTPUT_SIZES_DESCRIPTION} Default: ${DEFAULTS.aspectRatio}`
      ),

    resolution: z
      .enum(RESOLUTIONS)
      .default(DEFAULTS.resolution)
      .describe(
        `Output resolution. Options: ${RESOLUTIONS.join(", ")}. Gemini: Flash is 0.5K-4K and the only ` +
          "model with 0.5K, Lite is 1K only, Pro is 1K/2K/4K. " +
          "OpenAI models: 1K (~1 megapixel) or 2K (~4 megapixels) only; requested dimensions are derived from " +
          "aspect_ratio and rounded to multiples of 16. " +
          `Default: ${DEFAULTS.resolution}`
      ),

    output_format: OutputFormatSchema,

    quality: QualitySchema,
    complexity: ComplexitySchema,

    transparent_background: TransparentBackgroundSchema,
    include_preview: IncludePreviewSchema,

    num_images: z
      .number()
      .int("Number of images must be a whole number")
      .min(1, "Must generate at least 1 image")
      .max(
        LIMITS.maxOutputImages,
        `Maximum ${LIMITS.maxOutputImages} images per request`
      )
      .default(DEFAULTS.numImages)
      .describe(
        `Number of images to generate (1-${LIMITS.maxOutputImages}). Each image uses a separate paid request. ` +
          "Requests run one at a time. Each image is saved before the next request. A failure stops the batch " +
          "and the result lists the images already saved. " +
          `Default: ${DEFAULTS.numImages}`
      ),

    temperature: z
      .number()
      .min(
        LIMITS.minTemperature,
        `Temperature must be at least ${LIMITS.minTemperature}`
      )
      .max(
        LIMITS.maxTemperature,
        `Temperature must not exceed ${LIMITS.maxTemperature}`
      )
      .optional()
      .describe(
        `Gemini models only. Creativity/randomness (${LIMITS.minTemperature}-${LIMITS.maxTemperature}); higher is ` +
          "more varied. OpenAI models reject this option. Default for Gemini models: " +
          `${DEFAULTS.temperature}`
      ),
  })
  .strict();

/**
 * Type definition derived from the schema
 */
export type GenerateImageInput = z.infer<typeof GenerateImageInputSchema>;
