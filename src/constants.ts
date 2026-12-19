import type { ToolIssue } from "./types.js";

/**
 * Constants for the image server
 */

/** Model providers this server can call. */
export type Provider = "google" | "openai";

/**
 * Supported image models (exact provider model IDs).
 *
 * The Gemini IDs map to the "Nano Banana" family and are called through the
 * Gemini Interactions API; the OpenAI IDs are GPT Image 2.6 models called
 * through the Images API.
 */
export const IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image",
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
] as const;

/** Image model type */
export type ImageModel = (typeof IMAGE_MODELS)[number];

/** Default image model (cost-conscious, current generalist) */
export const DEFAULT_IMAGE_MODEL: ImageModel = "gemini-3.1-flash-image";

/**
 * Base aspect ratios supported by all image models.
 */
export const BASE_ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
] as const;

/**
 * Extra extreme aspect ratios supported only by gemini-3.1-flash-image.
 */
export const FLASH_EXTRA_ASPECT_RATIOS = ["1:4", "4:1", "1:8", "8:1"] as const;

/**
 * All aspect ratios exposed in the public schema. Model-specific validation
 * rejects combinations a given model does not support.
 */
export const ASPECT_RATIOS = [
  ...BASE_ASPECT_RATIOS,
  ...FLASH_EXTRA_ASPECT_RATIOS,
] as const;

/** Aspect ratio type */
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/**
 * Supported resolutions (public tokens). Model-specific validation rejects
 * unsupported model/resolution combinations.
 */
export const RESOLUTIONS = ["0.5K", "1K", "2K", "4K"] as const;

/** Resolution type */
export type Resolution = (typeof RESOLUTIONS)[number];

/**
 * OpenAI quality ladder. Cost and latency rise steeply across it; the schema
 * `.describe()` string carries the numbers a caller needs to choose.
 *
 * "auto" is deliberately not exposed: its cost is not knowable in advance.
 */
export const QUALITIES = ["low", "medium", "high", "xhigh", "max"] as const;

/** Quality type */
export type Quality = (typeof QUALITIES)[number];

/** Planning effort is independent of rendering quality. */
export const COMPLEXITIES = ["low", "medium", "high"] as const;
export type Complexity = (typeof COMPLEXITIES)[number];

/**
 * Supported output formats. Which of them a given model can produce is the
 * registry's `outputFormats` axis.
 */
export const OUTPUT_FORMATS = ["jpeg", "png", "webp"] as const;

/** Output format type */
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** Default values for optional parameters */
export const DEFAULTS = {
  model: DEFAULT_IMAGE_MODEL,
  aspectRatio: "1:1" as AspectRatio,
  resolution: "1K" as Resolution,
  outputFormat: "jpeg" as OutputFormat,
  numImages: 1,
  /** Applied by the Gemini provider when the config carries no temperature. */
  temperature: 1.0,
  /** Applied by the OpenAI provider when the config carries no quality. */
  quality: "medium" as Quality,
  complexity: "high" as Complexity,
} as const;

/** OpenAI Images API limit and the existing local ceiling for Gemini. */
export const PROMPT_LIMITS: Record<Provider, number> = {
  openai: 32_000,
  google: 50_000,
};

/** API and input limits */
export const LIMITS = {
  /** Maximum number of images to generate per request */
  maxOutputImages: 4,
  /** Local aggregate edit-input budget, independent of provider per-image caps. */
  maxTotalInputImageBytes: 128 * 1024 * 1024,
  /** Minimum temperature */
  minTemperature: 0.0,
  /** Maximum temperature */
  maxTemperature: 2.0,
} as const;

/** Environment variable names for configuration */
export const ENV_VARS = {
  providers: "HOKUZ_PROVIDERS",
  defaultModel: "HOKUZ_DEFAULT_MODEL",
  /** Optional output directory policy; relative output paths use this root. */
  outputRoot: "HOKUZ_OUTPUT_ROOT",
  /** Fallback Gemini API key environment variable (accepted for compatibility) */
  googleApiKey: "GOOGLE_API_KEY",
  /** Preferred Gemini API key environment variable; checked first */
  geminiApiKey: "GEMINI_API_KEY",
  /** OpenAI API key environment variable */
  openaiApiKey: "OPENAI_API_KEY",
} as const;

/**
 * OpenAI image token prices in USD per million tokens. Hand-maintained from
 * https://developers.openai.com/api/docs/pricing and cited in the README;
 * used for reported usage and output-only estimates.
 */
export const OPENAI_PRICE_PER_MILLION_TOKENS = {
  textInput: 5,
  imageInput: 8,
  imageOutput: 30,
} as const;

/**
 * Gemini image output price in USD per image, by model and resolution.
 * Hand-maintained from https://ai.google.dev/gemini-api/docs/pricing (Standard
 * tier) and cited in the README; the only input to a Gemini result's estimated
 * cost. Input and text tokens (a fraction of a cent) are deliberately not priced.
 *
 * Token counts cannot stand in for this: the API reports the same 1120 output
 * image tokens for a Flash 0.5K and a Flash 1K image, which are priced apart.
 */
export const GEMINI_PRICE_PER_IMAGE_USD: Partial<
  Record<ImageModel, Partial<Record<Resolution, number>>>
> = {
  "gemini-3.1-flash-lite-image": { "1K": 0.0336 },
  "gemini-3.1-flash-image": { "0.5K": 0.045, "1K": 0.067, "2K": 0.101, "4K": 0.151 },
  "gemini-3-pro-image": { "1K": 0.134, "2K": 0.134, "4K": 0.24 },
};

/**
 * Gemini's output pixel size [width, height] at 1K, by aspect ratio. Google
 * publishes no size table, so these are measured: live probes of
 * gemini-3.1-flash-image on 2026-09-24, all 14 ratios. Spot checks found the
 * same grid on gemini-3-pro-image (16:9, 2:3) and gemini-3.1-flash-lite-image
 * (9:16, 21:9, 4:3). `expectedSize` in `providers/gemini.ts` owns which
 * resolutions it is published for. Hand-maintained: a new Gemini model or a
 * provider change needs a live probe before these are trusted for it.
 */
export const GEMINI_OUTPUT_SIZE_1K: Record<AspectRatio, readonly [number, number]> = {
  "1:1": [1024, 1024],
  "2:3": [848, 1264],
  "3:2": [1264, 848],
  "3:4": [896, 1200],
  "4:3": [1200, 896],
  "4:5": [928, 1152],
  "5:4": [1152, 928],
  "9:16": [768, 1376],
  "16:9": [1376, 768],
  "21:9": [1584, 672],
  "1:4": [512, 2064],
  "4:1": [2064, 512],
  "1:8": [352, 2928],
  "8:1": [2928, 352],
};

/** MIME types for output formats */
export const MIME_TYPES: Record<OutputFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const;

/** File extensions for output formats */
export const FILE_EXTENSIONS: Record<OutputFormat, string> = {
  jpeg: ".jpg",
  png: ".png",
  webp: ".webp",
} as const;

/**
 * Capability metadata for a single image model.
 */
export interface ImageModelCapabilities {
  /** Human-friendly marketing name */
  label: string;
  /** Which provider module handles this model */
  provider: Provider;
  /** Resolutions the model supports */
  resolutions: readonly Resolution[];
  /** Aspect ratios the model supports */
  aspectRatios: readonly AspectRatio[];
  /** Output formats the model can produce */
  outputFormats: readonly OutputFormat[];
  /** Quality levels the model accepts; empty means the option is rejected */
  qualities: readonly Quality[];
  complexities: readonly Complexity[];
  /** Whether the model accepts a temperature */
  supportsTemperature: boolean;
  /** Whether the model can render a transparent background */
  supportsTransparentBackground: boolean;
  /** Maximum number of input images the model accepts in one edit */
  maxInputImages: number;
  /** Maximum size of a single input image, in bytes */
  maxInputImageBytes: number;
  /** MIME types the model accepts as edit input */
  inputMimeTypes: readonly string[];
}

const MB = 1024 * 1024;

/** Gemini also accepts the formats OpenAI rejects (GIF, HEIC/HEIF). */
const GEMINI_INPUT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
] as const;

const OPENAI_INPUT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/**
 * Capability registry keyed by exact model ID.
 *
 * Validation against this registry happens in-process before any provider API
 * request is made. Unsupported combinations are rejected rather than silently
 * downgraded.
 */
export const IMAGE_MODEL_CAPABILITIES: Record<ImageModel, ImageModelCapabilities> = {
  "gemini-3.1-flash-lite-image": {
    label: "Nano Banana 2 Lite",
    provider: "google",
    resolutions: ["1K"],
    aspectRatios: BASE_ASPECT_RATIOS,
    outputFormats: ["jpeg"],
    qualities: [],
    complexities: [],
    supportsTemperature: true,
    supportsTransparentBackground: false,
    maxInputImages: 14,
    maxInputImageBytes: 7 * MB,
    inputMimeTypes: GEMINI_INPUT_MIME_TYPES,
  },
  "gemini-3.1-flash-image": {
    label: "Nano Banana 2",
    provider: "google",
    resolutions: ["0.5K", "1K", "2K", "4K"],
    aspectRatios: ASPECT_RATIOS,
    outputFormats: ["jpeg"],
    qualities: [],
    complexities: [],
    supportsTemperature: true,
    supportsTransparentBackground: false,
    maxInputImages: 14,
    maxInputImageBytes: 7 * MB,
    inputMimeTypes: GEMINI_INPUT_MIME_TYPES,
  },
  "gemini-3-pro-image": {
    label: "Nano Banana Pro",
    provider: "google",
    resolutions: ["1K", "2K", "4K"],
    aspectRatios: BASE_ASPECT_RATIOS,
    outputFormats: ["jpeg"],
    qualities: [],
    complexities: [],
    supportsTemperature: true,
    supportsTransparentBackground: false,
    maxInputImages: 14,
    maxInputImageBytes: 7 * MB,
    inputMimeTypes: GEMINI_INPUT_MIME_TYPES,
  },
  "gpt-image-2.6-flare": {
    label: "GPT Image 2.6 Flare",
    provider: "openai",
    resolutions: ["1K", "2K"],
    aspectRatios: BASE_ASPECT_RATIOS,
    outputFormats: OUTPUT_FORMATS,
    qualities: QUALITIES,
    complexities: COMPLEXITIES,
    supportsTemperature: false,
    supportsTransparentBackground: true,
    maxInputImages: 16,
    maxInputImageBytes: 50 * MB,
    inputMimeTypes: OPENAI_INPUT_MIME_TYPES,
  },
  "gpt-image-2.6-sunburst": {
    label: "GPT Image 2.6 Sunburst",
    provider: "openai",
    resolutions: ["1K", "2K"],
    aspectRatios: BASE_ASPECT_RATIOS,
    outputFormats: OUTPUT_FORMATS,
    qualities: QUALITIES,
    complexities: COMPLEXITIES,
    supportsTemperature: false,
    supportsTransparentBackground: true,
    maxInputImages: 16,
    maxInputImageBytes: 50 * MB,
    inputMimeTypes: OPENAI_INPUT_MIME_TYPES,
  },
};

type ModelOptions = {
  model: ImageModel;
  /** Undefined means "not asked for"; the provider applies its own default. */
  resolution?: Resolution;
  aspectRatio?: AspectRatio;
  outputFormat?: OutputFormat;
  quality?: Quality;
  complexity?: Complexity;
  temperature?: number;
  transparentBackground?: boolean;
  /** Number of images an edit is about to send; omitted by generate. */
  inputImageCount?: number;
};
type OptionIssue = Pick<ToolIssue, "message" | "next_step">;

/**
 * Pure validation helper. Returns a diagnosis and next step if the
 * combination of options is unsupported by the model, otherwise null.
 *
 * Kept free of ToolError to avoid coupling constants to the error domain;
 * callers translate the explanation into a ToolError.
 */
export function getUnsupportedModelOption(
  args: ModelOptions, context: "paid" | "preflight", models: readonly ImageModel[],
  acceptsPrompt: (provider: Provider) => boolean = () => true
): OptionIssue | null {
  const issues = modelOptionIssues(args, context, models);
  if (context === "paid") {
    const first = issues.next().value;
    if (!first) return null;
    const eligible = models.filter(model => acceptsPrompt(IMAGE_MODEL_CAPABILITIES[model].provider));
    const advice = recovery(args, eligible);
    const promptNote = eligible.length === models.length ? "" :
      " The prompt exceeds the prompt limit for some alternatives. Preflight checks settings only.";
    return { message: first.message, next_step: advice + promptNote };
  }

  const conflicts = [...issues];
  if (!conflicts.length) return null;
  return {
    message: conflicts.map(issue => issue.message).join(" "),
    next_step: [...new Set(conflicts.map(issue => issue.next_step))].join(" "),
  };
}

// Reuse the same checks for every proposed change. Testing a single capability
// can send a caller back and forth between two incompatible providers.
function recovery(args: ModelOptions, models: readonly ImageModel[]): string {
  const matches = (change: Partial<ModelOptions>) => models.filter(model =>
    modelOptionIssues({ ...args, ...change, model }, "preflight", models).next().done
  );
  const { resolution, outputFormat, inputImageCount } = args;
  const confirm = "Confirm which requirement can change.";
  const alternatives = matches({});
  const canKeepModel = (change: Partial<ModelOptions>) => matches(change).includes(args.model);
  if (alternatives.length) {
    const local = outputFormat && outputFormat !== "jpeg" && canKeepModel({ outputFormat: "jpeg" })
      ? " If JPEG is acceptable, keep this model and use output_format jpeg with a .jpg path."
      : resolution && !args.aspectRatio && canKeepModel({ aspectRatio: "1:1" })
        ? " To keep this model and resolution, set aspect_ratio to 'match_input' or an explicit ratio."
        : "";
    return `To keep these settings, choose an enabled model: ${alternatives.join(", ")}.${local}`;
  }

  if (args.transparentBackground) {
    const transparent = models.map(model => IMAGE_MODEL_CAPABILITIES[model]).filter(c => c.supportsTransparentBackground);
    if (!transparent.length) return `No enabled model supports transparency with this prompt. ${confirm}`;
    const fixes: string[] = [];
    const change: Partial<ModelOptions> = {};
    if (args.temperature !== undefined) {
      change.temperature = undefined;
      fixes.push("omit temperature");
    }
    if (outputFormat === "jpeg") {
      change.outputFormat = "png";
      fixes.push("use output_format png or webp with a matching output_path");
    }
    if (resolution && !transparent.some(c => c.resolutions.includes(resolution))) {
      change.resolution = "1K";
      fixes.push("choose 1K or 2K");
    }
    const ratio = args.aspectRatio;
    if (ratio && !transparent.some(c => c.aspectRatios.includes(ratio))) {
      change.aspectRatio = "1:1";
      fixes.push("choose a supported ratio such as 1:1 or 16:9");
    } else if (resolution && !ratio) {
      change.aspectRatio = "1:1";
      fixes.push("set aspect_ratio to 'match_input' or an explicit ratio");
    }
    const candidates = matches(change);
    if (candidates.length && fixes.length) {
      const changes = new Intl.ListFormat("en").format(fixes);
      return `${confirm} For transparency, ${changes}. Compatible models after those changes: ${candidates.join(", ")}.`;
    }
    return `${confirm} Check transparency constraints with hokuz_preflight_image and compare_models=true before spending.`;
  }

  const sizes = resolution ? RESOLUTIONS.filter(value => matches({ resolution: value }).length) : [];
  const jpegModels = outputFormat && outputFormat !== "jpeg" ? matches({ outputFormat: "jpeg" }) : [];
  if (resolution && outputFormat && jpegModels.length && sizes.length) {
    const format = outputFormat === "webp" ? "WebP" : "PNG";
    const names = jpegModels.map(model => IMAGE_MODEL_CAPABILITIES[model].label).join(" or ");
    return `No enabled model supports native ${resolution} ${format} output. ${confirm} ` +
      `Gemini supports ${resolution} JPEG (${names}). OpenAI supports ${format} at ${sizes.join(" or ")}.`;
  }

  const options: string[] = [];
  if (resolution && !args.aspectRatio && matches({ aspectRatio: "1:1" }).length) {
    options.push("To keep resolution, set aspect_ratio to 'match_input' or an explicit ratio.");
  }
  if (resolution && !args.aspectRatio && matches({ resolution: undefined }).length) {
    options.push("Omit resolution to let the model choose the size.");
  }
  if (sizes.length) options.push(`Use resolution ${sizes.join(" or ")}.`);
  if (jpegModels.length) {
    options.push("Use output_format jpeg with a .jpg path.");
  }
  if (args.aspectRatio && matches({ aspectRatio: "1:1" }).length) {
    options.push("Choose a supported aspect ratio such as 1:1.");
  }
  if (args.temperature !== undefined && matches({ temperature: undefined }).length) options.push("Omit temperature.");
  if (args.quality && matches({ quality: undefined }).length) options.push("Omit quality.");
  if (args.complexity && matches({ complexity: undefined }).length) options.push("Omit complexity.");
  if (inputImageCount) {
    const fewer = matches({ inputImageCount: 1 });
    if (fewer.length) {
      const limit = Math.max(...fewer.map(model => IMAGE_MODEL_CAPABILITIES[model].maxInputImages));
      options.push(`Reduce the number of references to ${limit} or fewer.`);
    }
  }
  const revisions = options.length > 1 ? `Choose one change.\n- ${options.join("\n- ")}` : options[0];
  return [
    `No enabled model meets all requirements. ${confirm}`, revisions,
    "Recheck with hokuz_preflight_image and compare_models=true before spending.",
  ].filter(Boolean).join("\n");
}

function* modelOptionIssues(args: ModelOptions, context: "paid" | "preflight", models: readonly ImageModel[]): Generator<OptionIssue, void> {
  const caps = IMAGE_MODEL_CAPABILITIES[args.model];
  const who = context === "preflight" ? "This model" : `Model '${args.model}' (${caps.label})`;

  const transparent = models.filter(model => IMAGE_MODEL_CAPABILITIES[model].supportsTransparentBackground);
  const transparencyHint = !transparent.length
    ? "This server supports opaque output only. If transparency is required, use another workflow."
    : "Keep this model only if opaque JPEG is acceptable. For transparency, recheck all constraints with OpenAI and PNG or WebP.";
  // Check transparency first. A model switch that loses alpha is not a fix.
  if (args.transparentBackground && !transparent.length) {
    yield { message: `${who} does not support transparent_background.`, next_step: transparencyHint };
  } else if (args.transparentBackground) {
    const { resolution, aspectRatio } = args;
    const conflicts = [];
    if (resolution && !transparent.some(model => IMAGE_MODEL_CAPABILITIES[model].resolutions.includes(resolution))) {
      conflicts.push(`resolution '${resolution}'`);
    }
    if (aspectRatio && !transparent.some(model => IMAGE_MODEL_CAPABILITIES[model].aspectRatios.includes(aspectRatio))) {
      conflicts.push(`aspect_ratio '${aspectRatio}'`);
    }
    if (conflicts.length) {
      yield {
        message: `No supported model combines transparent_background=true with ${conflicts.join(" and ")}.`,
        next_step: "Confirm which requirement can change. Transparent output requires OpenAI and PNG or WebP. Choose 1K or 2K and a supported ratio such as 1:1 or 16:9. If all requirements are mandatory, use another workflow.",
      };
    }
    if (args.temperature !== undefined && !transparent.some(model => IMAGE_MODEL_CAPABILITIES[model].supportsTemperature)) {
      yield {
        message: "No supported model combines transparent_background=true with temperature.",
        next_step: "Omit temperature only if optional.",
      };
    }
    if (!caps.supportsTransparentBackground) {
      yield {
        message: `${who} does not support transparent_background.`,
        next_step: transparencyHint,
      };
    }
  }

  if (args.resolution !== undefined && !caps.resolutions.includes(args.resolution)) {
    yield {
      message: `${who} does not support resolution '${args.resolution}'. Supported resolutions: ${caps.resolutions.join(", ")}.`,
      next_step: "Choose a supported resolution if acceptable.",
    };
  }

  if (args.aspectRatio && !caps.aspectRatios.includes(args.aspectRatio)) {
    yield {
      message: `${who} does not support aspect ratio '${args.aspectRatio}'. Supported aspect ratios: ${caps.aspectRatios.join(", ")}.`,
      next_step: "Choose a supported aspect ratio if acceptable.",
    };
  }

  // OpenAI derives the pixel size from the aspect ratio; without one it sends
  // size: "auto" and the resolution could not be applied, so say so instead.
  if (
    caps.provider === "openai" &&
    args.aspectRatio === undefined &&
    args.resolution !== undefined
  ) {
    yield {
      message: `${who} cannot apply resolution '${args.resolution}' when aspect_ratio is 'auto' because the provider chooses the output size.`,
      next_step: context === "preflight"
        ? "For a supported resolution, set aspect_ratio to 'match_input' or an explicit ratio. Otherwise omit resolution."
        : "To keep resolution, set aspect_ratio to 'match_input' for the nearest supported shape or choose an explicit ratio. To let the model choose the size, omit resolution.",
    };
  }

  if (args.outputFormat !== undefined && !caps.outputFormats.includes(args.outputFormat)) {
    yield {
      message: `${who} does not support output_format '${args.outputFormat}'.`,
      next_step: `This model can only use ${caps.outputFormats.join(", ")}.`,
    };
  }

  if (args.quality !== undefined && !caps.qualities.includes(args.quality)) {
    if (caps.qualities.length === 0) {
      const hasQuality = models.some(model => IMAGE_MODEL_CAPABILITIES[model].qualities.length);
      yield {
        message: `${who} does not accept 'quality'${hasQuality ? "; it is an OpenAI-only option" : ""}.`,
        next_step: "Omit quality only if optional.",
      };
    } else {
      yield { message: `${who} does not support quality '${args.quality}'.`, next_step: `Choose one of these qualities: ${caps.qualities.join(", ")}.` };
    }
  }

  if (args.complexity !== undefined && !caps.complexities.includes(args.complexity)) {
    yield {
      message: `${who} does not accept 'complexity'.`,
      next_step: "Omit complexity only if optional.",
    };
  }

  if (args.temperature !== undefined && !caps.supportsTemperature) {
    const hasTemperature = models.some(model => IMAGE_MODEL_CAPABILITIES[model].supportsTemperature);
    yield {
      message: `${who} does not accept 'temperature'${hasTemperature ? "; it is a Gemini-only option" : ""}.`,
      next_step: "Omit temperature only if optional.",
    };
  }

  if (args.transparentBackground && transparent.length && args.outputFormat === "jpeg") {
    const pathHint = context === "paid" ? " and use a matching output_path" : "";
    yield {
      message: "transparent_background requires output_format 'png' or 'webp' (JPEG has no alpha channel).",
      next_step: !caps.supportsTransparentBackground
        ? transparencyHint
        : `For a transparent still image, set output_format to 'png' or 'webp'${pathHint}. Omit transparent_background only if an opaque result is acceptable.`,
    };
  }

  if (args.inputImageCount !== undefined && args.inputImageCount > caps.maxInputImages) {
    const message = `${who} accepts at most ${caps.maxInputImages} input images; ${args.inputImageCount} were given.`;
    yield { message, next_step: `Confirm whether input_count can be reduced to ${caps.maxInputImages} or fewer.` };
  }
}

/**
 * Pure validation helper for one loaded input image. The MIME type is only
 * known once the image has been read, so this runs per image in the edit tool
 * rather than in `getUnsupportedModelOption`.
 */
export function getUnsupportedInputImage(args: {
  model: ImageModel;
  mimeType: string;
  path: string;
}): Pick<ToolIssue, "message" | "next_step"> | null {
  const caps = IMAGE_MODEL_CAPABILITIES[args.model];
  if (caps.inputMimeTypes.includes(args.mimeType)) {
    return null;
  }

  const supported = caps.inputMimeTypes.map((mime) => mime.replace("image/", "")).join(", ");
  return { message: `Model '${args.model}' (${caps.label}) does not accept ${args.mimeType} input ('${args.path}'). Supported input formats: ${supported}.`, next_step: "Convert the image." };
}

/**
 * The aspect ratio `model` supports that is closest to a width x height shape,
 * by the smallest |ln(shape / ratio)|, so 2:1 and 1:2 are equally far from 1:1.
 * An exact tie goes to the ratio the model lists first, which is the earlier
 * one in ASPECT_RATIOS (the epsilon absorbs floating-point noise in the logs).
 */
export function nearestAspectRatio(model: ImageModel, width: number, height: number): AspectRatio {
  const supported = IMAGE_MODEL_CAPABILITIES[model].aspectRatios;
  const distance = (ratio: AspectRatio) => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs(Math.log(width / height / (w / h)));
  };
  let best = supported[0];
  for (const ratio of supported) {
    if (distance(ratio) < distance(best) - 1e-12) best = ratio;
  }
  return best;
}
