import type { Evidence } from "@tokyo/shared";

import { omit } from "../lib/omit.js";

export function evidenceSubject(item: Evidence) {
  return omit(item, ["id", "strength", "quote", "source", "answersQuestion"]);
}
