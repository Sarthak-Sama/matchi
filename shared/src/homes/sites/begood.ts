import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { Fee } from "../../contracts/fees.js";
import type {
  HouseCard,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
  StationStop,
} from "../../contracts/hunt.js";
import { oncePerStation } from "./find-in-page.js";
import {
  feeIn,
  first,
  known,
  moveIn,
  noRoom,
  select,
  sizeOf,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A house has a page of its own, with its stations and rules, and a second page with a table of
// every room. A list names both, and both are filed under the table's address: a crawl closes a
// room only when the page it opened at its house's address shows every room.

const HOST = "https://bgj.co.jp";
const LIST = `${HOST}/area-search/?rtype_share=1&pagination=1`;
const MAX_PHOTOS = 8;
// Houses whose rent covers everything have no fee or size column.
const NEEDED = ["号室", "部屋状況", "入居可能日", "賃料"];
// The operator also has houses in Osaka, Sapporo and Fukuoka, and no page states an address.
const OUTSIDE_TOKYO =
  /OsakaMetro|大阪|堺筋|御堂筋|谷町|四つ橋|千日前|今里筋|長堀|阪堺|阪急|阪神|南海|近鉄|京阪|札幌|東豊|北\d+条|福岡|西鉄|七隈|箱崎|鹿児島本線|筑肥/i;
const WOMEN_ONLY = /女性(?:専用|限定)(?!フロア|部屋|エリア|階)/;
const MEN_ONLY = /男性(?:専用|限定)(?!フロア|部屋|エリア|階)/;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

const titlePage = (id: string): string => `${HOST}/houses/title/?building_id=${id}`;
const roomsPage = (id: string): string => `${HOST}/houses/rooms-information/?building_id=${id}`;
const idIn = (address: string | null | undefined): string | null =>
  /[?&]building_id=(\w+)/.exec(address ?? "")?.[1] ?? null;

// "東急目黒線 武蔵小山 13分" or "京成本線 京成八幡駅 徒歩9分".
function stopsOf(lines: readonly string[]): StationStop[] {
  const stops = lines
    .filter((line) => !line.includes("バス"))
    .flatMap((line) => [...line.matchAll(/([^\s|]+?)駅?\s+(?:徒歩)?(\d{1,2})分/g)])
    .map((found) => ({ station: found[1]!, walkMinutes: Number(found[2]) }));
  return oncePerStation(stops);
}

const house = (name: string, url: string, stops: StationStop[], facts: FactValues): HouseCard => ({
  name,
  url,
  rentFromYen: null,
  rentToYen: null,
  stops,
  facts,
  homeKind: "share_house",
});

function readList(page: PageTree): Fixed {
  const found: Fixed = nothing();
  found.words = new Map();
  for (const block of select(page, "div.content")) {
    const link = first(first(block, "p.room_title") ?? block, "a");
    const id = idIn(link?.href);
    const access = textOf(first(block, "p.access"));
    if (!link || !id || OUTSIDE_TOKYO.test(access)) continue;
    const stops = stopsOf(access.split(/[|\n]/));
    for (const url of [titlePage(id), roomsPage(id)]) {
      const card = house(textOf(link), url, stops, {});
      found.houses.push(card);
      found.words.set(card, textOf(block));
    }
  }
  return found;
}

// One row of a two-column table, by the name in its first cell.
function tableOf(node: PageTree): Map<string, string> {
  return new Map(
    select(node, "tr").flatMap((row) => {
      const [name, value] = select(row, "td").map(textOf);
      return name && value ? [[name, value] as const] : [];
    }),
  );
}

const sectionNamed = (page: PageTree, title: string): PageTree | undefined =>
  select(page, "div.content_wrap").find((box) => textOf(first(box, "p.heading_title")) === title);

function houseFacts(page: PageTree, stops: StationStop[]): FactValues {
  const rules = tableOf(sectionNamed(page, "管理") ?? page).get("ルール") ?? "";
  const shared = tableOf(sectionNamed(page, "共有施設") ?? page);
  const facts: FactValues = factsIn([rules, ...shared.values()].join("\n"));
  delete facts.women_only;
  delete facts.men_only;
  if (WOMEN_ONLY.test(rules)) facts.women_only = true;
  if (/男性(?:専用|限定)/.test(rules)) facts.women_only = false;
  if (MEN_ONLY.test(rules)) facts.men_only = true;
  if (/無料/.test(shared.get("インターネット") ?? "")) facts.free_internet = true;
  return { ...facts, ...known({ walk_minutes: walkOf(stops) }) };
}

function readTitle(page: PageTree, url: string): Fixed {
  const name = textOf(first(page, "h1.title"));
  const id = idIn(url);
  const access = sectionNamed(page, "交通");
  const lines = access ? select(access, "p").map(textOf) : [];
  if (!name || !id || !access || OUTSIDE_TOKYO.test(lines.join("\n"))) return nothing();
  const stops = stopsOf(lines);
  const card = house(name, roomsPage(id), stops, houseFacts(page, stops));
  return { ...nothing(), houses: [card], words: new Map([[card, textOf(page)]]) };
}

// "募集中" is free, or free from the day shown.
function statusOf(
  status: string,
  date: string,
  now: Date,
): Pick<ReadRoom, "status" | "availableFrom"> | null {
  if (status === "入居中") return { status: "full", availableFrom: null };
  if (status !== "募集中") return null;
  if (!date) return { status: "open", availableFrom: null };
  const when = moveIn(date, now);
  return when.status ? when : null;
}

const monthlyFee = (text: string | undefined, rentYen: number, at: string): { common?: Fee } =>
  text ? { common: feeIn(text, rentYen, at) } : {};

function rowsIn(page: PageTree, box: string): PageTree[] {
  const wrap = first(page, box);
  const rows = wrap ? select(wrap, "li.list_content") : [];
  // A lease of the whole building is listed among its rooms.
  return rows.filter((row) => !textOf(row).includes("一棟"));
}

const columnsOf = (page: PageTree): string[] => {
  const header = first(first(page, "div.all_rooms_wrap") ?? page, "li.list_name");
  return header ? select(header, "p").map(textOf) : [];
};

// A row's cells by the names at the head of the table, leaving out its two links.
function cellsOf(row: PageTree, columns: readonly string[]): Map<string, string> {
  const cells = select(row, "p").filter((cell) => !/_room_link/.test(cell.cls));
  return new Map(cells.map((cell, i) => [columns[i] ?? "", textOf(cell)]));
}

function readRooms(page: PageTree, url: string, now: Date): Fixed {
  const id = idIn(url);
  const side = first(page, "div.information_wrap") ?? page;
  const name = textOf(first(side, "p.place"));
  const columns = columnsOf(page);
  const rows = rowsIn(page, "div.all_rooms_wrap");
  const understood = NEEDED.every((column) => columns.includes(column));
  if (!id || !name || !rows.length || !understood) return nothing();
  if (OUTSIDE_TOKYO.test(textOf(first(side, "p.access")))) return nothing();
  const found: Fixed = { ...nothing(), words: new Map() };
  const picture = first(first(page, "div.archive_content") ?? page, "img")?.src ?? null;
  const at = now.toISOString();
  for (const row of rows) {
    const cells = cellsOf(row, columns);
    const label = cells.get("号室");
    const rentYen = yenIn(cells.get("賃料") ?? "");
    const status = statusOf(cells.get("部屋状況") ?? "", cells.get("入居可能日") ?? "", now);
    const link = first(row, "a")?.href;
    if (!label || !rentYen || !status || !link) {
      found.rejected.push({ why: "a row that was not understood", text: textOf(row) });
      continue;
    }
    const sizeSqm = sizeOf(cells.get("面積") ?? "");
    const room: ReadRoom = {
      ...noRoom(rentYen),
      ...status,
      label,
      sizeSqm,
      url: link,
      buildingName: name,
      fees: monthlyFee(cells.get("共益費"), rentYen, at),
      facts: known({ size_sqm: sizeSqm }),
      previewUrl: status.status === "full" ? null : picture,
    };
    found.rooms.push(room);
    found.words!.set(room, textOf(row));
  }
  const card = house(name, url, [], {});
  found.houses.push(card);
  found.words!.set(card, textOf(side));
  // The page's own list of free rooms, which the whole table must agree with.
  found.statedFree = rowsIn(page, "div.empty_room_wrap").length;
  return found;
}

// A room's own page, read for a closer look: its equipment and pictures.
function readRoom(page: PageTree, now: Date): Fixed {
  const title = /^(.*)\((\S+?)号室\)$/.exec(textOf(first(page, "h1.title")));
  const table = first(page, "div.tab_content");
  const cells = tableOf(table ?? page);
  const rentYen = yenIn(cells.get("月額賃料") ?? "");
  const status = statusOf(cells.get("状況") ?? "", cells.get("入居可能日") ?? "", now);
  if (!title || !table || !rentYen || !status || cells.get("号室") !== title[2]) return nothing();
  const sizeSqm = sizeOf(cells.get("専有面積") ?? "");
  const photos = select(page, "li.image_content").flatMap((item) => {
    const src = first(item, "img")?.src;
    return src ? [{ url: src, label: "" }] : [];
  });
  const room: ReadRoom = {
    ...noRoom(rentYen),
    ...status,
    label: title[2]!,
    sizeSqm,
    buildingName: title[1]!.trim(),
    fees: monthlyFee(cells.get("共益費") ?? "", rentYen, now.toISOString()),
    facts: { ...factsIn(cells.get("部屋設備") ?? ""), ...known({ size_sqm: sizeSqm }) },
    previewUrl: photos[0]?.url ?? null,
    photos: photos.slice(0, MAX_PHOTOS),
  };
  return { ...nothing(), rooms: [room], words: new Map([[room, textOf(table)]]) };
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname.replace(/\/+$/, "");
  if (path === "/area-search") return readList(page);
  if (path === "/houses/title") return readTitle(page, url);
  if (path === "/houses/rooms-information") return readRooms(page, url, now);
  if (path === "/houses/title/room") return readRoom(page, now);
  return nothing();
}

export const begood: Site = {
  id: "begood",
  name: "BeGood",
  hosts: ["bgj.co.jp"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [LIST],
  nextPage: (url) => {
    const next = new URL(url);
    const number = Number(next.searchParams.get("pagination"));
    if (!number) return null;
    next.searchParams.set("pagination", String(number + 1));
    return next.href;
  },
  kindOf: (url) =>
    /^\/houses\/(?:title|rooms-information)(?:\/room)?\/?$/.test(new URL(url).pathname)
      ? "share_house"
      : null,
  fix: readPage,
};
