import type { FactKey, FactValues } from "../../contracts/facts.js";
import type { FeeKey, Fees } from "../../contracts/fees.js";
import type { HomeKind, Look, PhotoDisplay, RoomType, SourceKind } from "../../contracts/homes.js";
import type { HomeVector } from "./evidence.js";

export interface TasteSpace {
  spaceId: string;
  dims: number;
  // Order of every word score in the inventory and in stored picks.
  words: readonly string[];
  // Row-major covariance of (z, word scores) over the frozen reference homes: side dims + words.
  covariance: readonly number[];
}

// Built by buildCatalog and patchCatalog in engine/homes/inventory.ts. The columns behind it are private.
export interface HomeCatalog {
  readonly houseIds: readonly string[];
  readonly houseIndex: ReadonlyMap<string, number>;
  readonly roomIds: readonly string[];
  readonly roomIndex: ReadonlyMap<string, number>;
  readonly roomHouse: Int32Array;
}

export interface HomeInventoryPart {
  catalog: HomeCatalog;
  // Anchor id to one-way minutes per house of the catalog, from its own stations. NaN is not known.
  minutes: Readonly<Record<string, Float32Array>>;
}

export interface PlaceRing {
  km: number;
  stations: readonly string[];
}

export interface HomeInventory {
  // Every source's homes first, then the homes this conversation handed over.
  parts: readonly HomeInventoryPart[];
  now: number;
  // The station groups each place in profile.home.places means, by its name. A place that is
  // missing here cannot limit the search.
  placeStations?: Readonly<Record<string, readonly string[]>>;
  // The stations within some distance of those places, nearest distance first, to say what looking
  // a little further out would add.
  placeRings?: readonly PlaceRing[];
  // Stations that count as being at the named places and areas, once nothing fits at those.
  nearby?: readonly string[];
}

export type HomeSort = "best" | "monthly" | "move_in" | "commute" | "size" | "newest";
export type HomeFilter = { fact: FactKey } | { confirmedToday: true } | { share: boolean };

export const HOME_EXCLUSIONS = [
  "home_type",
  "place",
  "must",
  "house_rule",
  "move_in_date",
  "stay_length",
  "budget",
  "move_in_budget",
  "deposit",
  "key_money",
  "commute_cap",
  "not_enough_rooms",
  "walk_through",
  "layout",
  "too_small",
  "no_price",
  "closed",
] as const;
export type HomeExclusion = (typeof HOME_EXCLUSIONS)[number];

export interface StayCostLine {
  item: FeeKey | "rent" | "furniture" | "early_exit";
  yen: number;
  when: "monthly" | "move_in" | "later" | "move_out";
  comesBack: boolean;
  estimated: boolean;
}
export interface StayCost {
  months: number;
  monthsAssumed: boolean;
  // How many people the amounts below are divided between.
  sharedBy: number;
  monthlyYen: number;
  cashKnownYen: number;
  sunkKnownYen: number;
  // Everything known that does not come back, spread over the stay.
  perMonthOverStayYen: number;
  unknown: FeeKey[];
  lines: StayCostLine[];
}

export const HOME_TERMS = [
  "money",
  "once",
  "fair_price",
  "commute",
  "walk",
  "area",
  "taste",
  "condition",
  "room_size",
  "own_facilities",
  "shared_space",
  "wishes",
] as const;
export type HomeTerm = (typeof HOME_TERMS)[number];
// Yen a month; bigger is better in every term.
export type HomeBreakdown = Record<HomeTerm | "total", number>;

export interface Reason {
  term: HomeTerm;
  // Against the middle candidate, or the runner-up when `against` names one.
  yen: number;
  against: string | null;
}

export type HomeGate = "bait" | "unchecked" | "portal_only" | "reported_gone";

export interface HomeRanked {
  houseId: string;
  roomId: string;
  // Friends in one share house: every room of the group, the best one first.
  roomIds: string[];
  rank: number;
  pNear: number;
  nearYen: number;
  regretYen: number;
  gate: HomeGate | null;
  wishes: { fact: FactKey; met: boolean | null }[];
  similar: number;
  minutesByAnchor: Record<string, number | null>;
  opensOn: string | null;
  stay: StayCost;
  breakdown: HomeBreakdown;
  alsoAt: { roomId: string; by: string; stayYen: number }[];
  strongest: Reason | null;
  compromise: Reason | null;
  unknown: FeeKey[];
  // Passes only because this is not stated.
  asks: ("friends_may_share" | "own_doors" | "deposit" | "availability" | FactKey)[];
}

export interface HomeWaiting {
  houseId: string;
  reason: "full" | "more_rooms_needed";
  usualYen: number;
  rangeYen: [number, number];
  // Against the best home shown today. Null when there is none.
  pBeatsTop: number | null;
  pOpens30Days: number | null;
}

export interface TasteView {
  stated: { word: string; sign: 1 | -1 }[];
  leaning: { word: string; sign: 1 | -1; sureness: number }[];
  photos: number;
  learning: boolean;
}

export interface PhotoOf {
  // Null: whichever photo shows the home best. The engine knows how a home looks, not its photos.
  photoId: string | null;
  houseId: string | null;
}

// A picture to choose a look by. Its id goes back as the answer; the numbers never leave the server.
export interface StylePicture {
  // "photo:<photo id>", "home:<house id>" or "ref:<reference photo id>".
  id: string;
  url: string;
  // What it shows, for somebody who can't see it.
  about: string;
  credit: string;
  // Null for a home's own photo, which is shown under its site's rules.
  licence: { name: string; url: string } | null;
  // The page it comes from.
  sourceUrl: string;
  // True for an openly licensed photo in place of the home's own, which can't be shown.
  isStandIn: boolean;
}

export type HomeQuestion =
  | {
      kind: "home_fact";
      missing: "budget" | "where" | "home_type" | "bedrooms" | "stay_months" | "style_words";
    }
  | { kind: "narrow"; fact: FactKey; left: number; evoiYen: number }
  | { kind: "style_grid"; photoIds: string[] }
  | { kind: "style_pair"; a: PhotoOf; b: PhotoOf; evoiYen: number }
  | { kind: "home_pair"; a: string; b: string; evoiYen: number }
  | { kind: "time_tradeoff"; yen: number; minutes: number; evoiYen: number }
  | { kind: "clarify_conflict"; itemId: string; conflictsWith: string };

export interface HomeRecommendation {
  shortlist: HomeRanked[];
  total: number;
  waiting: HomeWaiting[];
  silent: Partial<Record<FactKey, number>>;
  openCount: number;
  excluded: Record<HomeExclusion, number>;
  riskYen: number;
  shouldStop: boolean;
  nextQuestion: HomeQuestion | null;
  taste: TasteView;
}

export type HomeWhyNot =
  | { kind: "unknown_home"; houseId: string }
  | { kind: "is_pick"; houseId: string; rank: number }
  | {
      kind: "excluded";
      houseId: string;
      why: HomeExclusion;
      fact: FactKey | null;
      by: number | null;
    }
  | { kind: "gated"; houseId: string; rank: number; gate: HomeGate }
  | {
      kind: "ranked_lower";
      houseId: string;
      rank: number;
      gapYen: number;
      term: HomeTerm;
      pWin: number;
    };

export interface HomeComparison {
  a: string;
  b: string;
  diff: HomeBreakdown;
  pABeatsB: number;
}

export interface HomeChange {
  limit:
    | "budget"
    | "move_in_budget"
    | "commute_cap"
    | "deposit"
    | "key_money"
    | "layout"
    | "place"
    | "must";
  fact: FactKey | null;
  anchorId: string | null;
  // The limit they gave, and the one that would open more. Null when it would have to go.
  from: number | null;
  newValue: number | null;
}

export interface HomeRelaxOption {
  // One change, or the two that only work together.
  changes: HomeChange[];
  homesGained: number;
  bestHouseId: string | null;
}

// A home that is not what they asked for, with what would have to change. It is never a pick.
export interface HomeNearMiss {
  // flats_each: friends each rent a flat of their own in one building, on a contract each.
  kind: "change" | "flats_each";
  changes: HomeChange[];
  // Homes, or for flats_each the buildings where it works.
  homesGained: number;
  // The best of them suits them clearly better than today's top pick.
  isBetter: boolean;
  best: {
    houseId: string;
    // Where each room is advertised: two flats of one building can be on two pages.
    houseIds: string[];
    roomIds: string[];
    // One for each contract; the amounts are what one payer pays.
    stays: StayCost[];
    minutesByAnchor: Record<string, number | null>;
    gate: HomeGate | null;
  };
}

export interface HomeSession {
  recommend(k?: number): HomeRecommendation;
  // The shortlist of recommend(), without the rest of the answer.
  picks(): HomeRanked[];
  list(options: { sort: HomeSort; only: readonly HomeFilter[]; from: number; count: number }): {
    rows: HomeRanked[];
    total: number;
  };
  whyNot(houseId: string): HomeWhyNot;
  compare(a: string, b: string): HomeComparison;
  relax(): HomeRelaxOption[];
  // What is worth telling them without being asked.
  nearMisses(): HomeNearMiss[];
  vector(houseId: string): HomeVector;
}

// How the person can trust that the home is there. Code writes the words, never the model.
export interface HomeConfirmed {
  by: string;
  kind: SourceKind;
  // "told_by_you": figures the person read off a screenshot with a model's help and confirmed.
  how:
    | "owner_page"
    | "agent_advert"
    | "you_opened"
    | "told_by_you"
    | "portal_only"
    | "reported_gone"
    | "stale";
  at: string | null;
}

export interface HomeCard {
  houseId: string;
  roomId: string;
  sample: boolean;
  // A portal's or a pasted home gets a neutral name; its title is someone else's text.
  name: string;
  nameJa: string | null;
  homeType: HomeKind;
  roomType: RoomType;
  layout: string | null;
  sizeSqm: number | null;
  floor: number | null;
  yearBuilt: number | null;
  areaName: string | null;
  stationName: string | null;
  walkMinutes: number | null;
  lat: number | null;
  lon: number | null;
  precision: "block" | "town" | "station" | null;
  sourceName: string;
  sourceUrl: string;
  operator: string | null;
  photo: { url: string; credit: string } | null;
  photoDisplay: PhotoDisplay;
  confirmed: HomeConfirmed;
  status: "open" | "soon" | "just_closed";
  checking: boolean;
  // Matchi reads its site on its own, so it can tell when a room opens there.
  isCrawled: boolean;
  looks: Look[];
  hasInsidePhoto: boolean;
  facts: FactValues;
  // Set for a home the extension added: photos of the inside judged off the person's screen.
  screenPhotos?: number;
}
export type HomeCardPatch = Pick<HomeCard, "houseId" | "roomId"> & Partial<HomeCard>;

// What changed since the page last asked. It never carries a new order, only the news of one.
export interface HomesUpdates {
  cursor: string;
  pending: number;
  cards: HomeCardPatch[];
  orderChanged: boolean;
  // Homes that fit and were first seen after the list on screen was made.
  newHomes: number;
  total: number;
}

// A message to whoever rents a home out. Code writes it from stored facts, and nothing sends it.
export interface HomeInquiry {
  ja: string;
  en: string;
  // What it asks, in English.
  questions: string[];
  // The person's own wishes it does not repeat, because they say something about the person.
  leftOut: string[];
}

export interface HomeTerms {
  availableFrom: string | null;
  minMonths: number | null;
  maxMonths: number | null;
  termMonths: number | null;
}

export interface HomeDetail {
  card: HomeCard;
  ranked: HomeRanked | null;
  fees: Fees;
  photos: { photoId: string; url: string | null; roomType: string | null; credit: string }[];
  minutesByAnchor: Record<string, number | null>;
  rooms: { roomId: string; label: string | null; rentYen: number | null; opensOn: string | null }[];
  history: { at: string; status: string; rentYen: number | null }[];
  planUrl: string | null;
  terms: HomeTerms;
  inquiry: HomeInquiry;
  // What to look at on a visit to this home.
  checklist: string[];
}

export interface HomesCoverage {
  homes: number;
  sites: number;
  looked: { site: string; name: string; rooms: number; free: number; at: string; unread: number }[];
  // Sites being read for this search while its page is open. Empty when nothing can read them.
  stillReading?: string[];
}

export interface HomesView {
  recommendation: HomeRecommendation;
  // The picks first, then the first page of the list.
  rows: HomeRanked[];
  cards: Record<string, HomeCard>;
  coverage: HomesCoverage;
  pendingChecks: number;
  cursor: string;
  sample: boolean;
  // Nothing fits by the named places themselves, so these homes are within this far of them.
  widenedKm?: number;
  // The picks when the last message was written, if they are others now. That message talks of these.
  picksTold?: string[];
  nearMisses?: HomeNearMiss[];
  // Set exactly when the next question is a style_pair: its two pictures, a and b.
  stylePair?: { a: StylePicture; b: StylePicture };
}
