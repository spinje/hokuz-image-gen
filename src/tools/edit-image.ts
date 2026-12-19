/**
 * Edit Image Tool Implementation
 *
 * Edits existing images using text prompts with either Google's Nano Banana
 * models (Gemini Interactions API) or OpenAI's GPT Image 2.6 models, selected
 * with the `model` parameter. Supports style transfer, image modification, and
 * multi-image composition.
 */

import type { ProviderSelection } from "../services/provider-selection.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { editImageInputSchema } from "../schemas/edit.js";
import { imageToolOutputSchema } from "../schemas/output.js";
import { editImage, validateGenerationConfig, requireProviderKey } from "../providers/index.js";
import { acquireImageOperation, throwIfImageCancelled } from "../services/image-operation.js";
import {
  inferOutputFormatFromPath,
  loadInputImage,
  preflightOutputPath,
} from "../services/file-utils.js";
import { ErrorType, ToolError, type GenerationConfig, type InputImage } from "../types.js";
import {
  IMAGE_TOOL_ANNOTATIONS,
  modelGuide,
  imageToolError,
  runImageTool,
} from "./image-tool.js";
import { withSupportedRatio } from "../services/image-settings.js";
import { DEFAULTS, LIMITS, nearestAspectRatio } from "../constants.js";
import { displayedPixelSize, type PixelSize } from "../services/image-size.js";

/**
 * Tool description for LLM discoverability
 */
function toolDescription(selection: ProviderSelection): string {
  const ratioRule = selection.openai
    ? 'For OpenAI with resolution, set aspect_ratio="match_input" or an explicit ratio. '
    : "";
  return `Edit or combine reference images. Saves still images locally. For SVG or GIF output, use another tool.

- Edits may change other details. No mask. Name what to change and preserve, then inspect the file before claiming visual success.
- ${ratioRule}Compare delivered shape with the first input using images[].input_aspect_change_pct for match_input.
- Check status, keep saved images[].path and read issue.next_step on partial or failed results. Never retry uncertain work automatically.
- Unsupported options and missing keys fail before inputs load. SERVER_BUSY means no request was sent. Wait for the active call to finish.

${modelGuide(selection)}`;
}

/**
 * The displayed size of the first input, which match_input shapes the output
 * to. Read from header bytes already in memory; no provider request has been
 * made when this throws.
 */
function firstInputSize(image: InputImage, source: string): PixelSize {
  const size = displayedPixelSize(Buffer.from(image.data, "base64"));
  if (size) return size;
  const heif = image.mimeType === "image/heic" || image.mimeType === "image/heif";
  throw new ToolError(
    ErrorType.INVALID_IMAGE_PATH,
    heif
      ? `aspect_ratio 'match_input' cannot read the pixel size of the HEIC/HEIF first image '${source}'.`
      : `aspect_ratio 'match_input' could not read the pixel size of the first image '${source}': its header is not a readable JPEG, PNG, WebP or GIF.`,
    "Pass an explicit aspect_ratio, or convert the first image to JPEG/PNG/WebP."
  );
}

/**
 * Register the edit_image tool with the MCP server
 */
export function registerEditImageTool(server: McpServer, selection: ProviderSelection): void {
  server.registerTool(
    "hokuz_edit_image",
    {
      title: "Edit Image",
      description: toolDescription(selection),
      inputSchema: editImageInputSchema(selection),
      outputSchema: imageToolOutputSchema(selection),
      annotations: IMAGE_TOOL_ANNOTATIONS,
    },
    async (params, { signal }) => {
      let release: (() => void) | undefined;
      let pipelineStarted = false;
      try {
        // The SDK has already applied the schema's .default() values; these fallbacks
        // are defence in depth only. Optionality is decided by .default() in the schema.
        const model = params.model ?? selection.defaultModel;
        const aspectRatioParam = params.aspect_ratio ?? "auto";
        const matchInput = aspectRatioParam === "match_input";
        // Explicit output_format wins; otherwise the output_path's extension
        // picks the format, so 'logo.png' on a Gemini model is rejected below
        // rather than saved as a JPEG named logo.jpg.
        const outputFormat =
          params.output_format ??
          inferOutputFormatFromPath(params.output_path) ??
          DEFAULTS.outputFormat;

        // Provider-specific options carry no schema default and are passed
        // through as given: the provider that owns the option applies its own
        // default, so an option the caller did not ask for stays undefined.
        let config: GenerationConfig = {
          model,
          // "auto" -> undefined: the provider decides the ratio/size.
          // "match_input" is resolved once the first image is loaded.
          aspectRatio: aspectRatioParam === "auto" || matchInput ? undefined : aspectRatioParam,
          // No schema default: OpenAI rejects "auto" plus an explicit resolution,
          // which the handler could not tell from a filled-in default.
          resolution: params.resolution,
          outputFormat,
          temperature: params.temperature,
          quality: params.quality,
          complexity: params.complexity,
          transparentBackground: params.transparent_background,
        };

        // Validate model options before loading images / any API call (fail
        // fast). match_input will resolve to one of the model's own ratios, so
        // any of them stands in for it here: it is an explicit ratio as far as
        // the other rules (OpenAI's resolution rule) are concerned.
        const validation = { prompt: params.prompt, inputImageCount: params.image_paths.length };
        validateGenerationConfig(
          matchInput ? withSupportedRatio(config) : config,
          validation, selection
        );
        throwIfImageCancelled(signal);
        requireProviderKey(model);
        release = acquireImageOperation();
        await preflightOutputPath(params.output_path, params.output_format, model);

        // Load the input images in order; the loader checks each one's type
        // and size against the model before reading it.
        const inputImages: InputImage[] = [];
        let remainingInputBytes = LIMITS.maxTotalInputImageBytes;
        let matchedInput: PixelSize | undefined;
        for (const imagePath of params.image_paths) {
          const image = await loadInputImage(imagePath, model, signal, remainingInputBytes);
          remainingInputBytes -= Buffer.byteLength(image.data, "base64");
          inputImages.push(image);
          if (matchInput && inputImages.length === 1) {
            // Before the remaining inputs load: an unreadable size fails fast.
            matchedInput = firstInputSize(image, imagePath);
            config = { ...config, aspectRatio: nearestAspectRatio(model, matchedInput.width, matchedInput.height) };
            validateGenerationConfig(config, validation, selection);
          }
        }

        pipelineStarted = true;
        return await runImageTool({
          config,
          matchedInput,
          outputPath: params.output_path,
          requestedCount: params.num_images ?? DEFAULTS.numImages,
          includePreview: params.include_preview ?? false,
          signal,
          produce: () => editImage(params.prompt, inputImages, config, signal, selection),
        });
      } catch (error) {
        return imageToolError(error, !pipelineStarted);
      } finally {
        release?.();
      }
    }
  );
}
