/**
 * Zod output schema shared by both image tools. They return the same shape:
 * the files written, delivery status, optional description/usage and recovery issue.
 */

import { z } from "zod";
import { COMPLEXITIES, QUALITIES } from "../constants.js";
import type { ProviderSelection } from "../services/provider-selection.js";
import { enabledFields } from "./model-options.js";
import { ErrorType } from "../types.js";

const AlphaSchema = z.object({
  has_channel: z.boolean().describe("Whether the original decoded image has an alpha channel; a channel alone does not prove transparency"),
  min: z.number().int().min(0).max(255).describe("Minimum original 8-bit alpha; 0 is fully transparent, 255 fully opaque. 255 when there is no alpha channel"),
  max: z.number().int().min(0).max(255).describe("Maximum original 8-bit alpha; 0 is fully transparent, 255 fully opaque. 255 when there is no alpha channel"),
});

const TransparencySchema = z.union([
  AlphaSchema.extend({ status: z.enum(["opaque", "invisible", "nonopaque_visible"]) }),
  z.object({ status: z.literal("unavailable"), reason: z.string() }),
]);

export function providerSettings({ openai, gemini }: ProviderSelection) {
  return {
    ...enabledFields(openai, {
      quality: z.enum(QUALITIES).optional().describe("OpenAI rendering detail, including the default when omitted"),
      complexity: z.enum(COMPLEXITIES).optional().describe("OpenAI planning effort, including high when omitted"),
      transparent_background: z.boolean().optional().describe("Whether a transparent background was requested on OpenAI"),
    }),
    ...enabledFields(gemini, {
      temperature: z.number().optional().describe("Gemini temperature, including the default when omitted"),
    }),
  };
}

/**
 * Output schema for hokuz_generate_image and hokuz_edit_image
 */
export function imageToolOutputSchema(selection: ProviderSelection) {
  const { openai, gemini } = selection;
  const source = [
    gemini && "measured from the file on Gemini",
    openai && "reported by the provider on OpenAI",
  ].filter(Boolean).join(", ");
  const costBases = (["tokens", "per_image"] as const).filter(basis => basis === "tokens" ? openai : gemini);
  return z.strictObject({
    status: z.enum(["complete", "partial", "failed"]).describe(
      "Delivery outcome: complete means all requested images were saved; partial means some were saved; failed means none were saved. A failed delivery does not mean generation never happened."
    ),
    images: z
      .array(
        z.strictObject({
          ...enabledFields(openai, { transparency: TransparencySchema.optional().describe(
            "Only when transparency was requested. Original alpha before resizing. Opaque means no transparency. Invisible means no visible pixels. " +
            "nonopaque_visible means min below 255 and max above 0. Only min 0 proves any pixel is fully transparent. Inspect edges visually."
          ) }),
          preview: z.object({
            content_index: z.number().int().min(0).describe("Zero-based index of this image's derived JPEG block in content"),
            width: z.number().int().positive().max(1024).describe("Derived preview width in pixels, not the saved image width"),
            height: z.number().int().positive().max(512).describe("Derived preview height in pixels, not the saved image height"),
            background: z.enum(["original", "white_and_navy"]).describe("original: opaque image; white_and_navy: the same image composited on white left and navy right"),
            alpha: AlphaSchema.describe("Alpha measurements before resizing/compositing; not a clean-cutout or preservation guarantee"),
          }).optional().describe("Present only when include_preview produced an inline derived JPEG; the saved original remains authoritative"),
          preview_warning: z.string().optional().describe("Requested preview unavailable; the original was saved successfully. Inspect that file rather than repeating the paid image request"),
          path: z.string().describe("File path where the image was saved; authoritative, and different from output_path when a -2, -3 suffix was needed"),
          format: z.enum(selection.outputFormats).describe("Image format"),
          width: z
            .number()
            .optional()
            .describe(`Delivered width in pixels (${source}); can differ from the requested aspect ratio by a few percent`),
          height: z
            .number()
            .optional()
            .describe(`Delivered height in pixels (${source}); can differ from the requested aspect ratio by a few percent`),
          aspect_error_pct: z
            .number()
            .optional()
            .describe("Delivered aspect ratio versus the target in settings.aspect_ratio, signed percent to two decimals. Negative means narrower. Present for a known target and delivered dimensions. For match_input, zero means the target was met to this precision. Use input_aspect_change_pct to compare with the original."),
          input_aspect_change_pct: z.number().optional().describe(
            "Only for match_input with known delivered dimensions. Change in width/height ratio from the first displayed input to this saved image, as a percentage rounded to two decimals. Negative is narrower, positive wider. Zero may hide a small rounding difference."
          ),
        })
      )
      .describe("The images written to disk, in order"),
    settings: z
      .strictObject({
        model: z.enum(selection.models).describe("Model this call's requests were built for"),
        aspect_ratio: z
          .enum(["auto", ...selection.aspectRatios])
          .describe("The requested target ratio, or auto (edit); for an edit with match_input, the ratio chosen for the first input. A request, not a measurement: images[].width/height are the delivered size"),
        matched_input_size: z
          .string()
          .regex(/^\d+x\d+$/)
          .optional()
          .describe("Edit with aspect_ratio match_input only: the first input image's displayed pixel size (WxH) that aspect_ratio was chosen from"),
        match_error_pct: z
          .number()
          .optional()
          .describe("Edit with aspect_ratio match_input only: how far the first input's displayed ratio is from the aspect_ratio chosen for it, in percent, signed, 2 decimals, like images[].aspect_error_pct: negative means the input is narrower (taller) than that ratio. Large when the model supports no ratio near the input's shape. Crop or pad the input when the shape must be kept"),
        resolution: z
          .enum(selection.resolutions)
          .optional()
          .describe(openai ? "Requested resolution. Absent for OpenAI auto edits." : "Requested resolution."),
        expected_size: z
          .string()
          .regex(/^\d+x\d+$/)
          .optional()
          .describe([
            "Expected pixels (WxH). Absent for auto edits.",
            openai && "OpenAI uses the exact requested size.",
            gemini && "Gemini predicts from Flash measurements at 1K, doubled at 2K. No prediction for 0.5K or 4K.",
            "Check images[].width and height for the delivered size.",
          ].filter(Boolean).join(" ")),
        output_format: z.enum(selection.outputFormats).describe("Format requested and saved"),
        ...providerSettings(selection),
      })
      .optional()
      .describe("The settings this call's provider requests were built with, including provider defaults for options the call omitted; cite these rather than the call's arguments. Present whenever generation started, even if no request completed; absent when the call was rejected before that"),
    description: z
      .string()
      .optional()
      .describe("Model response text, when present, including responses that contained no image"),
    usage: z
      .strictObject({
        input_tokens: z
          .number()
          .optional()
          .describe(
            "Prompt and input-image tokens, summed over the requests that reported them. Absent when no request's response carried a token count, which says nothing about how many were used."
          ),
        output_tokens: z
          .number()
          .optional()
          .describe("Output tokens reported by the provider, summed across responses that reported them"),
        estimated_cost_usd: z
          .number()
          .describe(
            "The total for the requests_reported requests, not the price of one image. Estimated, never billed. Read cost_basis before relating it to the token counts."
          ),
        cost_basis: z.enum(costBases).describe([
          openai && "'tokens' uses reported token counts and OpenAI prices.",
          gemini && "'per_image' uses the published Gemini price for the model and resolution. Reported tokens do not determine this cost. Input and text costs are excluded.",
        ].filter(Boolean).join(" ")),
        requests_completed: z
          .number()
          .describe(
            "Provider requests that returned a completed response, including responses without usable images or whose images could not be saved. Request failures are excluded."
          ),
        requests_reported: z
          .number()
          .describe(
            "How many completed responses estimated_cost_usd covers. Lower than requests_completed means it is a partial view of the call, not its whole cost. Unreported charges may apply, including for failed or interrupted requests. The token counts have their own scope: each is summed only over the requests that reported it, which can be fewer still."
          ),
      })
      .optional()
      .describe("Token usage and an estimated cost for the requests that reported them"),
    issue: z.object({
      code: z.enum(ErrorType).describe("Failure category; read message and next_step for the specific outcome and recovery"),
      message: z.string().describe("What prevented completion, including any uncertainty about generation"),
      next_step: z.string().describe("What to do next; preserve saved results and request only missing images if another attempt is appropriate"),
    }).optional().describe("Present for partial or failed delivery; absent when complete"),
  });
}

export type ImageToolOutput = z.infer<ReturnType<typeof imageToolOutputSchema>>;
