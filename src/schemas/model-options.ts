import { z } from "zod";
import { COMPLEXITIES, DEFAULTS, LIMITS, QUALITIES } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";

// Conditional spreads otherwise infer unknown values in Zod. Restrict this
// shape helper to optional fields so omitted keys are valid in the parsed
// domain type. Strict objects still reject hidden fields at runtime.
export function enabledFields<T extends Record<string, z.ZodOptional>>(enabled: boolean, fields: T): T {
  return enabled ? fields : {} as T;
}

export function modelIdSchema({ models }: ProviderSelection) {
  if (!models.length) throw new Error("At least one enabled model is required.");
  return z.enum(models, {
    error: ({ input }) => {
      if (typeof input === "string" && /^gpt-image-2\.5-(flare|sunburst)$/.test(input)) {
        const replacement = models.find(id => id === input.replace("2.5", "2.6"));
        if (replacement) {
          return `Hokuz 3 replaced '${input}' with '${replacement}'. Low and medium quality cost more in 2.6. Check the budget before changing model.`;
        }
      }
      return `That model is unavailable on this server. Refresh the tool list and choose from ${models.join(", ")}. No image was generated.`;
    },
  });
}

// Keep provider defaults in effectiveConfig. Supplying even false for a hidden
// field must fail strict parsing, while mixed profiles validate per model.
export function modelOptions({ openai, gemini }: ProviderSelection, preflight = false) {
  const omit = gemini ? " Omit on Gemini." : "";
  return {
    ...enabledFields(openai, {
      quality: z.enum(QUALITIES).optional().describe(
        `OpenAI rendering detail, default ${DEFAULTS.quality}.` + (preflight ? "" :
          " Estimated output for 1024x1024 costs low $0.025, medium $0.043, high $0.053, xhigh $0.094 and max $0.211. " +
          "Size and shape affect cost. Allow headroom for inputs.") + omit
      ),
      complexity: z.enum(COMPLEXITIES).optional().describe(
        `OpenAI planning effort, default ${DEFAULTS.complexity}.` + (preflight ? "" :
          " Use low for a focused edit, medium for several changes or high for complex layouts and careful edits. " +
          "No separate complexity fee. Set quality separately for detail.") + omit
      ),
      transparent_background: z.boolean().optional().describe(
        "True requires OpenAI PNG or WebP. Default is false (opaque)." + (preflight ? "" :
          " Read images[].transparency for original alpha or an unavailable reason. Use include_preview=true for visual checks.") +
          (gemini ? " Gemini rejects true. No transparency with 0.5K, 4K, 1:4, 4:1, 1:8 or 8:1." : "")
      ),
    }),
    ...enabledFields(gemini, {
      temperature: z.number().min(LIMITS.minTemperature).max(LIMITS.maxTemperature).optional().describe(
        `Gemini randomness, default ${DEFAULTS.temperature}. Higher values increase variation.` +
          (openai ? " Omit on OpenAI." : "")
      ),
    }),
  };
}
