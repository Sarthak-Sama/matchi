import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { dateIn, normalize, stopsIn, tokyoDay } from "../reader/fields.js";
import { feeIn, first, known, noRoom, select, sizeOf, textOf, walkOf, yenIn } from "./tree-find.js";

// One page lists every house. A house's rooms view lists only the rooms that are free or about to
// be, so a room that leaves it is taken. The address is on another view, which is not read.

const HOST = "https://aprilmoon.tokyo";
const HOUSE_PATH = /^\/sharehouse\/[\w-]+\/?$/;
const MAX_PHOTOS = 8;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

const card = (name: string, url: string, stops: HouseCard["stops"], facts: FactValues) =>
  ({
    name,
    url,
    rentFromYen: null,
    rentToYen: null,
    stops,
    facts,
    homeKind: "share_house",
  }) satisfies HouseCard;

const roomsView = (address: string): string => {
  const url = new URL(address, HOST);
  return `${HOST}${url.pathname.replace(/\/?$/, "/")}?viewer=rooms`;
};

// A floor for one sex, or room for two somewhere in the house, says nothing about any one room.
function houseFacts(tags: readonly string[]): FactValues {
  const general = tags.filter((tag) => !/女性|男性|2名/.test(tag));
  return {
    ...factsIn(general.join("\n")),
    ...(tags.includes("女性専用物件") ? { women_only: true } : {}),
    ...(tags.includes("男性専用物件") ? { men_only: true } : {}),
  };
}

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const link of select(page, "a")) {
    const name = textOf(first(link, "div.housename"));
    const path = link.href ? new URL(link.href, HOST).pathname : "";
    if (!name || !HOUSE_PATH.test(path)) continue;
    // A bus stop is written like a station.
    const access = select(link, "li")
      .map(textOf)
      .filter((line) => !line.includes("バス"));
    const stops = stopsIn(access.join("\n"));
    const tags = select(link, "span").map(textOf);
    const facts = { ...houseFacts(tags), ...known({ walk_minutes: walkOf(stops) }) };
    const house = card(name, roomsView(path), stops, facts);
    found.houses.push(house);
    found.words.set(house, textOf(link));
  }
  return found;
}

// A row's last cell is its value; the cells before it name it.
function rowsOf(block: PageTree): Map<string, string> {
  return new Map(
    select(block, "tr").flatMap((row) => {
      const cells = select(row, "td").map((cell) => textOf(cell).replaceAll("\n", " "));
      const label = cells.at(-2);
      return label ? [[label, cells.at(-1)!] as const] : [];
    }),
  );
}

// The line under the table: "部屋タイプ: 個室", "性別: 女性のみ".
function detailsOf(block: PageTree): Map<string, string> {
  return new Map(
    select(block, "div.i-block").flatMap((item) => {
      const [label, ...rest] = textOf(item).replaceAll("\n", "").split(":");
      return rest.length ? [[label!.trim(), rest.join(":").trim()] as const] : [];
    }),
  );
}

// "現在空室", or the day it falls free, written with no year.
function opening(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  const today = tokyoDay(now);
  if (text.includes("現在空室")) return { status: "open", availableFrom: today };
  const day = dateIn(text, now);
  if (!day) return { status: null, availableFrom: null };
  return { status: day > today ? "soon" : "open", availableFrom: day };
}

// An entry rule about the room, and whether two may share it. "お問い合わせください" says neither.
function roomFacts(details: Map<string, string>, equipment: string): FactValues {
  const entry = details.get("性別");
  const two = /^(OK|NG)/.exec(details.get("2名入居") ?? "")?.[1];
  return {
    ...factsIn(equipment),
    ...(entry ? { women_only: entry.startsWith("女性") } : {}),
    ...(entry?.startsWith("男性") ? { men_only: true } : {}),
    ...(two ? { two_people_ok: two === "OK" } : {}),
  };
}

function roomOf(block: PageTree, now: Date): ReadRoom | null {
  const rows = rowsOf(block);
  const details = detailsOf(block);
  const label = /\(([^()]+)\)$/.exec(rows.get("物件名(部屋番)") ?? "")?.[1];
  const rentYen = yenIn(rows.get("賃料") ?? "");
  if (!label || !rentYen) return null;
  const at = now.toISOString();
  const common = rows.get("共益費");
  const deposit = rows.get("保証金");
  const size = details.get("広さ") ?? "";
  const tatami = Number(/([\d.]+)帖/.exec(size)?.[1]) || null;
  const type = details.get("部屋タイプ") ?? "";
  const photos = select(block, "a")
    .flatMap((link) => (/\.(?:jpe?g|png)$/i.test(link.href ?? "") ? [link.href!] : []))
    .slice(0, MAX_PHOTOS)
    .map((url) => ({ url, label: "" }));
  const sizeSqm = sizeOf(size);
  const equipment = select(block, "span.tag-on").map(textOf).join("\n");
  return {
    ...noRoom(rentYen),
    ...opening(rows.get("空室予定") ?? "", now),
    label,
    sizeSqm,
    tatami,
    fees: {
      ...(common ? { common: feeIn(common, rentYen, at) } : {}),
      ...(deposit ? { deposit: feeIn(deposit, rentYen, at) } : {}),
    },
    facts: { ...roomFacts(details, equipment), ...known({ size_sqm: sizeSqm }) },
    photos: photos.length ? photos : null,
    ...(/ドミトリ/.test(type) ? { roomType: "dorm" as const } : {}),
    ...(/セミプライベート|相部屋/.test(type) ? { roomType: "shared" as const } : {}),
  };
}

function readRooms(page: PageTree, url: string, now: Date): Fixed {
  const blocks = select(page, "li.room-data");
  const name = normalize(textOf(first(page, "h1")));
  if (!name || blocks.length === 0) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const house = card(name, url, [], {});
  found.houses.push(house);
  found.words.set(house, textOf(page));
  if (blocks.length === 1 && textOf(blocks[0]).includes("現在空室はありません")) {
    found.statedFree = 0;
    return found;
  }
  for (const block of blocks) {
    const room = roomOf(block, now);
    if (!room) {
      found.rejected.push({ why: "a row that was not understood", text: textOf(block) });
      continue;
    }
    found.rooms.push({ ...room, buildingName: name });
    found.words.set(found.rooms.at(-1)!, textOf(block));
  }
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const { pathname, searchParams } = new URL(url);
  if (/^\/our-houses\/?$/.test(pathname)) return readList(page);
  if (HOUSE_PATH.test(pathname) && searchParams.get("viewer") === "rooms") {
    return readRooms(page, url, now);
  }
  return nothing();
}

export const aprilMoon: Site = {
  id: "april-moon",
  name: "april moon",
  hosts: ["aprilmoon.tokyo"],
  // It has no search filters.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/our-houses/`],
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
