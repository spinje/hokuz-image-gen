#!/usr/bin/env node
/**
 * An MCP server for generating and editing images with Google's Nano Banana
 * (Gemini) image models and OpenAI's GPT Image 2.6 models.
 *
 * Tools:
 * - hokuz_generate_image: Generate images from text prompts
 * - hokuz_preflight_image: Check settings and estimate output cost locally
 * - hokuz_edit_image: Edit existing images using text instructions
 *
 * Environment Variables:
 * - GEMINI_API_KEY (preferred) or GOOGLE_API_KEY: Google AI Studio API key
 * - OPENAI_API_KEY: OpenAI API key
 * - HOKUZ_PROVIDERS: auto (default), gemini, openai or both separated by a comma
 * - HOKUZ_DEFAULT_MODEL: an enabled model ID
 *
 * Usage:
 * - Local (stdio): node dist/index.js
 * - Get API keys at https://aistudio.google.com/ and https://platform.openai.com/
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { enabledProviders, providerLabel } from "./providers/index.js";
import { resolveProviderSelection } from "./services/provider-selection.js";
import { createServer } from "./server.js";
import { SERVER_NAME, SERVER_VERSION } from "./package-info.js";
import { ENV_VARS } from "./constants.js";

/**
 * Main entry point - runs the server with stdio transport
 */
async function main(): Promise<void> {
  const selection = resolveProviderSelection(
    enabledProviders(), process.env[ENV_VARS.providers], process.env[ENV_VARS.defaultModel]
  );
  const server = createServer(selection);

  // Create stdio transport for local communication
  const transport = new StdioServerTransport();

  // Connect and start serving
  await server.connect(transport);

  // Log to stderr (stdout is reserved for MCP protocol)
  console.error(`${SERVER_NAME} v${SERVER_VERSION} running via stdio`);
  console.error(
    `Providers enabled: ${selection.providers.map(providerLabel).join(", ")}`
  );
  console.error(`Default model: ${selection.defaultModel}`);
  console.error("Tools available:");
  console.error("  - hokuz_preflight_image: Check settings and estimate output cost locally");
  console.error("  - hokuz_generate_image: Generate images from text prompts");
  console.error("  - hokuz_edit_image: Edit images using text instructions");
}

// Run the server
main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
