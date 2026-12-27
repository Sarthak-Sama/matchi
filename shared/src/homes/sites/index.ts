import type { Site } from "../../contracts/hunt.js";
import { able } from "./able.js";
import { aprilMoon } from "./april-moon.js";
import { begood } from "./begood.js";
import { housecom } from "./housecom.js";
import { modernLivingTokyo } from "./modern-living-tokyo.js";
import { rStore } from "./r-store.js";
import { couri } from "./couri.js";
import { gaijinpot } from "./gaijinpot.js";
import { goodroom } from "./goodroom.js";
import { homesCoJp } from "./homes-co-jp.js";
import { oakhouse } from "./oakhouse.js";
import { socialApartment } from "./social-apartment.js";
import { suumo } from "./suumo.js";
import { ur } from "./ur.js";

// Matchi opens these.
const OPEN: readonly Site[] = [
  oakhouse,
  couri,
  goodroom,
  able,
  housecom,
  rStore,
  begood,
  socialApartment,
  aprilMoon,
  modernLivingTokyo,
];

// The person opens these. Matchi never does.
const CLOSED: readonly Site[] = [suumo, homesCoJp, gaijinpot, ur];

export const SITES: readonly Site[] = [...OPEN, ...CLOSED];

export function siteFor(url: string): Site | null {
  const host = new URL(url).hostname;
  return SITES.find((site) => site.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}
