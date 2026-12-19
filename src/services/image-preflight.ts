import { DEFAULTS, IMAGE_MODEL_CAPABILITIES, nearestAspectRatio, type ImageModel } from "../constants.js";
import { estimateOutputUsd, expectedSize, validateModelOptions } from "../providers/index.js";
import type { PreflightInput, PreflightOutput, PreflightRow } from "../schemas/preflight.js";
import { ErrorType, ToolError, type GenerationConfig } from "../types.js";
import type { ProviderSelection } from "./provider-selection.js";
import { withSupportedRatio, ratioChangePct, requestSettings } from "./image-settings.js";

const scope = "Settings only. No images generated. Credentials, prompts and files unchecked. " +
  "Output estimates exclude text and reference inputs on every request and cannot guarantee total spend.";

export function checkSettings(input: PreflightInput, selection: ProviderSelection): PreflightOutput {
  const editing = input.operation === "edit";
  if (!editing && (input.input_count !== undefined || input.first_input_size !== undefined || input.aspect_ratio === "auto" || input.aspect_ratio === "match_input")) {
    throw new ToolError(ErrorType.INVALID_MODEL_OPTION, "Only edits accept input_count, first_input_size, auto or match_input.",
      "For generation omit input_count and first_input_size. Choose an explicit ratio or use the default 1:1.");
  }
  if (input.first_input_size && input.aspect_ratio !== "match_input") {
    throw new ToolError(ErrorType.INVALID_MODEL_OPTION, "first_input_size applies only to edits with match_input.",
      "Set operation to edit and aspect_ratio to match_input, or omit first_input_size.");
  }
  if (input.compare_models && input.model !== undefined) {
    throw new ToolError(ErrorType.INVALID_MODEL_OPTION, "model and compare_models=true are mutually exclusive.",
      "Omit model to compare all models, or set compare_models=false to check only that model.");
  }
  const models = input.compare_models ? selection.models : [input.model ?? selection.defaultModel];
  const inputCount = editing ? input.input_count ?? 1 : undefined;
  const results = models.map(model => assess(input, selection, model, inputCount));
  let guidance = scope;
  if (input.compare_models) {
    guidance += " Rows are alternatives. Never add their prices. Equal prices do not imply equal quality.";
    if (results.every(row => row.status === "incompatible")) {
      guidance += " No model meets all constraints. Confirm what can change and recheck before spending.";
    }
  }
  return {
    operation: input.operation, requests_per_option: input.num_images, scope: guidance,
    ...(editing && { input_count: inputCount }),
    results,
  };
}

function assess(input: PreflightInput, selection: ProviderSelection, model: ImageModel, inputCount?: number): PreflightRow {
  const editing = input.operation === "edit";
  const ratio = input.aspect_ratio ?? (editing ? "auto" : DEFAULTS.aspectRatio);
  const dims = input.first_input_size?.split("x").map(Number);
  const config: GenerationConfig = {
    model, resolution: input.resolution ?? (editing ? undefined : DEFAULTS.resolution),
    aspectRatio: ratio === "auto" || ratio === "match_input" ? undefined : ratio,
    outputFormat: input.output_format, quality: input.quality, complexity: input.complexity,
    temperature: input.temperature, transparentBackground: input.transparent_background,
  };
  try {
    if (ratio === "match_input") {
      validateModelOptions(withSupportedRatio(config), inputCount, "preflight", selection);
      if (!dims) return {
        model, status: "needs_dimensions",
        next_step: "Provide first_input_size in displayed pixels after orientation (e.g. 1200x896), or choose an explicit ratio.",
      };
      config.aspectRatio = nearestAspectRatio(model, dims[0], dims[1]);
    }
    validateModelOptions(config, inputCount, "preflight", selection);
  } catch (error) {
    if (!(error instanceof ToolError) || error.issue.code !== ErrorType.INVALID_MODEL_OPTION) throw error;
    return { model, status: "incompatible", issue: { ...error.issue, code: error.issue.code } };
  }

  const size = expectedSize(config);
  const unit = estimateOutputUsd(config);
  const gemini = IMAGE_MODEL_CAPABILITIES[model].provider === "google";
  let nextStep: string | undefined;
  if (!size) {
    nextStep = ratio === "auto" && expectedSize(withSupportedRatio(config))
      ? "The provider chooses the size. For a size prediction choose an explicit ratio or match_input with first_input_size."
      : "No measured size at this resolution. Inspect the delivered dimensions after generation.";
  }
  if (unit === undefined) nextStep = "Output cost unknown. " + (nextStep ?? "Check provider pricing before spending.");
  const output = size?.split("x").map(Number);
  return {
    model, status: "compatible", settings: requestSettings(config),
    expected_size: size ?? null,
    size_basis: size ? (gemini ? "measured_prediction" : "requested_pixels") : (ratio === "auto" ? "provider_chooses" : "unmeasured"),
    output_only_usd_each: unit === undefined ? null : Number(unit.toFixed(6)),
    output_only_usd_batch: unit === undefined ? null : Number((input.num_images * unit).toFixed(6)),
    ...(input.first_input_size && { first_input_size: input.first_input_size }),
    ...(dims && output && { predicted_aspect_change_pct: ratioChangePct(output[0] / output[1], dims[0] / dims[1]) }),
    ...(nextStep && { next_step: nextStep }),
  };
}
