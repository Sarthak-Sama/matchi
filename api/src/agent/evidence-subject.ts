import type { Evidence } from "@tokyo/shared";

import { omit } from "../lib/omit.js";

const UNSAID = ["id", "strength", "quote", "source", "answersQuestion"] as const;

// A judged home carries all its numbers, which the model never needs: its id says enough.
export function evidenceSubject(item: Evidence) {
  switch (item.type) {
    case "choose_home":
      return { type: item.type, chosen: item.chosen.house, over: item.over.map((h) => h.house) };
    case "reject_home":
      return { type: item.type, home: item.home.house, reason: item.reason ?? null };
    case "pick_style":
      return { type: item.type, photos_liked: item.chosen.length };
    default:
      return omit(item, UNSAID);
  }
}
