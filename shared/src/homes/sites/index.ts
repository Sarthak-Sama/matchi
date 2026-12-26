import type { Site } from "../../contracts/hunt.js";

export const SITES: readonly Site[] = [];

export function siteFor(url: string): Site | null {
  const host = new URL(url).hostname;
  return SITES.find((site) => site.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}
