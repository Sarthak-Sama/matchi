// What the extension's scripts say to each other, checked by whoever receives it.
import { siteFor, type ReadRoom } from "@tokyo/shared";

export const TOP = 20;
const MAX_ROOMS = 200;
const MAX_RANKS = 200;
const MAX_URL = 2000;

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

// Why there are no ranks: the search in Matchi ended, or no Matchi tab is left.
export type Gone = "ended" | "closed";

export type Message =
  // background → the site's page
  | { type: "read"; auto: boolean }
  | { type: "urls" }
  | { type: "ranks"; ranks: Rank[] | null; why: Gone }
  // background → Matchi's page
  | { type: "status" }
  // to the background, and on to Matchi's page
  | { type: "homes"; page: HandedPage }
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
