import type { Site } from "../../contracts/hunt.js";
import { able } from "./able.js";
import { aprilMoon } from "./april-moon.js";
import { begood } from "./begood.js";
import { housecom } from "./housecom.js";
import { interwhao } from "./interwhao.js";
import { jfPlaza } from "./jf-plaza.js";
import { modernLivingTokyo } from "./modern-living-tokyo.js";
import { rShare } from "./r-share.js";
import { rStore } from "./r-store.js";
import { chintai } from "./chintai.js";
import { tokyoSharehouse } from "./tokyo-sharehouse.js";
import { sampleSite } from "./sample-site.js";
import { couri } from "./couri.js";
import { crossHouse } from "./cross-house.js";
import { fineselect } from "./fineselect.js";
import { gaijinpot } from "./gaijinpot.js";
import { goodroom } from "./goodroom.js";
import { homesCoJp } from "./homes-co-jp.js";
import { oakhouse } from "./oakhouse.js";
import { sharePlace } from "./share-place.js";
import { socialApartment } from "./social-apartment.js";
import { suumo } from "./suumo.js";
import { ur } from "./ur.js";
import { zestshare } from "./zestshare.js";

export { SAMPLE_SITE_URL, sampleSite } from "./sample-site.js";

// Matchi opens these.
const OPEN: readonly Site[] = [
  oakhouse,
  couri,
  goodroom,
  able,
  housecom,
  rStore,
  tokyoSharehouse,
  chintai,
  begood,
  socialApartment,
  aprilMoon,
  modernLivingTokyo,
  crossHouse,
  jfPlaza,
  interwhao,
  zestshare,
  rShare,
  fineselect,
  sharePlace,
];

// The person opens these. Matchi never does.
const CLOSED: readonly Site[] = [suumo, homesCoJp, gaijinpot, ur];

export const SITES: readonly Site[] = [...OPEN, ...CLOSED];

// The sample site too, for the crawl and the store, which know a source by its id.
export const siteById = (id: string): Site | null =>
  [...SITES, sampleSite].find((site) => site.id === id) ?? null;

export function siteFor(url: string): Site | null {
  const host = new URL(url).hostname;
  return SITES.find((site) => site.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}
