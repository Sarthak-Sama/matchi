import type { Site } from "../../contracts/hunt.js";
import { gaijinpot } from "./gaijinpot.js";
import { homesCoJp } from "./homes-co-jp.js";
import { suumo } from "./suumo.js";
import { ur } from "./ur.js";

// The person opens these. Matchi never does.
const CLOSED: readonly Site[] = [suumo, homesCoJp, gaijinpot, ur];

export const SITES: readonly Site[] = [...CLOSED];

export function siteFor(url: string): Site | null {
  const host = new URL(url).hostname;
  return SITES.find((site) => site.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}
