import {
  ASPECT_RATIOS, DEFAULTS, ENV_VARS, IMAGE_MODEL_CAPABILITIES, IMAGE_MODELS,
  OUTPUT_FORMATS, PROMPT_LIMITS, RESOLUTIONS, type Provider,
} from "../constants.js";

export type ProviderSelection = ReturnType<typeof resolveProviderSelection>;

function requestedProviders(value: string, configured: readonly Provider[]): readonly Provider[] {
  if (value.trim() === "auto") return configured;

  const requested: Provider[] = [];
  for (const token of value.split(",").map(part => part.trim())) {
    const provider = token === "gemini" ? "google" : token === "openai" ? "openai" : undefined;
    if (!provider || requested.includes(provider)) {
      throw new Error(`Set ${ENV_VARS.providers} to auto, openai, gemini or a comma-separated list without duplicates.`);
    }
    requested.push(provider);
  }
  for (const provider of requested) {
    if (!configured.includes(provider)) {
      const key = provider === "google" ? `${ENV_VARS.geminiApiKey} or ${ENV_VARS.googleApiKey}` : ENV_VARS.openaiApiKey;
      throw new Error(`Set ${key} for the requested provider or change ${ENV_VARS.providers}, then restart.`);
    }
  }
  return requested;
}

export function resolveProviderSelection(
  configured: readonly Provider[], setting = "auto", override?: string
) {
  const requested = requestedProviders(setting, configured);
  const models = IMAGE_MODELS.filter(model => requested.includes(IMAGE_MODEL_CAPABILITIES[model].provider));
  if (!models.length) {
    throw new Error(
      `No provider API key found. Set ${ENV_VARS.geminiApiKey} (or ${ENV_VARS.googleApiKey}) or ${ENV_VARS.openaiApiKey}, then restart.`
    );
  }
  const capabilities = models.map(model => IMAGE_MODEL_CAPABILITIES[model]);
  const providers = [...new Set(capabilities.map(caps => caps.provider))];
  const gemini = providers.includes("google");
  const defaultId = override?.trim() ?? (gemini ? DEFAULTS.model : "gpt-image-2.6-flare");
  const defaultModel = models.find(model => model === defaultId);
  if (!defaultModel) {
    throw new Error(`Choose an enabled ${ENV_VARS.defaultModel} from ${models.join(", ")} or unset it, then restart.`);
  }

  return Object.freeze({
    providers: Object.freeze(providers),
    models: Object.freeze(models),
    defaultModel,
    gemini,
    openai: providers.includes("openai"),
    aspectRatios: Object.freeze(ASPECT_RATIOS.filter(value => capabilities.some(caps => caps.aspectRatios.includes(value)))),
    resolutions: Object.freeze(RESOLUTIONS.filter(value => capabilities.some(caps => caps.resolutions.includes(value)))),
    outputFormats: Object.freeze(OUTPUT_FORMATS.filter(value => capabilities.some(caps => caps.outputFormats.includes(value)))),
    maxInputImages: Math.max(...capabilities.map(caps => caps.maxInputImages)),
    maxPromptLength: Math.max(...providers.map(provider => PROMPT_LIMITS[provider])),
  });
}
