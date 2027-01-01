// What the extension's scripts say to each other, checked by whoever receives it.
import { SCREEN_CROPS, siteFor, type ReadRoom } from "@tokyo/shared";

export const TOP = 20;
const MAX_ROOMS = 200;
const MAX_RANKS = 200;
const MAX_URL = 2000;
// Photos cut from one picture of the screen, over every home on it.
export const MAX_SHOTS = 24;
const MAX_CROP_CHARS = Math.ceil(SCREEN_CROPS.bytes / 3) * 4;

export interface Rank {
  url: string;
  rank: number;
}

export interface HandedPage {
  sourceUrl: string;
  seenAt: string;
  rooms: ReadRoom[];
  unclear: number;
}

export type Outcome =
  | { state: "added"; count: number; unclear: number; ranks: Rank[] }
  | { state: "no_matchi" | "no_search" | "failed" };

// Where one home's photo is on the screen, in the page's own pixels.
export interface Shot {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Shots {
  viewportWidth: number;
  shots: Shot[];
}

// The cuttings of one home's photos, as base64 JPEG.
export interface HomeCrops {
  url: string;
  crops: string[];
}

export type Looked =
  | { state: "looked"; count: number }
  // "none": no click covers this tab, or there was nothing to look at.
  | { state: "none" | "unavailable" };

// Why there are no ranks: the search in Matchi ended, or no Matchi tab is left.
export type Gone = "ended" | "closed";

export type Message =
  // background → the site's page
  | { type: "read"; auto: boolean }
  | { type: "urls" }
  | { type: "ranks"; ranks: Rank[] | null; why: Gone }
  | { type: "shots" }
  // background → Matchi's page
  | { type: "status" }
  // to the background, and on to Matchi's page
  | { type: "homes"; page: HandedPage }
  // the site's page → background, once its homes are in
  | { type: "look" }
  // background → Matchi's page
  | { type: "photos"; homes: HomeCrops[] }
  // Matchi's page → background
  | { type: "changed" }
  | { type: "gone" }
  | { type: "opening"; url: string };

type Unchecked = Record<string, unknown>;

export const isObject = (value: unknown): value is Unchecked =>
  typeof value === "object" && value !== null;

const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

export const isWebUrl = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= MAX_URL &&
  /^https?:\/\//i.test(value) &&
  URL.canParse(value);

export const siteKey = (url: string): string => siteFor(url)?.id ?? new URL(url).host;

// A page may only speak of homes on its own site.
export const onSameSite = (link: unknown, pageUrl: string): link is string =>
  isWebUrl(link) && isWebUrl(pageUrl) && siteKey(link) === siteKey(pageUrl);

export function ranksIn(value: unknown): Rank[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_RANKS).flatMap((item: unknown) => {
    if (!isObject(item)) return [];
    const { url, rank } = item;
    return isWebUrl(url) && isCount(rank) && rank >= 1 && rank <= TOP ? [{ url, rank }] : [];
  });
}

// Null while that Matchi tab has no home search.
export function statusIn(value: unknown): { ranks: Rank[] | null } | null {
  if (!isObject(value) || !("ranks" in value)) return null;
  return { ranks: value.ranks === null ? null : ranksIn(value.ranks) };
}

export function outcomeIn(value: unknown): Outcome | null {
  if (!isObject(value)) return null;
  const { state, count, unclear, ranks } = value;
  if (state === "no_matchi" || state === "no_search" || state === "failed") return { state };
  if (state !== "added" || !isCount(count) || !isCount(unclear)) return null;
  return { state, count, unclear, ranks: ranksIn(ranks) };
}

// The address comes from the browser, never from the message, and links to other sites are dropped.
export function handedPage(value: unknown, senderUrl: string): HandedPage | null {
  if (!isObject(value) || !isWebUrl(senderUrl) || !Array.isArray(value.rooms)) return null;
  const { seenAt, unclear } = value;
  if (typeof seenAt !== "string" || !isCount(unclear)) return null;
  const rooms = value.rooms
    .slice(0, MAX_ROOMS)
    .filter((room): room is ReadRoom => isObject(room) && typeof room.rentYen === "number")
    .map((room) => ({ ...room, url: onSameSite(room.url, senderUrl) ? room.url : null }));
  if (rooms.length === 0) return null;
  return { sourceUrl: senderUrl.split("#")[0]!, seenAt, rooms, unclear };
}

export function lookedIn(value: unknown): Looked {
  if (!isObject(value)) return { state: "unavailable" };
  if (value.state === "looked" && isCount(value.count))
    return { state: "looked", count: value.count };
  return { state: value.state === "none" ? "none" : "unavailable" };
}

const isLength = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100_000;

function shotOn(value: unknown, pageUrl: string): Shot | null {
  if (!isObject(value) || !onSameSite(value.url, pageUrl)) return null;
  const { x, y, width, height } = value;
  if (!isLength(x) || !isLength(y) || !isLength(width) || !isLength(height)) return null;
  return width > 0 && height > 0 ? { url: value.url as string, x, y, width, height } : null;
}

export function shotsIn(value: unknown, pageUrl: string): Shots | null {
  if (!isObject(value) || !isLength(value.viewportWidth) || value.viewportWidth === 0) return null;
  if (!Array.isArray(value.shots)) return null;
  const shots = value.shots
    .slice(0, MAX_SHOTS)
    .flatMap((shot: unknown) => shotOn(shot, pageUrl) ?? []);
  return { viewportWidth: value.viewportWidth, shots };
}

const isCrop = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_CROP_CHARS && /^[A-Za-z0-9+/]+=*$/.test(value);

export function homeCropsIn(value: unknown): HomeCrops[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SHOTS).flatMap((home: unknown) => {
    if (!isObject(home) || !isWebUrl(home.url) || !Array.isArray(home.crops)) return [];
    const crops = home.crops.filter(isCrop).slice(0, SCREEN_CROPS.perHome);
    return crops.length > 0 ? [{ url: home.url, crops }] : [];
  });
}
