import { IMAGE_MODEL_CAPABILITIES, type AspectRatio } from "../constants.js";
import { effectiveConfig } from "../providers/index.js";
import type { GenerationConfig } from "../types.js";

export function requestSettings(config: GenerationConfig) {
  const sent = effectiveConfig(config);
  const ratio: AspectRatio | "auto" = sent.aspectRatio ?? "auto";
  return {
    model: sent.model,
    aspect_ratio: ratio,
    ...(sent.resolution !== undefined && { resolution: sent.resolution }),
    output_format: sent.outputFormat,
    ...(sent.quality !== undefined && { quality: sent.quality }),
    ...(sent.complexity !== undefined && { complexity: sent.complexity }),
    ...(sent.temperature !== undefined && { temperature: sent.temperature }),
    ...(sent.transparentBackground !== undefined && { transparent_background: sent.transparentBackground }),
  };
}

export function withSupportedRatio(config: GenerationConfig): GenerationConfig {
  return { ...config, aspectRatio: IMAGE_MODEL_CAPABILITIES[config.model].aspectRatios[0] };
}

export function ratioChangePct(actual: number, reference: number): number {
  return Math.round((actual / reference - 1) * 10_000) / 100;
}
