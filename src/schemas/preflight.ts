import { z } from "zod";
import {
  ASPECT_RATIOS, COMPLEXITIES, DEFAULTS, IMAGE_MODELS, LIMITS, OUTPUT_FORMATS, QUALITIES, RESOLUTIONS,
} from "../constants.js";
import { ErrorType } from "../types.js";
import { ModelIdSchema } from "./model-options.js";

const operation = z.enum(["generate", "edit"]);
const dimensions = z.string().regex(/^[1-9]\d{0,7}x[1-9]\d{0,7}$/, "Use displayed WIDTHxHEIGHT in pixels, e.g. 1200x896.");

export const PreflightInputSchema = z.strictObject({
  operation,
  model: ModelIdSchema.optional().describe(`Defaults to ${DEFAULTS.model}.`),
  compare_models: z.boolean().default(false).describe("Compare all models with the same constraints. Omit model when true."),
  aspect_ratio: z.enum(["auto", "match_input", ...ASPECT_RATIOS]).optional().describe(
    "Generation defaults to 1:1. Only edits accept auto (default) or match_input."
  ),
  resolution: z.enum(RESOLUTIONS).optional().describe("Default 1K. Omit for OpenAI auto edits."),
  output_format: z.enum(OUTPUT_FORMATS).default(DEFAULTS.outputFormat).describe("Specify any format implied by the future filename."),
  quality: z.enum(QUALITIES).optional().describe("OpenAI detail, default medium."),
  complexity: z.enum(COMPLEXITIES).optional().describe("OpenAI planning, default high."),
  temperature: z.number().min(LIMITS.minTemperature).max(LIMITS.maxTemperature).optional().describe("Gemini only, default 1."),
  transparent_background: z.boolean().optional().describe("True requires OpenAI PNG or WebP."),
  num_images: z.number().int().min(1).max(LIMITS.maxOutputImages).default(DEFAULTS.numImages),
  input_count: z.number().int().min(1).max(LIMITS.maxInputImages).optional().describe("Edit only. Defaults to one reference."),
  first_input_size: dimensions.optional().describe("Edit with match_input only. Displayed pixels after orientation, e.g. 1200x896."),
});

const model = z.enum(IMAGE_MODELS);
const result = z.discriminatedUnion("status", [
  z.strictObject({
    model, status: z.literal("compatible"),
    settings: z.strictObject({
      model, aspect_ratio: z.enum(["auto", ...ASPECT_RATIOS]), resolution: z.enum(RESOLUTIONS).optional(),
      output_format: z.enum(OUTPUT_FORMATS), quality: z.enum(QUALITIES).optional(),
      complexity: z.enum(COMPLEXITIES).optional(), temperature: z.number().optional(), transparent_background: z.boolean().optional(),
    }),
    expected_size: dimensions.nullable(),
    size_basis: z.enum(["requested_pixels", "measured_prediction", "provider_chooses", "unmeasured"]),
    first_input_size: dimensions.optional(),
    predicted_aspect_change_pct: z.number().optional().describe("Change from displayed input width/height. Positive is wider."),
    output_only_usd_each: z.number().nonnegative().nullable(),
    output_only_usd_batch: z.number().nonnegative().nullable(),
    next_step: z.string().optional(),
  }),
  z.strictObject({ model, status: z.literal("needs_dimensions"), next_step: z.string() }),
  z.strictObject({
    model, status: z.literal("incompatible"),
    issue: z.strictObject({ code: z.literal(ErrorType.INVALID_MODEL_OPTION), message: z.string(), next_step: z.string() }),
  }),
]);

export const PreflightOutputSchema = z.strictObject({
  operation,
  input_count: z.number().int().positive().optional(),
  requests_per_option: z.number().int().positive(),
  scope: z.string(),
  results: z.array(result).nonempty(),
});

export type PreflightInput = z.infer<typeof PreflightInputSchema>;
export type PreflightOutput = z.infer<typeof PreflightOutputSchema>;
export type PreflightRow = z.infer<typeof result>;
