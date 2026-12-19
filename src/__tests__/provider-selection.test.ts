import { describe, expect, it } from "vitest";
import { ASPECT_RATIOS, BASE_ASPECT_RATIOS, IMAGE_MODELS } from "../constants.js";
import { resolveProviderSelection } from "../services/provider-selection.js";
import { connectTestClient, firstText } from "./harness.js";

const both = ["google", "openai"] as const;
const gemini = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image"];
const openai = ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"];

describe("startup selection", () => {
  it("uses registry order regardless of configuration order and honors any enabled default", () => {
    for (const model of IMAGE_MODELS) {
      const selection = resolveProviderSelection(both, " openai, gemini ", model);
      expect(selection.models).toEqual(IMAGE_MODELS);
      expect(selection.defaultModel).toBe(model);
    }
    expect(resolveProviderSelection(both, "openai,gemini").defaultModel).toBe(gemini[0]);
    expect(resolveProviderSelection(["openai"], "auto").defaultModel).toBe(openai[0]);
    expect(resolveProviderSelection(["google"]).models).toEqual(gemini);
  });

  it.each(["", "  ", "openai,", ",gemini", "openai, openai", "auto,gemini", "google", "other"])(
    "rejects malformed HOKUZ_PROVIDERS %j", setting => {
      expect(() => resolveProviderSelection(both, setting)).toThrow(/HOKUZ_PROVIDERS.*auto.*openai.*gemini/);
    }
  );

  it("refuses keyless startup, incomplete requirements and unavailable overrides", () => {
    expect(() => resolveProviderSelection([])).toThrow(/No provider API key/);
    expect(() => resolveProviderSelection(["openai"], "gemini,openai")).toThrow(/GEMINI_API_KEY or GOOGLE_API_KEY/);
    expect(() => resolveProviderSelection(["google"], "openai")).toThrow(/OPENAI_API_KEY/);
    for (const id of ["", "invalid", "gpt-image-2.5-flare", gemini[0]]) {
      expect(() => resolveProviderSelection(both, "openai", id)).toThrow(/HOKUZ_DEFAULT_MODEL.*2.6-flare.*2.6-sunburst/);
    }
  });
});

describe("per-server MCP discovery", () => {
  it("isolates two simultaneous servers across input, output, guidance and comparison rows", async () => {
    const google = await connectTestClient(resolveProviderSelection(both, "gemini"));
    const ai = await connectTestClient(resolveProviderSelection(both, "openai"));
    try {
      for (const { client, models, ratios, formats, resolutions, count, prompt, hidden, visible, price } of [
        { client: google, models: gemini, ratios: ASPECT_RATIOS, formats: ["jpeg"], resolutions: ["0.5K", "1K", "2K", "4K"], count: 14, prompt: 50_000,
          hidden: /openai|gpt-image|flare|sunburst|"quality"|"complexity"|transparent_background|"transparency"|requested_pixels/i,
          visible: "temperature", price: "per_image" },
        { client: ai, models: openai, ratios: BASE_ASPECT_RATIOS, formats: ["jpeg", "png", "webp"], resolutions: ["1K", "2K"], count: 16, prompt: 32_000,
          hidden: /gemini|google|nano banana|flash|temperature|measured_prediction|unmeasured|0\.5K|4K/i,
          visible: "quality", price: "tokens" },
      ]) {
        const { tools } = await client.client.listTools();
        expect(tools).toHaveLength(3);
        const instructions = client.client.getInstructions()!;
        expect(instructions).toContain(models[0]);
        expect(instructions.length).toBeLessThanOrEqual(2048);
        expect(instructions).not.toMatch(hidden);
        for (const tool of tools) {
          expect(tool.description!.length).toBeLessThanOrEqual(2048);
          const props = tool.inputSchema.properties!;
          expect(props.model).toMatchObject({ enum: models });
          expect(props.output_format).toMatchObject({ enum: formats });
          expect(props).toHaveProperty(visible);
          expect(JSON.stringify(tool.outputSchema)).toContain(visible);
          expect(JSON.stringify(tool)).not.toMatch(hidden);
          const menu = tool.name === "hokuz_generate_image" ? ratios : ["auto", "match_input", ...ratios];
          expect(props.aspect_ratio).toMatchObject({ enum: menu });
          const settings = { properties: {
            model: { enum: models }, output_format: { enum: formats }, aspect_ratio: { enum: ["auto", ...ratios] },
            resolution: { enum: resolutions },
          } };
          expect(props.resolution).toMatchObject(settings.properties.resolution);
          if (tool.name === "hokuz_preflight_image") {
            const results = tool.outputSchema!.properties!.results as {
              items: { oneOf: { properties: { settings?: unknown } }[] };
            };
            const compatible = results.items.oneOf.find(row => row.properties.settings);
            expect(compatible?.properties.settings).toMatchObject(settings);
            expect(props.input_count).toMatchObject({ maximum: count });
            expect(props.model).not.toHaveProperty("default");
          } else {
            expect(tool.description).toContain(`Default model: ${models[0]}`);
            expect(props.model).toMatchObject({ default: models[0] });
            expect(props.prompt).toMatchObject({ maxLength: prompt });
            expect(tool.outputSchema?.properties?.usage).toMatchObject({ properties: { cost_basis: { enum: [price] } } });
            if (tool.name === "hokuz_edit_image") expect(props.image_paths).toMatchObject({ maxItems: count });
            expect(tool.outputSchema?.properties?.settings).toMatchObject(settings);
            expect(tool.outputSchema?.properties?.images).toMatchObject({ items: { properties: { format: { enum: formats } } } });
          }
        }
        const result = await client.callTool("hokuz_preflight_image", { operation: "generate", compare_models: true });
        expect(result.structuredContent?.results).toMatchObject(models.map(model => ({ model, status: "compatible" })));
        for (const model of models) expect(firstText(result)).toContain(model);
        expect(JSON.stringify(result)).not.toMatch(hidden);
      }
    } finally {
      await Promise.all([google.close(), ai.close()]);
    }
  });

  it("keeps per-model conflicts in enabled comparisons and rejects a globally unavailable option", async () => {
    const client = await connectTestClient(resolveProviderSelection(both, "gemini", gemini[2]));
    try {
      const plan = await client.callTool("hokuz_preflight_image", { operation: "generate", resolution: "4K", compare_models: true });
      expect(plan.structuredContent?.results).toMatchObject([
        { model: gemini[0], status: "compatible" }, { model: gemini[1], status: "incompatible" },
        { model: gemini[2], status: "compatible" },
      ]);
      for (const args of [{ input_count: 15 }, { output_format: "png" }, { transparent_background: false }]) {
        const invalid = await client.callTool("hokuz_preflight_image", { operation: "edit", ...args });
        expect(invalid.isError).toBe(true);
        expect(firstText(invalid)).toContain(Object.keys(args)[0]);
      }
    } finally { await client.close(); }
  });
});
