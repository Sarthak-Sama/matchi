import { z } from "zod";

import type { FactValues } from "./facts.js";
import type { Fees, RentTerm } from "./fees.js";

export const HomeKindSchema = z.enum(["share_house", "apartment", "house"]);
export type HomeKind = z.infer<typeof HomeKindSchema>;

export const DEFAULT_MAX_GAP_DAYS = 45;
export const PartySchema = z.object({
  people: z.number().int().min(1).max(6),
  bedrooms: z.number().int().min(1).max(8).optional(),
  // Friends each need a door of their own; a couple or a family does not.
  ownDoors: z.boolean().optional(),
  moneyIs: z.enum(["each", "total"]),
  maxGapDays: z.number().int().nonnegative().default(DEFAULT_MAX_GAP_DAYS),
});
export type Party = z.infer<typeof PartySchema>;

export const PlaceSchema = z.object({
  name: z.string().min(1).max(100),
  maxWalk: z.number().int().positive().max(60),
  // Counts the stations this far from it too, once they agree to look further out.
  withinKm: z.number().positive().max(10).optional(),
});
export type Place = z.infer<typeof PlaceSchema>;

export type SourceKind = "owner" | "agent" | "portal" | "sample" | "member";
export type SourceDoor = "stored" | "live" | "never";
export type PhotoDisplay = "none" | "owner" | "preview" | "full";
export type RoomType = "private" | "shared" | "dorm" | "unit";
export type RoomStatus = "open" | "closed" | "unknown";
export type HandedOverVia = "extension" | "paste" | "tap" | "photo" | "mail" | "agent";

export interface SourceRecord {
  sourceId: string;
  name: string;
  url: string;
  kind: SourceKind;
  stillFree: number;
  goneTauDays: number;
  checkMaxAgeMinutes: number;
  photoDisplay: PhotoDisplay;
}

export interface StationAccess {
  stationGroupId: string;
  walkMinutes: number;
  stated: boolean;
}

export interface Look {
  word: string;
  photoIds: string[];
}

// What a set of photos says. Null fields mean no photo of the inside was read.
export interface PhotoReading {
  style: number[] | null;
  wordScores: number[] | null;
  stylePhotos: number;
  condition: number | null;
  conditionSd: number | null;
  looks: Look[];
}

// One home as a model read it off a screenshot. Nothing ranks until the person has confirmed it.
export interface ScreenshotHome {
  buildingName: string | null;
  layout: string | null;
  sizeSqm: number | null;
  rentYen: number | null;
  commonYen: number | null;
  depositYen: number | null;
  keyMoneyYen: number | null;
  station: string | null;
  walkMinutes: number | null;
  floor: number | null;
  builtYear: number | null;
  address: string | null;
}

export type ScreenshotReading =
  | { state: "read"; homes: ScreenshotHome[] }
  | { state: "nothing" }
  // No model is set up, or today's spending cap is reached.
  | { state: "unavailable" };

export interface HouseRecord extends PhotoReading {
  houseId: string;
  sourceId: string;
  duplicateOf: string | null;
  operator: string;
  nameJa: string;
  nameEn: string | null;
  url: string;
  homeType: HomeKind;
  localityId: string | null;
  lat: number | null;
  lon: number | null;
  access: StationAccess[];
  yearBuilt: number | null;
  yearRenovated: number | null;
  residents: number | null;
  showers: number | null;
  facilities: string[];
  facts: FactValues;
  sourceUpdatedOn: string | null;
  expiresAt: string | null;
}

export interface Bedroom {
  tatami: number | null;
  // Null until the floor plan has been read.
  ownDoor: boolean | null;
}

export interface RoomRecord extends PhotoReading {
  roomId: string;
  houseId: string;
  label: string | null;
  roomType: RoomType;
  layout: string | null;
  sizeSqm: number | null;
  floor: number | null;
  ownBath: boolean | null;
  ownToilet: boolean | null;
  ownKitchen: boolean | null;
  furnished: boolean | null;
  rentYen: number | null;
  fees: Fees;
  rentTerms: RentTerm[];
  minMonths: number | null;
  maxMonths: number | null;
  termMonths: number | null;
  availableFrom: string | null;
  status: RoomStatus;
  bedrooms: Bedroom[];
  facts: FactValues;
  previewUrl: string | null;
  advertiser: string | null;
  advertUpdatedOn: string | null;
  twinOf: string | null;
  baitRisk: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  checkedAt: string | null;
  checkResult: "open" | "closed" | "failed" | null;
  reportedGoneAt: string | null;
}

export interface FeePrior {
  // Learned from this site alone. Without one it is for every home of the kind.
  sourceId?: string | null;
  homeType: HomeKind;
  fee: keyof Fees;
  pZero: number;
  medianYen: number | null;
  medianRentMonths: number | null;
  sigma: number;
  n: number;
}

// One wish no advert states, as a home's card may show it. The quote is from that home's advert.
export interface WishNote {
  wish: string;
  answer: "yes" | "no" | "unclear";
  quote: string | null;
}
