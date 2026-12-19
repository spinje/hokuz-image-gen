/**
 * Generate Image Tool Implementation
 *
 * Generates images from text prompts using either Google's Nano Banana models
 * (Gemini Interactions API) or OpenAI's GPT Image 2.6 models, selected with
 * the `model` parameter.
 */

import type { ProviderSelection } from "../services/provider-selection.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { generateImageInputSchema } from "../schemas/generate.js";
import { imageToolOutputSchema } from "../schemas/output.js";
import { generateImage, validateGenerationConfig, requireProviderKey } from "../providers/index.js";
import { inferOutputFormatFromPath, preflightOutputPath } from "../services/file-utils.js";
import { acquireImageOperation, throwIfImageCancelled } from "../services/image-operation.js";
import type { GenerationConfig } from "../types.js";
import {
  IMAGE_TOOL_ANNOTATIONS,
  modelGuide,
  imageToolError,
  runImageTool,
} from "./image-tool.js";
import { DEFAULTS } from "../constants.js";

/**
 * Tool description for LLM discoverability
 */
function toolDescription(selection: ProviderSelection): string {
  const example = selection.openai
    ? 'Sticker: model="gpt-image-2.6-flare", transparent_background=true, output_path="~/stickers/logo.png"'
    : 'Poster: model="gemini-3.1-flash-image", aspect_ratio="2:3", output_path="~/poster.jpg"';
  return `Generate still images from text and save them locally. Unsupported model options fail before any provider request. For SVG or GIF, use another tool.

- aspect_ratio is a target. Its field lists sizes per ratio. images[].aspect_error_pct is the drift. Resize or crop for an exact ratio.
- Check status even on success. For partial or failed results, keep images[].path and follow issue.next_step. Never retry automatically.
- SERVER_BUSY means one image call is active. Wait for it to finish. No request was sent.

${modelGuide(selection)}

${example}`;
}

/**
 * Register the generate_image tool with the MCP server
 */
export function registerGenerateImageTool(server: McpServer, selection: ProviderSelection): void {
  server.registerTool(
    "hokuz_generate_image",
    {
      title: "Generate Image",
      description: toolDescription(selection),
      inputSchema: generateImageInputSchema(selection),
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
        const aspectRatio = params.aspect_ratio ?? DEFAULTS.aspectRatio;
        const resolution = params.resolution ?? DEFAULTS.resolution;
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
        const config: GenerationConfig = {
          model,
          aspectRatio,
          resolution,
          outputFormat,
          temperature: params.temperature,
          quality: params.quality,
          complexity: params.complexity,
          transparentBackground: params.transparent_background,
        };

        // Validate model options before any API call (fail fast, no downgrades)
        validateGenerationConfig(config, { prompt: params.prompt }, selection);
        throwIfImageCancelled(signal);
        requireProviderKey(model);
        release = acquireImageOperation();
        await preflightOutputPath(params.output_path, params.output_format, model);

        pipelineStarted = true;
        return await runImageTool({
          config,
          outputPath: params.output_path,
          requestedCount: params.num_images ?? DEFAULTS.numImages,
          includePreview: params.include_preview ?? false,
          signal,
          produce: () => generateImage(params.prompt, config, signal, selection),
        });
      } catch (error) {
        return imageToolError(error, !pipelineStarted);
      } finally {
        release?.();
      }
    }
  );
}
