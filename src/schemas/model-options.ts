import { z } from "zod";
import { COMPLEXITIES, DEFAULTS, IMAGE_MODELS, QUALITIES } from "../constants.js";

export const ModelIdSchema = z.enum(IMAGE_MODELS, {
  error: ({ input }) => {
    const retired = typeof input === "string" && /^gpt-image-2\.5-(flare|sunburst)$/.test(input);
    return retired
      ? `Hokuz 3 replaced '${input}' with '${input.replace("2.5", "2.6")}'. Low and medium quality cost more in 2.6. Check the budget before changing model.`
      : `Choose a supported model from ${IMAGE_MODELS.join(", ")}.`;
  },
});

export const ModelSchema = ModelIdSchema.default(DEFAULTS.model).describe(
  `Choose ${IMAGE_MODELS.join(", ")}. The default is ${DEFAULTS.model}. ` +
  "Use Flare for speed or Sunburst for detailed layouts and precise edits. See quality for OpenAI cost estimates."
);

// Provider defaults belong in effectiveConfig so Gemini can reject explicit options.
export const QualitySchema = z.enum(QUALITIES).optional().describe(
  "OpenAI rendering detail. For a 1024x1024 image, estimated output costs are low $0.025, medium $0.043, " +
  "high $0.053, xhigh $0.094 and max $0.211. Inputs cost extra. Size and shape affect cost. Allow headroom for inputs when budgeting. " +
  `Default is ${DEFAULTS.quality}. Omit on Gemini.`
);

export const ComplexitySchema = z.enum(COMPLEXITIES).optional().describe(
  "OpenAI planning effort. Choose low for a quick, focused edit, medium for several changes or high for " +
  `complex layouts and careful edits. Defaults to ${DEFAULTS.complexity} on OpenAI. No separate complexity fee. Set quality separately for detail. Omit on Gemini.`
);
