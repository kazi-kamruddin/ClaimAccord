import { demonstrateHistoricalExample } from "../lib/historical-showcase.mjs";

export const id = "defence-outcomes";

export async function run(ctx) {
  const { state } = ctx.checkpoint;
  if (!ctx.plan.defence || state.scenarios.S1?.finalStatus !== "SETTLED") {
    throw new Error("Defence outcomes require a settled live claim.");
  }
  const contrast = state.scenarios.S1.automaticApproval === false ? "automatic" : "panel";
  const keys = [contrast, "rejection", "duplicate"];
  for (const key of keys) {
    if (!state.historicalDemonstrations?.[key]?.readOnly) {
      await demonstrateHistoricalExample(ctx, key, { segmentId: id, screenshotPrefix: key });
    }
  }
  return { summary: "Verified historical outcomes (read-only): " + keys.join(", ") };
}
