import type { Evidence } from "@tokyo/shared";

import { omit } from "../lib/omit.js";

/** What an evidence item is about: everything except its id, wording, strength and server stamps. */
export function evidenceSubject(item: Evidence) {
  return omit(item, ["id", "strength", "quote", "source", "answersQuestion"]);
}
