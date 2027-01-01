import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import type { HomeKind } from "../../contracts/homes.js";
import { normalize, tokyoDay } from "../reader/fields.js";
import {
  findAll,
  floorOf,
  known,
  moveIn,
  noRoom,
  sizeOf,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A sitemap lists a page for each building, which lists every room in it with its state and rent.
// A closer look reads the room's own page. The pages also chart who lives in each house, so only
// named parts are ever read, never a whole page's text.

const HOST = "https://modernlivingjapan.com";
// The Japanese pages give addresses and stations as written in Japan.
const BUILDING_PATH = /^\/ja\/properties\/building\/[\w%-]+$/;
const ROOM_PATH = /^\/ja\/properties\/(?!building$)[\w%-]+$/;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

// Class names carry a build's hash, so only their last part is stable.
const parts = (node: PageTree, name: string): PageTree[] =>
  findAll(node, (at) => at.cls.split(" ").some((cls) => cls === name || cls.endsWith(`__${name}`)));

const said = (node: PageTree | undefined, name: string): string =>
  textOf(node && parts(node, name)[0]).replaceAll("\n", " ");

// A move-in campaign strikes the usual rent through, and the usual one is what is paid after it.
const rentIn = (node: PageTree, struck: string, shown: string): number | null =>
  yenIn(said(node, struck) || said(node, shown));

// "入居可能", a date, "入居中", or a room that is not offered yet. Null when it is none of these.
function stateOf(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> | null {
  if (text === "入居可能") return { status: "open", availableFrom: tokyoDay(now) };
  if (text === "入居中") return { status: "full", availableFrom: null };
  if (/お問い合わせのみ|近日公開/.test(text)) return { status: null, availableFrom: null };
  return /^\d{4}年\d{1,2}月\d{1,2}日から(?:\(予定\))?$/.test(text) ? moveIn(text, now) : null;
}

function stopsOf(details: PageTree | undefined): HouseCard["stops"] {
  if (!details) return [];
  return findAll(details, (at) => at.tag === "div").flatMap((block) => {
    const children = block.items.filter((item): item is PageTree => typeof item !== "string");
    const station = textOf(children.find((child) => child.tag === "strong"));
    const walk = textOf(children.find((child) => child.tag === "span")).replaceAll("\n", "");
    const minutes = /(\d+)\s*分/.exec(walk)?.[1];
    return station && minutes ? [{ station, walkMinutes: Number(minutes) }] : [];
  });
}

interface Building {
  card: HouseCard;
  address: string | null;
  words: string;
}

const KINDS: Record<string, HomeKind> = {
  シェアハウス: "share_house",
  アパート: "apartment",
  一棟貸し: "house",
};

function buildingOf(page: PageTree, name: string, url: string): Building | null {
  // "一棟貸し" lets a whole house to one party.
  const kind = KINDS[said(page, "property-type-badge")];
  if (!name || !kind) return null;
  const details = parts(page, "location-details")[0];
  const line = /〒\s*[\d-]+\s*(.+)/.exec(textOf(details))?.[1];
  // A trailing unit number is not the street address.
  const address = line?.replace(/\s*#\S*$/, "") ?? null;
  const amenities = [...parts(page, "amenities"), ...parts(page, "amenities-grid")]
    .map(textOf)
    .join("\n");
  const stops = stopsOf(details);
  const facts: FactValues = { ...factsIn(amenities), ...known({ walk_minutes: walkOf(stops) }) };
  return {
    card: { name, url, rentFromYen: null, rentToYen: null, stops, facts, homeKind: kind },
    address,
    words: [name, address, amenities].join("\n"),
  };
}

function roomAt(building: Building, rentYen: number, sizeSqm: number | null): ReadRoom {
  const { card, address } = building;
  return {
    ...noRoom(rentYen),
    sizeSqm,
    address,
    stops: card.stops,
    buildingName: card.name,
    facts: { ...card.facts, ...known({ size_sqm: sizeSqm }) },
  };
}

// Some buildings write floor 0 or 1 for every room, so a floor the room's number denies is dropped.
function floorFor(label: string, stated: string): number | null {
  const floor = floorOf(stated) || null;
  const byNumber = /^(\d{1,2})\d{2}$/.exec(label)?.[1];
  return byNumber !== undefined && Number(byNumber) !== floor ? null : floor;
}

function readBuilding(page: PageTree, url: string, now: Date): Fixed {
  const building = buildingOf(page, normalize(said(page, "property-title")), url);
  if (!building) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  found.houses.push(building.card);
  found.words.set(building.card, building.words);
  const rows = parts(page, "row").filter((row) => row.tag === "a");
  for (const row of rows) {
    const [floor = "", size = ""] = parts(row, "col").map(textOf);
    const label = said(row, "name");
    const rentYen = rentIn(row, "price-was", "price-now");
    const state = stateOf(said(row, "status"), now);
    if (!label || !rentYen || !row.href || !state) {
      found.rejected.push({ why: "a row that was not understood", text: textOf(row) });
      continue;
    }
    const room: ReadRoom = {
      ...roomAt(building, rentYen, sizeOf(size)),
      ...state,
      label,
      floor: floorFor(label, floor),
      url: new URL(row.href, HOST).href,
    };
    found.rooms.push(room);
    found.words.set(room, textOf(row));
  }
  // The page counts its rooms, so a list that falls short must not close the ones it missed.
  const total = Number(/全(\d+)室/.exec(parts(page, "facts").map(textOf).join("\n"))?.[1]);
  if (rows.length !== total) {
    found.rejected.push({ why: "fewer rows than the page counts", text: `全${total}室` });
  }
  return found;
}

function statsOf(page: PageTree): Map<string, string> {
  return new Map(
    parts(page, "quick-stat").map((stat) => [
      said(stat, "quick-stat-label"),
      said(stat, "quick-stat-value").replaceAll(" ", ""),
    ]),
  );
}

function readRoom(page: PageTree, url: string, now: Date): Fixed {
  const title = normalize(said(page, "property-title"));
  const [, name = "", label = ""] = /^(.+?)\s+[-—–]\s+(\S+)$/.exec(title) ?? [];
  const building = buildingOf(page, name, url);
  const price = parts(page, "booking-price")[0];
  const rentYen = price
    ? (yenIn(said(price, "campaign-price-original")) ?? yenIn(textOf(price)))
    : null;
  const state = stateOf(said(page, "booking-availability"), now);
  if (!building || !rentYen || !state) return nothing();
  const stats = statsOf(page);
  const sizeSqm = sizeOf(stats.get("専有面積") ?? "");
  const floor = floorFor(label, (stats.get("階数") ?? "").replace("F", ""));
  const builtYear = Number(/^(\d{4})年/.exec(stats.get("築年月") ?? "")?.[1]) || null;
  const room: ReadRoom = {
    ...roomAt(building, rentYen, sizeSqm),
    ...state,
    label,
    floor,
    layout: stats.get("間取り") ?? null,
    builtYear,
    url,
  };
  room.facts = { ...room.facts, ...known({ built_year: builtYear, floor }) };
  const words = [title, textOf(price), ...parts(page, "quick-stat").map(textOf)].join("\n");
  return {
    ...nothing(),
    rooms: [room],
    houses: [building.card],
    words: new Map<ReadRoom | HouseCard, string>([
      [room, words],
      [building.card, building.words],
    ]),
  };
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (BUILDING_PATH.test(path)) return readBuilding(page, url, now);
  if (ROOM_PATH.test(path)) return readRoom(page, url, now);
  return nothing();
}

export const modernLivingTokyo: Site = {
  id: "modern-living-tokyo",
  name: "Modern Living Tokyo",
  hosts: ["modernlivingjapan.com"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/sitemap.xml`],
  // Most buildings are flats to let; each page's badge says which it is.
  kindOf: (url) => {
    const path = new URL(url).pathname;
    return BUILDING_PATH.test(path) || ROOM_PATH.test(path) ? "apartment" : null;
  },
  fix: readPage,
};
