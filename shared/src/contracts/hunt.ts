import type { FactKey, FactValues, Wish } from "./facts.js";
import type { Fees } from "./fees.js";
import type { HomeKind, Party, Place } from "./homes.js";

export interface Destination {
  label: string;
  stationGroupId?: string;
  point?: { lat: number; lon: number };
  // The station's Japanese name, for the message to an agent.
  nameJa?: string;
}

export interface HuntBrief {
  anchors: { person: number; to: Destination; maxMinutes: number | null }[];
  places: (Place & { nameJa?: string })[];
  party: Party;
  // A month, for everyone together.
  budgetYen: number | null;
  kinds: HomeKind[];
  // Such as 1LDK. A flat must be one of these or roomier.
  layouts?: string[];
  stayMonths: number | null;
  moveInBy: string | null;
  // Most to pay to move in, for everyone together.
  moveInYen?: number | null;
  wishes: Wish[];
  // In the person's own words: no fact covers them.
  openWishes?: string[];
  style: string[];
  // Five-digit city codes, filled by wardsFor.
  wards: string[];
}

export interface PageTree {
  tag: string;
  cls: string;
  href: string | null;
  // Set for images only: their address and their alt or title text.
  src?: string;
  alt?: string;
  items: (PageTree | string)[];
}

export interface StationStop {
  station: string;
  walkMinutes: number | null;
}

export interface ReadRoom {
  label: string | null;
  layout: string | null;
  sizeSqm: number | null;
  tatami: number | null;
  rentYen: number;
  fees: Partial<Fees> | null;
  statedTotalYen: number | null;
  status: "open" | "soon" | "full" | null;
  availableFrom: string | null;
  stops: StationStop[] | null;
  address: string | null;
  url: string | null;
  facts: FactValues | null;
  bedroomsTatami: number[] | null;
  planUrl: string | null;
  previewUrl: string | null;
  photos: { url: string; label: string }[] | null;
  advertiser: string | null;
  updatedOn: string | null;
  // Extra facts a site's own fix may know; the general reader leaves them out.
  buildingName?: string | null;
  // The page's words that set one-off fees for every room, such as a house's cleaning fee.
  pageTerms?: string;
  // Where a site names a room that is not private.
  roomType?: "shared" | "dorm";
  builtYear?: number | null;
  floor?: number | null;
  minMonths?: number | null;
  termMonths?: number | null;
  nextUpdateOn?: string | null;
}

export interface HouseCard {
  name: string;
  rentFromYen: number | null;
  rentToYen: number | null;
  stops: StationStop[];
  facts: FactValues;
  url: string;
  status?: "open" | "soon" | "full" | null;
  // Where a site's own page says what kind of home it is, which its address may not.
  homeKind?: HomeKind;
}

export interface ReadResult {
  rooms: ReadRoom[];
  houses: HouseCard[];
  statedFree: number | null;
  rejected: { why: string; text: string }[];
}

export interface Site {
  id: string;
  name?: string;
  hosts: string[];
  // The site's own filter for a fact.
  codes: Partial<Record<FactKey, string>>;
  addresses(brief: HuntBrief): { url: string; covers: string }[];
  // Door 1 only: its sitemap or list pages.
  fullList?(): string[];
  // Its sitemap's dates move whenever a home's page does, so a page with an older date is not read
  // again. Left out where they are missing or nobody has checked them.
  datesItsList?: boolean;
  // What the home at this address is. Null when the address is not a home's own page, which is how
  // a sitemap is sorted.
  kindOf?(url: string): HomeKind | null;
  // How its lists are sorted, so reading can stop early.
  order?: "cheapest_first" | "free_first";
  // The list page after this one.
  nextPage?(url: string): string | null;
  // Lists between two rents a month, for a site with more homes than can be read.
  band?(brief: HuntBrief, fromYen: number, toYen: number): { url: string; covers: string }[];
  // words: what each row it made was read from, so the checks hold each row to its own words.
  fix?(
    page: PageTree,
    read: ReadResult,
    url: string,
    now: Date,
  ): ReadResult & { words?: ReadonlyMap<ReadRoom | HouseCard, string> };
}

// Why reading a site ended before everything was read.
export type LookStop =
  | "time"
  | "page_limit"
  | "day_limit"
  | "not_wanted"
  | "not_allowed"
  | "robots"
  | "paused"
  | "already_opened"
  | "refused"
  | "gone"
  | "failed";

export interface LookSite {
  site: string;
  name: string;
  pages: number;
  // Pages known to be left. A list only shows its next page, so there may be more.
  left: number;
  rooms: number;
  reading: boolean;
  stopped: LookStop | null;
}

// The live look one search shares, however many pages ask for it.
export interface LookView {
  // "off": nothing can read sites now, so nothing may be promised.
  state: "off" | "waiting" | "reading" | "done";
  sites: LookSite[];
  // Homes whose own page is still to be read or checked.
  pending: number;
}

export interface DoorsView {
  looked: { site: string; rooms: number; free: number | null; at: string; unread: number | null }[];
  open: { site: string; url: string; covers: string }[];
  agentMessage: { ja: string; en: string };
}
