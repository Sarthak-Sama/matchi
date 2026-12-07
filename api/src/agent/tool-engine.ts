import type { Recommendation } from "@tokyo/shared";
import { z } from "zod";

import {
  formatBelief,
  formatComparison,
  formatRecommendation,
  formatRelax,
  formatWhyNot,
} from "./tool-format.js";
import { fail, ok } from "./tool-types.js";
import type { ToolDef } from "./tool-types.js";
import { loadShortlistFacts } from "./transit-facts.js";

const AreaIdSchema = z.string().min(1).max(100);

const RemoveEvidenceInputSchema = z.object({ id: z.string().min(1) }).strict();

export const removeEvidence: ToolDef<typeof RemoveEvidenceInputSchema> = {
  name: "remove_evidence",
  description: "Remove one evidence item by id; the belief is replayed without it.",
  schema: RemoveEvidenceInputSchema,
  run({ id }, ctx) {
    const engine = ctx.session.engine;
    if (!engine.snapshot().evidence.some((e) => e.id === id)) {
      return fail("unknown_evidence_id", `No evidence item "${id}" in this session.`);
    }
    engine.removeEvidence(id);
    return ok({ removed: id, belief: formatBelief(engine.beliefSummary()) });
  },
};

const RecommendInputSchema = z.object({ k: z.number().int().min(1).max(10).optional() }).strict();

export const recommend: ToolDef<typeof RecommendInputSchema> = {
  name: "recommend",
  description:
    "The shortlist with each area's chance of being best, regret, role, yen breakdown and confidence; value at " +
    "risk; should_stop; next_question; excluded counts. The only source of rankings.",
  schema: RecommendInputSchema,
  async run({ k }, ctx) {
    let rec: Recommendation;
    try {
      rec = ctx.session.engine.recommend(k);
    } catch (err) {
      return fail(
        "profile_incomplete",
        err instanceof Error ? err.message : "No recommendation is possible yet.",
      );
    }
    const anchors = ctx.session.engine.snapshot().profile.anchors;
    const facts = await loadShortlistFacts(
      ctx,
      anchors,
      rec.shortlist.map((item) => item.localityId),
    );
    return ok(formatRecommendation(rec, ctx, facts));
  },
};

const WhyNotInputSchema = z.object({ area_id: AreaIdSchema }).strict();

export const whyNot: ToolDef<typeof WhyNotInputSchema> = {
  name: "why_not",
  description: "Explain why an area is not the top pick.",
  schema: WhyNotInputSchema,
  run({ area_id }, ctx) {
    if (!ctx.features.areaIndex.has(area_id))
      return fail("unknown_area", `Unknown area "${area_id}"; use lookup.`);
    return ok(formatWhyNot(ctx.session.engine.whyNot(area_id), ctx));
  },
};

const RelaxInputSchema = z.object({}).strict();

export const relax: ToolDef<typeof RelaxInputSchema> = {
  name: "relax",
  description: "Per firm limit and step, how many areas and how much value relaxing it would gain.",
  schema: RelaxInputSchema,
  run(_input, ctx) {
    return ok({ options: formatRelax(ctx.session.engine.relax()) });
  },
};

const CompareInputSchema = z.object({ a: AreaIdSchema, b: AreaIdSchema }).strict();

export const compare: ToolDef<typeof CompareInputSchema> = {
  name: "compare",
  description:
    "Term-by-term yen difference between two areas and the chance the first beats the second.",
  schema: CompareInputSchema,
  run({ a, b }, ctx) {
    for (const id of [a, b]) {
      if (!ctx.features.areaIndex.has(id))
        return fail("unknown_area", `Unknown area "${id}"; use lookup.`);
    }
    if (a === b) return fail("same_area", "Compare needs two different areas.");
    return ok(formatComparison(ctx.session.engine.compare(a, b), ctx));
  },
};
