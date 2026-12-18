/**
 * Zod input schema for the edit_image tool
 */

import { z } from "zod";
import {
  ASPECT_RATIOS,
  RESOLUTIONS,
  DEFAULTS,
  LIMITS,
} from "../constants.js";
import { ComplexitySchema, ModelSchema, QualitySchema } from "./model-options.js";
import { OutputFormatSchema, OutputPathSchema, promptSchema } from "./shared-input.js";
import { OUTPUT_SIZES_DESCRIPTION } from "./output-sizes.js";

/**
 * Aspect ratios for editing: 'auto' and 'match_input' as well as the explicit ones.
 */
const EDIT_ASPECT_RATIOS = ["auto", "match_input", ...ASPECT_RATIOS] as const;

/**
 * Input schema for hokuz_edit_image tool
 */
export const EditImageInputSchema = z
  .object({
    prompt: promptSchema(
      "State what to change and what to preserve. Refer to inputs by order and quote any text that must appear exactly. " +
      "OpenAI edit uploads count each line break as two characters."
    ),

    image_paths: z
      .array(z.string())
      .min(1, "At least one image path is required")
      .max(
        LIMITS.maxInputImages,
        `Maximum ${LIMITS.maxInputImages} input images allowed`
      )
      .describe(
        "Array of local file paths or public HTTP(S) image URLs. Pass a URL directly; there is no need to " +
          "download it first. Private network destinations, and redirects to them, are rejected. Gemini " +
          "models: up to 14 images, 7 MB each (jpeg/png/webp/gif/heic/heif). OpenAI models: up to 16 images, " +
          `50 MB each, jpeg/png/webp only. All references combined must fit ${LIMITS.maxTotalInputImageBytes / (1024 * 1024)} MiB. ` +
          "Each is checked for type and size before any API call, and the first bad one fails the whole call. " +
          "Order matters: 'first image'/'second image' in the prompt refer to this order; for style transfer, " +
          "give the content image first, then the style reference. OpenAI charges for input images on each " +
          "request. One 1024x1024 reference cost about $0.008 in our test. '~' is expanded."
      ),

    output_path: OutputPathSchema,

    model: ModelSchema,

    aspect_ratio: z
      .enum(EDIT_ASPECT_RATIOS)
      .default("auto")
      .describe(
        `Target aspect ratio; the delivered pixel size can differ from it by a few percent. Options: auto, match_input, ${ASPECT_RATIOS.join(", ")}. ` +
          "'auto' (default): Gemini omits the ratio and still applies resolution (1K unless set); OpenAI " +
          "chooses the output size itself and rejects an explicit resolution. Neither guarantees the original " +
          "framing, and no size is known in advance; set an explicit ratio to request a target shape. " +
          "'match_input': the ratio this model supports nearest the first image's shape (JPEG EXIF orientation applied), then " +
          "exactly as if that ratio were passed. It matches shape only: resolution still sets the pixel size, and OpenAI accepts " +
          "resolution with it. For extreme shapes the nearest supported ratio can be far off (only gemini-3.1-flash-image has " +
          "1:4-8:1); settings echoes the chosen ratio, matched_input_size and match_error_pct. The first image must be JPEG, " +
          "PNG, WebP or GIF, not HEIC/HEIF. The extreme ratios (1:4, 4:1, 1:8, 8:1) are " +
          `supported only by gemini-3.1-flash-image; OpenAI models accept the other ten. ${OUTPUT_SIZES_DESCRIPTION} Default: auto`
      ),

    // No .default(): see gotcha 7. With one, an explicit resolution could not
    // be told from a filled-in default, and "auto" would silently ignore it.
    resolution: z
      .enum(RESOLUTIONS)
      .optional()
      .describe(
        `Output resolution: ${RESOLUTIONS.join(", ")} per model (Flash 0.5K-4K; Lite 1K only; Pro ` +
          "1K/2K/4K; OpenAI 1K/2K). Gemini models request this resolution, 1K when omitted, including " +
          "with aspect_ratio 'auto'; higher resolution does not guarantee retention of input detail. " +
          "OpenAI models reject it while aspect_ratio is 'auto' (the default), because the provider " +
          "then chooses the size itself; with an explicit aspect_ratio or match_input they accept it and apply 1K " +
          "when omitted: 1K ~1 megapixel, 2K ~4 megapixels, with dimensions derived from " +
          "aspect_ratio and each edge rounded to a multiple of 16."
      ),

    output_format: OutputFormatSchema,

    quality: QualitySchema,
    complexity: ComplexitySchema,

    transparent_background: z
      .boolean()
      .optional()
      .describe(
        "OpenAI models only; requires output_format png or webp (or a .png/.webp output_path). " +
          "Gemini models reject true; false is accepted on every model. Default: false (opaque)."
      ),

    include_preview: z.boolean().default(false).describe(
      "Include a reduced JPEG preview of each saved image in the tool result, for clients that display " +
      "MCP image content. Images that are not fully opaque are shown on white (left) and navy (right). " +
      "The saved original is unchanged and remains authoritative; the alpha measurements describe its " +
      "pixels, not whether a cutout is clean. Adds local processing and payload, never another provider " +
      "request. If a preview cannot be made, the call still succeeds with images[].preview_warning: " +
      "inspect the saved file instead of regenerating. Default: false."
    ),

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
        `Number of output variations to generate (1-${LIMITS.maxOutputImages}). Each image uses a separate paid request. ` +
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
export type EditImageInput = z.infer<typeof EditImageInputSchema>;
