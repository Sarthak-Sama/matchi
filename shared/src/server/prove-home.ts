// Finds a flat's other adverts on the sites Matchi may open.
import type { HuntBrief, ReadRoom, Site } from "../contracts/hunt.js";
import { SITES } from "../homes/sites/index.js";
import type { NarrowSearch } from "./jobs.js";
import { liveLook, type PageSeen, type ReadOptions } from "./live-look.js";
import type { Db } from "./open-page.js";
import { wardOf, type StationBook } from "./stations.js";

export const PAGES_PER_FLAT = 3;
const RENT_AROUND = 0.1;

export interface Flat {
  address: string | null;
  // Nearest first.
  stationIds: readonly string[];
  sizeSqm: number | null;
  rentYen: number | null;
  commonYen: number | null;
  builtYear: number | null;
  // Its own site, which is not searched again.
  sourceId: string | null;
}

// Null when the advert leaves out what would keep the search narrow.
export function narrowSearchFor(book: StationBook, flat: Flat): NarrowSearch | null {
  const ward =
    wardOf(book, flat.address) ?? book.byId.get(flat.stationIds[0] ?? "")?.wardCode ?? null;
  if (ward === null || ward === "elsewhere" || !flat.sizeSqm || !flat.rentYen) return null;
  return {
    v: 1,
    ward,
    sizeSqm: flat.sizeSqm,
    rentYen: flat.rentYen,
    monthlyYen: flat.rentYen + (flat.commonYen ?? 0),
    builtYear: flat.builtYear,
    except: flat.sourceId,
  };
}

const leastRent = ({ rentYen }: NarrowSearch): number => Math.floor(rentYen * (1 - RENT_AROUND));
const mostRent = ({ monthlyYen }: NarrowSearch): number =>
  Math.ceil(monthlyYen * (1 + RENT_AROUND));

function briefAround(search: NarrowSearch): HuntBrief {
  const { sizeSqm, builtYear } = search;
  const must = { strength: "must" } as const;
  return {
    anchors: [],
    places: [],
    party: { people: 1, moneyIs: "total", maxGapDays: 0 },
    budgetYen: mostRent(search),
    kinds: ["apartment"],
    stayMonths: null,
    moveInBy: null,
    wishes: [
      { fact: "size_sqm", min: Math.floor(sizeSqm), max: Math.ceil(sizeSqm), ...must },
      ...(builtYear ? [{ fact: "built_year" as const, min: builtYear - 1, ...must }] : []),
    ],
    style: [],
    wards: [search.ward],
  };
}

function firstPages(site: Site, search: NarrowSearch): string[] {
  const brief = briefAround(search);
  const lists = site.band?.(brief, leastRent(search), mostRent(search)) ?? site.addresses(brief);
  return lists.map(({ url }) => url);
}

const isLikeFlat = ({ sizeSqm, rentYen }: ReadRoom, flat: NarrowSearch): boolean =>
  sizeSqm !== null &&
  Math.abs(sizeSqm - flat.sizeSqm) < 0.05 &&
  rentYen >= leastRent(flat) &&
  rentYen <= mostRent(flat);

// The next page, until the flat turns up or the rents have passed it.
function nextPages(site: Site, search: NarrowSearch, { url, read, found }: PageSeen): string[] {
  if (found === 0 || read?.rooms.some((room) => isLikeFlat(room, search))) return [];
  const rents = read?.rooms.map((room) => room.rentYen) ?? [];
  if (Math.max(0, ...rents) >= mostRent(search)) return [];
  const next = site.nextPage?.(url);
  return next ? [next] : [];
}

async function sitesFor(db: Db, search: NarrowSearch): Promise<Site[]> {
  const { rows } = await db.query(
    `SELECT source_id FROM public.listing_sources
     WHERE enabled AND door = 'live' AND (paused_until IS NULL OR paused_until < now())`,
  );
  const live = new Set((rows as { source_id: string }[]).map((row) => row.source_id));
  const sites = SITES.filter(
    (site) => live.has(site.id) && site.id !== search.except && firstPages(site, search).length > 0,
  );
  // A site that can be asked for one band of rents shows the flat on its first page.
  return [...sites].sort((a, b) => Number(Boolean(b.band)) - Number(Boolean(a.band)));
}

export interface Proof {
  pagesRead: number;
  homes: number;
}

// The same ward, with size and rent just around the flat's. What it finds is saved and tied like
// any other list, so every advert for the flat then counts as one home.
export async function proveHome(
  db: Db,
  search: NarrowSearch,
  options: ReadOptions = {},
): Promise<Proof> {
  const sites = await sitesFor(db, search);
  const proof: Proof = { pagesRead: 0, homes: 0 };
  for (const [i, site] of sites.entries()) {
    const left = PAGES_PER_FLAT - proof.pagesRead;
    if (left === 0) break;
    const sitesAfter = sites.length - i - 1;
    const look = await liveLook(db, site.id, firstPages(site, search), {
      ...options,
      page: "list",
      maxPages: Math.max(1, left - sitesAfter),
      follow: (seen) => nextPages(site, search, seen),
    });
    proof.pagesRead += look.pagesRead;
    proof.homes += look.rooms;
  }
  return proof;
}
