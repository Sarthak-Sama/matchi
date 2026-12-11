import { ModelEvidenceSchema } from "@tokyo/shared";
import type { Engine, Evidence, NextQuestion, Strength } from "@tokyo/shared";
import { z } from "zod";

import { toPercent } from "./tool-format.js";
import { recommendOrNull } from "./state-view.js";
import { ok } from "./tool-types.js";
import type { ToolDef } from "./tool-types.js";

type ModelEvidence = z.output<typeof ModelEvidenceSchema>;
const NEXT_STRENGTH: Record<Strength, Strength> = {
  weak: "normal",
  normal: "strong",
  strong: "strong",
};

/** Items equal on this key are one statement said twice. null: the type is never merged. */
function mergeKey(e: Evidence): string | null {
  switch (e.type) {
    case "direction":
      return `direction|${e.feature}|${String(e.sign)}`;
    case "magnitude":
      return `magnitude|${e.feature}|${e.tier}`;
    case "no_preference":
      return `no_preference|${e.feature}`;
    case "compare_importance":
      return `compare_importance|${e.more}|${e.less}`;
    case "like_area":
    case "dislike_area":
      return `${e.type}|${e.area}`;
    case "household":
      return `household|${String(e.kids)}|${String(e.pets)}|${String(e.car)}`;
    default:
      return null;
  }
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  new Set(a).size === new Set(b).size && a.every((id) => b.includes(id));

interface PendingState {
  question: NextQuestion | null;
  shown: string[] | null;
}

/** What the person was last asked, and the cards they last saw. Read once, before the batch changes either. */
function pendingState(engine: Engine): PendingState {
  const rec = recommendOrNull(engine);
  if (rec === null) return { question: null, shown: null };
  return { question: rec.nextQuestion, shown: rec.shortlist.map((s) => s.localityId) };
}

/** True when the item is the answer to the question the person was shown. A conflict question is answered by resolve-conflict, never by an item. */
function answersQuestion(item: ModelEvidence, q: NextQuestion | null): boolean {
  if (q === null) return false;
  switch (q.kind) {
    case "pair":
      return item.type === "prefer_area" && sameSet([item.a, item.b], [q.a, q.b]);
    case "pick_from_shortlist":
      return item.type === "pick_from_set" && sameSet(item.set, q.set);
    case "time_tradeoff":
      return item.type === "time_tradeoff";
    default:
      return false;
  }
}

function observeItem(
  engine: Engine,
  original: ModelEvidence,
  pending: PendingState,
): Record<string, unknown> {
  let item = original;
  let shownSet: string[] | undefined;
  // The set must be the cards the person saw, not what the model remembers.
  if (
    item.type === "pick_from_set" &&
    pending.shown &&
    pending.shown.length >= 2 &&
    !sameSet(item.set, pending.shown)
  ) {
    if (!pending.shown.includes(item.chosen)) {
      return {
        ok: false,
        type: item.type,
        error: {
          code: "invalid_evidence",
          message: "chosen must be one of the cards last shown.",
          shown: pending.shown,
        },
      };
    }
    shownSet = pending.shown;
    item = { ...item, set: shownSet };
  }
  const key = mergeKey({ ...item, source: "text" });
  const existing =
    key === null ? undefined : engine.snapshot().evidence.find((e) => mergeKey(e) === key);
  const r = engine.observe(
    existing
      ? { ...existing, strength: NEXT_STRENGTH[existing.strength ?? "normal"] }
      : { ...item, source: "text", answersQuestion: answersQuestion(item, pending.question) },
  );
  if (!r.ok) return { ok: false, type: item.type, error: r.error };
  return {
    ok: true,
    id: r.id,
    type: item.type,
    how_expected_percent: toPercent(r.predictive),
    how_expected_label: "chance the current belief gave this answer",
    surprising: r.surprising,
    conflicts_with: r.conflictsWith ?? null,
    ...(existing
      ? {
          merged_with: existing.id,
          merged_label: "said before: the earlier item was strengthened, none added",
        }
      : {}),
    ...(shownSet
      ? { set_replaced_with: shownSet, set_replaced_label: "the set is the cards last shown" }
      : {}),
  };
}

// The model never sets source: it is stripped by the schema and stamped 'text' in observeItem.
const ObserveInputSchema = z
  .object({ items: z.array(ModelEvidenceSchema).min(1).max(10) })
  .strict();

export const observe: ToolDef<typeof ObserveInputSchema> = {
  name: "observe",
  description:
    "Record what the person values as evidence items. Each item has a type, its fields, a strength " +
    "(weak for hedged remarks, strong only for explicit repeated statements) and the quote it came from. " +
    "Area ids must come from lookup or a tool result. Saying the same thing again strengthens the earlier item " +
    "(merged_with) instead of adding one.",
  schema: ObserveInputSchema,
  run({ items }, ctx) {
    const engine = ctx.session.engine;
    const pending = pendingState(engine);
    const results = items.map((item) => observeItem(engine, item, pending));
    const accepted = results.filter((r) => r["ok"] === true).length;
    return ok({
      items: results,
      accepted,
      rejected: results.length - accepted,
      merged: results.filter((r) => r["merged_with"] !== undefined).length,
    });
  },
};
