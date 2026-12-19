import { resolveProviderSelection } from "../services/provider-selection.js";
import { describe, it, expect } from "vitest";
import {
  DEFAULTS,
  GEMINI_PRICE_PER_IMAGE_USD,
  IMAGE_MODELS,
  IMAGE_MODEL_CAPABILITIES,
  getUnsupportedInputImage,
  getUnsupportedModelOption as validateOptions,
  nearestAspectRatio,
  type Quality,
} from "../constants.js";

describe("getUnsupportedModelOption", () => {
  const getUnsupportedModelOption = (args: Parameters<typeof validateOptions>[0]) =>
    validateOptions(args, "paid", IMAGE_MODELS);

  it("limits recovery to active models and gives a path fix for inferred PNG", () => {
    const { models } = resolveProviderSelection(["google"]);
    const model = "gemini-3.1-flash-lite-image";
    expect(validateOptions({ model, resolution: "2K" }, "paid", models)?.next_step)
      .toBe("To keep these settings, choose an enabled model: gemini-3.1-flash-image, gemini-3-pro-image.");
    expect(validateOptions({ model, outputFormat: "png" }, "paid", models)?.next_step)
      .toContain("Use output_format jpeg with a .jpg path.");
    expect(validateOptions({ model, inputImageCount: 15 }, "paid", models)?.next_step).toContain("Reduce the number of references to 14 or fewer.");
    const conflicts = validateOptions({
      model, quality: "medium", complexity: "high", transparentBackground: true,
    }, "preflight", models);
    expect(conflicts?.message).toContain("does not accept 'quality'");
    expect(conflicts?.next_step).toContain("opaque output only");
    expect(JSON.stringify(conflicts)).not.toMatch(/OpenAI|gpt-image/);
  });

  it("offers a local fix when no enabled model accepts temperature", () => {
    const { models, defaultModel } = resolveProviderSelection(["openai"]);
    expect(validateOptions({ model: defaultModel, temperature: 0 }, "paid", models)).toEqual({
      message: "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) does not accept 'temperature'.",
      next_step: expect.stringContaining("Omit temperature."),
    });
  });

  it("rejects a resolution the model does not support and names the supported ones", () => {
    const message = getUnsupportedModelOption({
      model: "gemini-3.1-flash-lite-image",
      resolution: "2K",
      aspectRatio: "1:1",
    });
    expect(`${message?.message} ${message?.next_step}`).toMatch(/does not support resolution '2K'/);
    expect(`${message?.message} ${message?.next_step}`).toMatch(/Supported resolutions: 1K\./);
    expect(`${message?.message} ${message?.next_step}`).toMatch(/choose an enabled model: gemini-3\.1-flash-image, gemini-3-pro-image, gpt-image-2\.6-flare, gpt-image-2\.6-sunburst\.$/);
  });

  it("rejects a resolution outside the OpenAI 1K/2K band", () => {
    const message = getUnsupportedModelOption({
      model: "gpt-image-2.6-flare",
      resolution: "4K",
      aspectRatio: "1:1",
    });
    expect(`${message?.message} ${message?.next_step}`).toMatch(/does not support resolution '4K'/);
    expect(`${message?.message} ${message?.next_step}`).toMatch(/Supported resolutions: 1K, 2K\./);
  });

  it("rejects an extreme aspect ratio on a model without it", () => {
    const message = getUnsupportedModelOption({
      model: "gemini-3-pro-image",
      resolution: "1K",
      aspectRatio: "1:4",
    });
    expect(`${message?.message} ${message?.next_step}`).toMatch(/does not support aspect ratio '1:4'/);
    expect(`${message?.message} ${message?.next_step}`).toMatch(/choose an enabled model: gemini-3\.1-flash-image\.$/);
  });

  it("skips the aspect ratio check when none is given (edit 'auto')", () => {
    // Pro does not support the extreme ratios; with no ratio at all it must still pass.
    expect(
      getUnsupportedModelOption({ model: "gemini-3-pro-image", resolution: "1K" })
    ).toBeNull();
  });

  it("rejects an explicit resolution with edit 'auto' on OpenAI, which derives size from the ratio", () => {
    expect(
      getUnsupportedModelOption({ model: "gpt-image-2.6-flare", resolution: "2K" })
    ).toEqual(
      { message: "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) cannot apply resolution '2K' when aspect_ratio is 'auto' because the provider chooses the output size.", next_step: "To keep these settings, choose an enabled model: gemini-3.1-flash-image, gemini-3-pro-image. To keep this model and resolution, set aspect_ratio to 'match_input' or an explicit ratio." }
    );
    // Gemini applies the resolution whatever the ratio, so the same call is fine there.
    expect(
      getUnsupportedModelOption({ model: "gemini-3.1-flash-image", resolution: "2K" })
    ).toBeNull();
  });

  it("rejects an output format the model cannot produce, naming the models that can", () => {
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "png",
      })
    ).toEqual(
      { message: "Model 'gemini-3.1-flash-image' (Nano Banana 2) does not support output_format 'png'.", next_step: "To keep these settings, choose an enabled model: gpt-image-2.6-flare, gpt-image-2.6-sunburst. If JPEG is acceptable, keep this model and use output_format jpeg with a .jpg path." }
    );
    // The same call on a model that produces all three is fine.
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "png",
      })
    ).toBeNull();
  });

  it("rejects transparent_background on a model without it, naming the models with it", () => {
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "jpeg",
        transparentBackground: true,
      })
    ).toEqual(
      { message: "Model 'gemini-3.1-flash-image' (Nano Banana 2) does not support transparent_background.", next_step: "Confirm which requirement can change. For transparency, use output_format png or webp with a matching output_path. Compatible models after those changes: gpt-image-2.6-flare, gpt-image-2.6-sunburst." }
    );
    // transparent_background: false asks for what every model already does.
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "jpeg",
        transparentBackground: false,
      })
    ).toBeNull();
  });

  it("offers a usable correction when temperature conflicts with transparency", () => {
    const request = { outputFormat: "png", transparentBackground: true } as const;
    for (const model of ["gemini-3.1-flash-image", "gpt-image-2.6-flare"] as const) {
      expect(getUnsupportedModelOption({ ...request, model, temperature: 0 })).toEqual({
        message: "No supported model combines transparent_background=true with temperature.",
        next_step: "Confirm which requirement can change. For transparency, omit temperature. Compatible models after those changes: gpt-image-2.6-flare, gpt-image-2.6-sunburst.",
      });
    }
    expect(getUnsupportedModelOption({ ...request, model: "gpt-image-2.6-flare" })).toBeNull();
  });

  it("rejects transparent_background with jpeg, which has no alpha channel", () => {
    // Live behaviour: the API returns a hard 400 for this combination.
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "jpeg",
        transparentBackground: true,
      })
    ).toEqual(
      { message: "transparent_background requires output_format 'png' or 'webp' (JPEG has no alpha channel).", next_step: "Confirm which requirement can change. For transparency, use output_format png or webp with a matching output_path. Compatible models after those changes: gpt-image-2.6-flare, gpt-image-2.6-sunburst." }
    );
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        outputFormat: "webp",
        transparentBackground: true,
      })
    ).toBeNull();
  });

  it("rejects more input images than the model accepts, naming its limit", () => {
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        inputImageCount: 15,
      })
    ).toEqual(
      { message: "Model 'gemini-3.1-flash-image' (Nano Banana 2) accepts at most 14 input images; 15 were given.", next_step: "To keep these settings, choose an enabled model: gpt-image-2.6-flare, gpt-image-2.6-sunburst." }
    );
    // The limit itself is accepted on both, one below the message above.
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        inputImageCount: 14,
      })
    ).toBeNull();
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        inputImageCount: 16,
      })
    ).toBeNull();
    // 15 is within the OpenAI limit; 17 is beyond every model, so there is no
    // other model to point at.
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        inputImageCount: 15,
      })
    ).toBeNull();
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        inputImageCount: 17,
      })
    ).toEqual(
      { message: "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) accepts at most 16 input images; 17 were given.", next_step: expect.stringContaining("Reduce the number of references to 16 or fewer.") }
    );
  });

  it("rejects a quality outside the model's ladder, naming the supported ones", () => {
    // The enum keeps this out of a real call; the check must still test the
    // list rather than "does this model have any qualities at all".
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        quality: "ultra" as unknown as Quality,
      })
    ).toEqual(
      { message: "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) does not support quality 'ultra'.", next_step: expect.stringContaining("Omit quality.") }
    );
  });

  it("rejects 'quality' on a model that has no quality ladder, naming the alternative", () => {
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        aspectRatio: "1:1",
        quality: "high",
      })
    ).toEqual(
      { message: "Model 'gemini-3.1-flash-image' (Nano Banana 2) does not accept 'quality'; it is an OpenAI-only option.", next_step: "To keep these settings, choose an enabled model: gpt-image-2.6-flare, gpt-image-2.6-sunburst." }
    );
  });

  it("rejects 'temperature' on a model that does not take one, naming the alternative", () => {
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-sunburst",
        resolution: "1K",
        aspectRatio: "1:1",
        temperature: 0.2,
      })
    ).toEqual(
      { message: "Model 'gpt-image-2.6-sunburst' (GPT Image 2.6 Sunburst) does not accept 'temperature'; it is a Gemini-only option.", next_step: "To keep these settings, choose an enabled model: gemini-3.1-flash-image, gemini-3.1-flash-lite-image, gemini-3-pro-image." }
    );
  });

  it("accepts a temperature of 0, which is a real value and not an absent option", () => {
    expect(
      getUnsupportedModelOption({
        model: "gemini-3.1-flash-image",
        resolution: "1K",
        temperature: 0,
      })
    ).toBeNull();
    expect(
      getUnsupportedModelOption({
        model: "gpt-image-2.6-flare",
        resolution: "1K",
        aspectRatio: "1:1",
        temperature: 0,
      })
    ).toMatchObject({ message: expect.stringContaining("does not accept 'temperature'") });
  });

  it("the shipped defaults are a valid call for every model in the registry", () => {
    // Guards against a new model, or a changed DEFAULT, whose default call the
    // server would reject, including defaults applied inside the provider.
    for (const model of IMAGE_MODELS) {
      const caps = IMAGE_MODEL_CAPABILITIES[model];
      expect({
        model,
        message: getUnsupportedModelOption({
          model,
          resolution: DEFAULTS.resolution,
          aspectRatio: DEFAULTS.aspectRatio,
          outputFormat: DEFAULTS.outputFormat,
        }),
      }).toEqual({ model, message: null });
      expect({
        model,
        qualityOk: caps.qualities.length === 0 || caps.qualities.includes(DEFAULTS.quality),
        complexityOk: caps.provider !== "openai" || caps.complexities.includes(DEFAULTS.complexity),
      }).toEqual({ model, qualityOk: true, complexityOk: true });
    }
  });
});

describe("getUnsupportedInputImage", () => {
  it("rejects an input type the model does not accept, naming the ones it does", () => {
    // Live behaviour: OpenAI returns a 400 for GIF before generating anything.
    expect(
      getUnsupportedInputImage({
        model: "gpt-image-2.6-flare",
        mimeType: "image/gif",
        path: "~/pics/loop.gif",
      })
    ).toEqual(
      { message: "Model 'gpt-image-2.6-flare' (GPT Image 2.6 Flare) does not accept image/gif input ('~/pics/loop.gif'). Supported input formats: jpeg, png, webp.", next_step: "Convert the image." }
    );
    // Gemini takes the same file, so it must not be told to switch to Gemini.
    expect(
      getUnsupportedInputImage({
        model: "gemini-3.1-flash-image",
        mimeType: "image/gif",
        path: "~/pics/loop.gif",
      })
    ).toBeNull();
    expect(
      getUnsupportedInputImage({
        model: "gemini-3.1-flash-image",
        mimeType: "image/bmp",
        path: "~/pics/old.bmp",
      })
    ).toEqual(
      { message: "Model 'gemini-3.1-flash-image' (Nano Banana 2) does not accept image/bmp input ('~/pics/old.bmp'). Supported input formats: jpeg, png, webp, gif, heic, heif.", next_step: "Convert the image." }
    );
  });
});

describe("GEMINI_PRICE_PER_IMAGE_USD", () => {
  it("prices exactly the resolutions the Gemini models support, and no other model", () => {
    // The provider looks the price up by model + resolution and reports no
    // usage at all when it misses, so a gap here is a silently costless result;
    // a row for an OpenAI model would be a price nothing bills against.
    const geminiModels = IMAGE_MODELS.filter(
      (model) => IMAGE_MODEL_CAPABILITIES[model].provider === "google"
    );
    expect(Object.keys(GEMINI_PRICE_PER_IMAGE_USD).sort()).toEqual([...geminiModels].sort());

    for (const model of geminiModels) {
      expect({
        model,
        priced: Object.keys(GEMINI_PRICE_PER_IMAGE_USD[model] ?? {}).sort(),
      }).toEqual({
        model,
        priced: [...IMAGE_MODEL_CAPABILITIES[model].resolutions].sort(),
      });
    }
  });
});

describe("nearestAspectRatio", () => {
  it("picks the exact ratio, or the nearest one, in the input's orientation", () => {
    expect(nearestAspectRatio("gemini-3.1-flash-image", 1024, 1024)).toBe("1:1");
    expect(nearestAspectRatio("gemini-3.1-flash-image", 1920, 1080)).toBe("16:9");
    // The input from the usability study: 1.339 is 4:3 (1.333), not 5:4 or 3:2.
    expect(nearestAspectRatio("gpt-image-2.6-flare", 1200, 896)).toBe("4:3");
    // The same shape turned portrait.
    expect(nearestAspectRatio("gpt-image-2.6-flare", 896, 1200)).toBe("3:4");
    // 0.72 sits between 2:3 (0.667) and 3:4 (0.75), nearer 3:4 by log distance.
    expect(nearestAspectRatio("gemini-3.1-flash-lite-image", 720, 1000)).toBe("3:4");
  });

  it("chooses only among the model's own ratios, so the extremes differ by model", () => {
    // 1:7 is nearest 1:8 where it exists; elsewhere the narrowest base portrait ratio.
    expect(nearestAspectRatio("gemini-3.1-flash-image", 100, 700)).toBe("1:8");
    expect(nearestAspectRatio("gemini-3-pro-image", 100, 700)).toBe("9:16");
    expect(nearestAspectRatio("gpt-image-2.6-sunburst", 100, 700)).toBe("9:16");
    expect(nearestAspectRatio("gpt-image-2.6-sunburst", 5000, 400)).toBe("21:9");
    for (const model of IMAGE_MODELS) {
      for (const [w, h] of [[1, 1], [3000, 10], [10, 3000], [1234, 567]]) {
        expect(IMAGE_MODEL_CAPABILITIES[model].aspectRatios).toContain(nearestAspectRatio(model, w, h));
      }
    }
  });

  it("breaks an exact tie toward the ratio listed first in ASPECT_RATIOS", () => {
    // 3:8 (0.375) is exactly a factor of 1.5 from both 9:16 (0.5625) and 1:4 (0.25).
    expect(nearestAspectRatio("gemini-3.1-flash-image", 300, 800)).toBe("9:16");
  });
});
