/**
 * MCP server construction.
 *
 * Kept separate from index.ts so tests can build a server and drive it over an
 * in-memory transport without triggering the stdio startup in main().
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGenerateImageTool } from "./tools/generate-image.js";
import { registerEditImageTool } from "./tools/edit-image.js";
import { SERVER_NAME, SERVER_VERSION } from "./package-info.js";

/**
 * Shown by clients before any tool schema is loaded (Claude Code defers MCP
 * tools behind a search), so it says what a caller must know before preparing
 * inputs. Same character budget as the descriptions (CLAUDE.md gotcha 8).
 */
const INSTRUCTIONS = "Use hokuz_generate_image for a text prompt and hokuz_edit_image for changes or compositions using reference images. " +
  "Load the tool schema first. Pass public HTTP(S) image URLs directly in image_paths and do not download them first. " +
  "These tools save local still images. Use another tool for SVG or GIF output. Gemini accepts GIF input. Confirm any change of deliverable before spending money. " +
  "Each image is a separate paid request. Check status and report every saved images[].path. Use the delivered width and height " +
  "for actual dimensions and settings for the requested model and options. For partial or failed results, read issue.next_step. " +
  "Keep saved files and never automatically repeat a request whose completion is uncertain.";

/**
 * Create and configure the MCP server with all tools registered.
 */
export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS }
  );

  registerGenerateImageTool(server);
  registerEditImageTool(server);

  return server;
}
