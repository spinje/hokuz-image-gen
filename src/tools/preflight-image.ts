import type { ProviderSelection } from "../services/provider-selection.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { preflightInputSchema, preflightOutputSchema, type PreflightOutput } from "../schemas/preflight.js";
import { checkSettings } from "../services/image-preflight.js";
import { ToolError } from "../types.js";

const TOOL_DESCRIPTION = "Check generation or edit settings, expected size and output cost without creating an image. " +
  "Set compare_models=true without model to compare enabled models. Keep every required constraint. " +
  "This local check reads no images, contacts no provider and verifies no credentials. Estimates exclude text and " +
  "reference inputs and cannot guarantee total spend. Use the separate paid tools only when authorized.";

function summary(plan: PreflightOutput): string {
  const lines = [plan.scope, `${plan.operation}, ${plan.requests_per_option} request(s) per option` +
    (plan.input_count ? `, ${plan.input_count} reference(s) each.` : ".")];
  const explanations = new Map<string, string[]>();
  for (const row of plan.results) {
    if (row.status !== "compatible") {
      const explanation = row.status === "incompatible"
        ? `incompatible (${row.issue.code}). ${row.issue.message} ${row.issue.next_step}`
        : `needs dimensions. ${row.next_step}`;
      const models = explanations.get(explanation) ?? [];
      models.push(row.model);
      explanations.set(explanation, models);
    } else {
      const { model, ...settings } = row.settings;
      const options = Object.entries(settings).map(([field, value]) => `${field}=${value}`).join(", ");
      const size = row.expected_size ? `${row.size_basis === "requested_pixels" ? "Requested" : "Predicted"} ${row.expected_size}.` : "Size unknown.";
      const change = row.predicted_aspect_change_pct;
      const match = row.first_input_size ? ` Input ${row.first_input_size}.` +
        (change === undefined ? "" : ` Predicted aspect change ${change > 0 ? "+" : ""}${change}% (positive is wider).`) : "";
      const cost = row.output_only_usd_each === null ? "" : ` Estimated output $${row.output_only_usd_batch} for the batch ($${row.output_only_usd_each} each).`;
      lines.push(`${model} compatible (${options}). ${size}${match}${cost}${row.next_step ? " " + row.next_step : ""}`);
    }
  }
  for (const [explanation, models] of explanations) lines.push(`${models.join(", ")} — ${explanation}`);
  return lines.join("\n");
}

export function registerPreflightImageTool(server: McpServer, selection: ProviderSelection): void {
  server.registerTool("hokuz_preflight_image", {
    title: "Check image settings and cost",
    description: TOOL_DESCRIPTION,
    inputSchema: preflightInputSchema(selection),
    outputSchema: preflightOutputSchema(selection),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, input => {
    try {
      const plan = checkSettings(input, selection);
      return { structuredContent: plan, content: [{ type: "text", text: summary(plan) }] };
    } catch (error) {
      const reason = error instanceof ToolError ? `${error.message} ${error.issue.next_step}`
        : "The settings check failed unexpectedly. Report the problem before proceeding.";
      return { isError: true, content: [{ type: "text", text: `${reason} No images generated.` }] };
    }
  });
}
