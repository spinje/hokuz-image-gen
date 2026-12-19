/**
 * MCP server construction.
 *
 * Kept separate from index.ts so tests can build a server and drive it over an
 * in-memory transport without triggering the stdio startup in main().
 */

import type { ProviderSelection } from "./services/provider-selection.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGenerateImageTool } from "./tools/generate-image.js";
import { registerPreflightImageTool } from "./tools/preflight-image.js";
import { registerEditImageTool } from "./tools/edit-image.js";
import { SERVER_NAME, SERVER_VERSION } from "./package-info.js";

/**
 * Shown by clients before any tool schema is loaded (Claude Code defers MCP
 * tools behind a search), so it says what a caller must know before preparing
 * inputs. Same character budget as the descriptions (CLAUDE.md gotcha 8).
 */
function instructions({ defaultModel, gemini, openai }: ProviderSelection): string {
  return [
    "Use hokuz_generate_image for a text prompt and hokuz_edit_image for changes or compositions using reference images.",
    `The default model is ${defaultModel}. Specify model to pin your choice.`,
    "Use hokuz_preflight_image to check settings or estimate output cost without generating. Set compare_models=true for alternatives.",
    "Skip preflight when the requested paid action is clear and approved. Load the selected tool's schema first.",
    "Pass public HTTP(S) image URLs directly in image_paths and do not download them first.",
    "Generate and edit save local still images. Use another tool for SVG or GIF output.",
    gemini && "Gemini accepts GIF input.",
    !openai && "Output is JPEG only. Transparent output is unavailable.",
    "Confirm any change of deliverable before spending money.",
    gemini && openai && "No model combines transparency with 4K, 0.5K or the extreme ratios 1:4, 4:1, 1:8 and 8:1. Explain conflicts before calling.",
    openai && "Request transparency with transparent_background=true and PNG or WebP. Read images[].transparency for measured alpha or an unavailable reason.",
    "Set include_preview=true for a visual preview. Inspect the original before claiming a visible subject, clean edges or faithful edits.",
    "Each image requested through generate or edit is a separate paid request. Allow budget headroom for inputs and unreported charges.",
    "Check status and report every saved images[].path. For match_input, compare with the original using images[].input_aspect_change_pct.",
    "Use the delivered width and height for actual dimensions and settings for the requested model and options. For partial or failed results, read issue.next_step.",
    "On partial delivery or uncertain completion, stop. Report saved paths, known costs and any billing uncertainty. Wait for explicit approval before another paid attempt.",
  ].filter(Boolean).join(" ");
}

/**
 * Create and configure the MCP server with all tools registered.
 */
export function createServer(selection: ProviderSelection): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: instructions(selection) }
  );

  registerGenerateImageTool(server, selection);
  registerEditImageTool(server, selection);
  registerPreflightImageTool(server, selection);

  return server;
}
