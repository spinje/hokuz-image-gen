import { describe, it, expect, beforeEach, vi } from "vitest";
import { ErrorType, type GenerationConfig } from "../../types.js";

const { geminiGenerate, geminiEdit, openaiGenerate, openaiEdit } = vi.hoisted(() => ({
  geminiGenerate: vi.fn(),
  geminiEdit: vi.fn(),
  openaiGenerate: vi.fn(),
  openaiEdit: vi.fn(),
}));

// Only the two request functions are replaced: the real `label` and
// `hasApiKey` stay, so the provider table and enabledProviders are exercised.
vi.mock("../gemini.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../gemini.js")>()),
  generateImage: geminiGenerate,
  editImage: geminiEdit,
}));
vi.mock("../openai.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../openai.js")>()),
  generateImage: openaiGenerate,
  editImage: openaiEdit,
}));

const { resolveProviderSelection } = await import("../../services/provider-selection.js");
const both = resolveProviderSelection(["google", "openai"]);
const { generateImage, editImage, enabledProviders, validateModelOptions } = await import("../index.js");

const response = { images: [{ data: "AAA", mimeType: "image/jpeg" }] };

const geminiConfig: GenerationConfig = {
  model: "gemini-3.1-flash-image",
  aspectRatio: "1:1",
  resolution: "1K",
  outputFormat: "jpeg",
  temperature: 1.0,
};

const openaiConfig: GenerationConfig = {
  model: "gpt-image-2.6-flare",
  aspectRatio: "1:1",
  resolution: "1K",
  outputFormat: "jpeg",
  quality: "medium",
};

beforeEach(() => {
  for (const mock of [geminiGenerate, geminiEdit, openaiGenerate, openaiEdit]) {
    mock.mockReset();
    mock.mockResolvedValue(response);
  }
});

describe("dispatch", () => {
  it("sends a Gemini model to the Gemini provider and nowhere else", async () => {
    const signal = new AbortController().signal;
    await generateImage("p", geminiConfig, signal, both);
    expect(geminiGenerate).toHaveBeenCalledWith("p", geminiConfig, signal);
    expect(openaiGenerate).not.toHaveBeenCalled();
  });

  it("sends an OpenAI model to the OpenAI provider and nowhere else", async () => {
    await generateImage("p", openaiConfig, undefined, both);
    expect(openaiGenerate).toHaveBeenCalledWith("p", openaiConfig, undefined);
    expect(geminiGenerate).not.toHaveBeenCalled();
  });

  it("routes edits by the same registry entry, passing the input images through", async () => {
    const images = [{ data: "BBB", mimeType: "image/png" }];
    const signal = new AbortController().signal;

    await editImage("p", images, openaiConfig, signal, both);
    expect(openaiEdit).toHaveBeenCalledWith("p", images, openaiConfig, signal);
    expect(geminiEdit).not.toHaveBeenCalled();

    await editImage("p", images, geminiConfig, undefined, both);
    expect(geminiEdit).toHaveBeenCalledWith("p", images, geminiConfig, undefined);
  });
});

describe("validation before dispatch", () => {
  it("rejects disabled models for both requests and preflight even with both keys configured", async () => {
    const selection = resolveProviderSelection(["google", "openai"], "openai");
    const unavailable = { issue: expect.objectContaining({
      code: ErrorType.INVALID_MODEL_OPTION,
      next_step: "Choose an enabled model: gpt-image-2.6-flare, gpt-image-2.6-sunburst.",
    }) };
    await expect(generateImage("p", geminiConfig, undefined, selection)).rejects.toMatchObject(unavailable);
    await expect(editImage("p", [], geminiConfig, undefined, selection)).rejects.toMatchObject(unavailable);
    expect(() => validateModelOptions(geminiConfig, undefined, "preflight", selection))
      .toThrow(expect.objectContaining(unavailable));
    for (const mock of [geminiGenerate, geminiEdit, openaiGenerate, openaiEdit]) {
      expect(mock).not.toHaveBeenCalled();
    }
    await generateImage("p", openaiConfig, undefined, selection);
    expect(openaiGenerate).toHaveBeenCalledOnce();
  });

  it("counts multipart line breaks once as CRLF, without rewriting the prompt or counting JSON as multipart", async () => {
    const prefix = "x".repeat(31_998);
    const input = [{ data: "YQ==", mimeType: "image/png" }];
    const prompt = prefix + "\nx";
    await expect(editImage(prompt, input, openaiConfig, undefined, both)).rejects.toMatchObject({
      issue: { message: expect.stringContaining("32,001 characters after counting each edit line break as two characters") },
    });
    expect(openaiEdit).not.toHaveBeenCalled();
    for (const ending of ["\n", "\r", "\r\n"]) {
      await editImage(prefix + ending, input, openaiConfig, undefined, both);
      expect(openaiEdit).toHaveBeenLastCalledWith(prefix + ending, input, openaiConfig, undefined);
    }
    await generateImage(prompt, openaiConfig, undefined, both);
    expect(openaiGenerate).toHaveBeenCalledWith(prompt, openaiConfig, undefined);
    await editImage("x".repeat(49_998) + "\nx", input, geminiConfig, undefined, both);
    expect(geminiEdit).toHaveBeenCalledTimes(1);
  });

  it("enforces the prompt limit even when callers bypass the tools", async () => {
    const prompt = "a".repeat(32_000);
    const invalid = { issue: { code: ErrorType.INVALID_MODEL_OPTION, message: expect.stringContaining("32,001") } };
    await expect(generateImage(prompt + "b", openaiConfig, undefined, both)).rejects.toMatchObject(invalid);
    await expect(editImage(prompt + "b", [], openaiConfig, undefined, both)).rejects.toMatchObject(invalid);
    expect(openaiGenerate).not.toHaveBeenCalled();
    expect(openaiEdit).not.toHaveBeenCalled();
    await generateImage(prompt, openaiConfig, undefined, both);
    await editImage(prompt, [], openaiConfig, undefined, both);
    expect(openaiGenerate).toHaveBeenCalledTimes(1);
    expect(openaiEdit).toHaveBeenCalledTimes(1);
  });

  it("rejects an unsupported resolution without calling any provider", async () => {
    await expect(
      generateImage("p", { ...geminiConfig, model: "gemini-3.1-flash-lite-image", resolution: "2K" }, undefined, both)
    ).rejects.toThrowError(
      expect.objectContaining({ issue: expect.objectContaining({ code: ErrorType.INVALID_MODEL_OPTION }) })
    );
    expect(geminiGenerate).not.toHaveBeenCalled();
  });

});

describe("enabledProviders", () => {
  it("lists only the providers whose key is present", () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "k");
    expect(enabledProviders()).toEqual(["openai"]);

    vi.stubEnv("GOOGLE_API_KEY", "k");
    expect(enabledProviders()).toEqual(["google", "openai"]);

    vi.stubEnv("OPENAI_API_KEY", "");
    expect(enabledProviders()).toEqual(["google"]);

    vi.stubEnv("GOOGLE_API_KEY", "");
    expect(enabledProviders()).toEqual([]);
  });
});
