import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { PreflightOutput } from "../schemas/preflight.js";
import { expect, it } from "vitest";

const args = ["--import", "tsx", "src/index.ts"];

it("stops before opening stdio on invalid configuration and keeps keys private", () => {
  for (const [env, expected] of [
    [{ OPENAI_API_KEY: "   " }, "No provider API key"],
    [{ OPENAI_API_KEY: "test-secret", HOKUZ_PROVIDERS: "gemini" }, "GEMINI_API_KEY"],
    [{ OPENAI_API_KEY: "test-secret", HOKUZ_DEFAULT_MODEL: "gemini-3-pro-image" }, "HOKUZ_DEFAULT_MODEL"],
  ] as const) {
    const child = spawnSync(process.execPath, args, { env: { PATH: process.env.PATH, ...env }, encoding: "utf8", timeout: 5000 });
    expect(child.status).toBe(1);
    expect(child.stdout).toBe("");
    expect(child.stderr).toContain(expected);
    expect(child.stderr).not.toContain("test-secret");
  }
}, 20_000);

it.each([
  [{ OPENAI_API_KEY: "test-key", GEMINI_API_KEY: " ", GOOGLE_API_KEY: " " }, "gpt-image-2.6-flare", 2],
  [{ GEMINI_API_KEY: "  ", GOOGLE_API_KEY: "test-key" }, "gemini-3.1-flash-image", 3],
  [{ OPENAI_API_KEY: "test-key", GEMINI_API_KEY: "test-key", HOKUZ_PROVIDERS: "openai", HOKUZ_DEFAULT_MODEL: "gpt-image-2.6-sunburst" }, "gpt-image-2.6-sunburst", 2],
] as const)("resolves startup settings through stdio %o", async (env, model, count) => {
  const client = new Client({ name: "startup-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args, env: { ...env }, stderr: "pipe" });
  let banner = "";
  transport.stderr?.on("data", chunk => { banner += chunk; });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const generate = tools.find(t => t.name === "hokuz_generate_image")!;
    expect(generate.inputSchema.properties?.model).toMatchObject({ default: model });
    const check = await client.callTool({ name: "hokuz_preflight_image", arguments: { operation: "generate", compare_models: true } });
    expect((check.structuredContent as PreflightOutput).results).toHaveLength(count);
    expect(client.getInstructions()).toContain(model);
    expect(banner).toContain(`Default model: ${model}`);
    expect(banner).not.toContain("test-key");
  } finally { await client.close(); }
}, 10_000);
