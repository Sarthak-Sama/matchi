import type { HuntBrief } from "../contracts/hunt.js";

export function agentMessage(
  brief: HuntBrief,
  links: readonly string[] = [],
): { ja: string; en: string } {
  void [brief, links];
  return { ja: "", en: "" };
}
