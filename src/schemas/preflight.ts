import { z } from "zod";
import { DEFAULTS, LIMITS } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";
import { ErrorType } from "../types.js";
import { modelIdSchema, modelOptions } from "./model-options.js";
import { providerSettings } from "./output.js";

const operation = z.enum(["generate", "edit"]);
const dimensions = z.string().regex(/^[1-9]\d{0,7}x[1-9]\d{0,7}$/, "Use displayed WIDTHxHEIGHT in pixels, e.g. 1200x896.");

export function preflightInputSchema(selection: ProviderSelection) {
  return z.strictObject({
    operation,
    model: modelIdSchema(selection).optional().describe(`Defaults to ${selection.defaultModel} for a single check.`),
    compare_models: z.boolean().default(false).describe("Compare all enabled models with the same constraints. Omit model when true."),
    aspect_ratio: z.enum(["auto", "match_input", ...selection.aspectRatios]).optional().describe(
      "Generation defaults to 1:1. Only edits accept auto (default) or match_input."
    ),
    resolution: z.enum(selection.resolutions).optional().describe(
      selection.openai ? "Default 1K. Omit for OpenAI auto edits." : "Default 1K."
    ),
    output_format: z.enum(selection.outputFormats).default(DEFAULTS.outputFormat).describe("Specify any format implied by the future filename."),
    ...modelOptions(selection, true),
    num_images: z.number().int().min(1).max(LIMITS.maxOutputImages).default(DEFAULTS.numImages),
    input_count: z.number().int().min(1).max(selection.maxInputImages).optional().describe("Edit only. Defaults to one reference."),
    first_input_size: dimensions.optional().describe("Edit with match_input only. Displayed pixels after orientation, e.g. 1200x896."),
  });
}

export function preflightOutputSchema(selection: ProviderSelection) {
  const model = z.enum(selection.models);
  const bases = (["requested_pixels", "measured_prediction", "provider_chooses", "unmeasured"] as const)
    .filter(basis => basis === "provider_chooses" || (basis === "requested_pixels" ? selection.openai : selection.gemini));
  const result = z.discriminatedUnion("status", [
    z.strictObject({
      model, status: z.literal("compatible"),
      settings: z.strictObject({
        model, aspect_ratio: z.enum(["auto", ...selection.aspectRatios]), resolution: z.enum(selection.resolutions).optional(),
        output_format: z.enum(selection.outputFormats), ...providerSettings(selection),
      }),
      expected_size: dimensions.nullable(),
      size_basis: z.enum(bases),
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
  return z.strictObject({
    operation,
    input_count: z.number().int().positive().max(selection.maxInputImages).optional(),
    requests_per_option: z.number().int().positive().max(LIMITS.maxOutputImages),
    scope: z.string(),
    results: z.array(result).nonempty(),
  });
}

export type PreflightInput = z.infer<ReturnType<typeof preflightInputSchema>>;
export type PreflightOutput = z.infer<ReturnType<typeof preflightOutputSchema>>;
export type PreflightRow = PreflightOutput["results"][number];
