import type { AgentStateView, NextQuestion } from "@tokyo/shared";

import { areaById } from "./feature-store.js";
import { homeFallback } from "./home-notes.js";
import { EMPTY_REPLY } from "./reply-repair.js";
import { toPercent } from "./tool-format.js";
import type { ToolContext } from "./tool-types.js";

const PROFILE_QUESTIONS = {
  anchor: "Where will you travel to most often?",
  trips_per_week: "How many days a week do you make that trip?",
  layout: "What layout are you looking for?",
  budget: "What is your monthly budget?",
};

function areaName(ctx: ToolContext, view: AgentStateView, id: string): string | null {
  const item = view.recommendation?.shortlist.find((s) => s.localityId === id);
  if (item) return item.nameEn ?? item.nameJa;
  const area = areaById(ctx.features, id);
  return area ? (area.name_en ?? area.name_ja) : null;
}

function questionSentence(q: NextQuestion, ctx: ToolContext, view: AgentStateView): string | null {
  switch (q.kind) {
    case "profile_fact":
      return PROFILE_QUESTIONS[q.missing];
    case "pair": {
      const a = areaName(ctx, view, q.a);
      const b = areaName(ctx, view, q.b);
      return a !== null && b !== null ? `Which would you prefer, ${a} or ${b}?` : null;
    }
    case "time_tradeoff":
      return `Would you pay ¥${q.yen.toLocaleString("en-US")} more a month to save ${q.minutes} minutes each way?`;
    case "clarify_conflict":
      return null;
    case "pick_from_shortlist": {
      const names = q.set
        .map((id) => areaName(ctx, view, id))
        .filter((n): n is string => n !== null);
      return names.length > 0 ? `Which of these appeals to you most: ${names.join(", ")}?` : null;
    }
  }
}

export function fallbackReply(
  view: AgentStateView,
  ctx: ToolContext,
  turn: { toolResults: readonly unknown[]; message: string },
): { text: string; figures: unknown[] } {
  if (ctx.homes !== undefined && view.mode === "homes") {
    return homeFallback(view, turn.toolResults, turn.message);
  }
  const rec = view.recommendation;
  const top = rec?.shortlist[0];
  const parts: string[] = [];
  const figures: unknown[] = [];
  if (top) {
    const percent = toPercent(top.pBest);
    figures.push({ chance_best_percent: percent });
    parts.push(
      `${top.nameEn ?? top.nameJa} is the strongest match so far, with a ${String(percent)}% chance it's your best fit.`,
    );
  }
  const next = rec?.nextQuestion;
  const question = next ? questionSentence(next, ctx, view) : null;
  if (next?.kind === "time_tradeoff") figures.push({ yen: next.yen, minutes: next.minutes });
  parts.push(question ?? EMPTY_REPLY);
  return { text: parts.join(" "), figures };
}
