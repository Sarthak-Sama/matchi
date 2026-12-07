import type { ModelEvidenceSchema } from "@tokyo/shared";
import type { Engine, Evidence, NextQuestion, Strength } from "@tokyo/shared";
import type { z } from "zod";

import { toPercent } from "./rounding.js";

export type ModelEvidence = z.output<typeof ModelEvidenceSchema>;

export interface PendingState {
  question: NextQuestion | null;
  shown: string[] | null;
}

const NEXT_STRENGTH: Record<Strength, Strength> = {
  weak: "normal",
  normal: "strong",
  strong: "strong",
};

/** Items equal on this key are one statement said twice. Null: the type is never merged. */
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

/** What the person was last asked, and the cards they last saw. Read once, before the batch changes either. */
export function pendingState(engine: Engine): PendingState {
  try {
    const rec = engine.recommend();
    return { question: rec.nextQuestion, shown: rec.shortlist.map((s) => s.localityId) };
  } catch {
    return { question: null, shown: null };
  }
}

/** A conflict question is answered by resolve-conflict, never by an item. */
function answersQuestion(item: ModelEvidence, question: NextQuestion | null): boolean {
  if (question === null) return false;
  switch (question.kind) {
    case "pair":
      return item.type === "prefer_area" && sameSet([item.a, item.b], [question.a, question.b]);
    case "pick_from_shortlist":
      return item.type === "pick_from_set" && sameSet(item.set, question.set);
    case "time_tradeoff":
      return item.type === "time_tradeoff";
    default:
      return false;
  }
}

export function observeItem(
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
  const result = engine.observe(
    existing
      ? { ...existing, strength: NEXT_STRENGTH[existing.strength ?? "normal"] }
      : { ...item, source: "text", answersQuestion: answersQuestion(item, pending.question) },
  );
  if (!result.ok) return { ok: false, type: item.type, error: result.error };
  return {
    ok: true,
    id: result.id,
    type: item.type,
    how_expected_percent: toPercent(result.predictive),
    how_expected_label: "chance the current belief gave this answer",
    surprising: result.surprising,
    conflicts_with: result.conflictsWith ?? null,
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
