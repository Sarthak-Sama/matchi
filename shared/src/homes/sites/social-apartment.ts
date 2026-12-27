import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { Fee, Fees } from "../../contracts/fees.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { dateIn, normalize, stopsIn } from "../reader/fields.js";
import {
  feeIn,
  first,
  known,
  linesOf,
  moveIn,
  noRoom,
  select,
  sizeOf,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A list of every house, a page for each with its free rooms, and a page for each free room with
// every fee. A crawl reads the houses; a closer look reads a room.

const HOST = "https://www.social-apartment.com";
// The operator also runs houses in Kansai, which its addresses tell apart.
const HOUSE_PATH = /^\/builds\/(?:tokyo|kanagawa|chiba|saitama)\/[\w-]+\/view\/\d+\/?$/;
const ROOM_PATH =
  /^\/builds\/(?:tokyo|kanagawa|chiba|saitama)\/[\w-]+\/view\/room\/\d+\/[\w-]+\/?$/;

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

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const block of select(page, "div.building-card-component")) {
    const path = first(block, "a")?.href ?? "";
    const name = textOf(first(block, "div.building-card-component__building-detail-name"));
    if (!name || !HOUSE_PATH.test(path)) continue;
    const access = select(block, "div.building-card-component__building-access-information");
    const stops = stopsIn(access.map((line) => textOf(line).replaceAll("\n", "")).join("\n"));
    const house = card(normalize(name), `${HOST}${path}`, stops, {});
    found.houses.push(house);
    found.words.set(house, textOf(block));
  }
  return found;
}

// A table's rows by label. A label's first line is its name; the rest explains it.
function rowsOf(tables: readonly PageTree[]): Map<string, PageTree> {
  return new Map(
    tables
      .flatMap((table) => select(table, "div.outline-component__row"))
      .flatMap((row) => {
        const label = linesOf(first(row, "div.outline-component__label"))[0];
        const content = first(row, "div.outline-component__content");
        return label && content ? [[label, content] as const] : [];
      }),
  );
}

interface House {
  name: string;
  address: string | null;
  stops: HouseCard["stops"];
  facts: FactValues;
  builtYear: number | null;
  // Set where the company only brokers the house and says what that costs.
  agencyTerms: string | undefined;
}

function houseOf(page: PageTree, name: string): House | null {
  const tables = select(page, "div.outline-component__table");
  const rows = rowsOf(tables);
  const said = (label: string): string => textOf(rows.get(label)).replaceAll("\n", " ");
  if (!name || !said("所在地")) return null;
  const stops = stopsIn(linesOf(rows.get("アクセス")).join("\n"));
  const builtYear = Number(/(\d{4})年/.exec(said("築年"))?.[1]) || null;
  const has = (label: string): boolean | undefined =>
    ({ 有: true, 無: false })[said(label) as "有" | "無"];
  const facts: FactValues = {
    ...factsIn(said("2人入居") ? `2人入居${said("2人入居")}` : ""),
    ...known({ walk_minutes: walkOf(stops), built_year: builtYear }),
  };
  const parking = {
    car_parking: has("駐車場"),
    motorbike_parking: has("バイク駐車場"),
    bicycle_parking: has("自転車駐輪場"),
  };
  for (const [fact, value] of Object.entries(parking))
    if (value !== undefined) facts[fact as keyof typeof parking] = value;
  const agency = /仲介手数料\s*[:：]?\s*賃料\s*[\d.]+\s*ヶ月分?(?:\(\+税\))?/.exec(
    said("備考"),
  )?.[0];
  return {
    name,
    address: said("所在地"),
    stops,
    facts,
    builtYear,
    agencyTerms: agency,
  };
}

// "即入居可能", or "1月下旬入居可能" with no year.
function opening(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  const said = moveIn(text, now);
  if (said.status) return said;
  const day = dateIn(text, now);
  return day ? moveIn(day.replaceAll("-", "/"), now) : said;
}

// A brokered house's fee is a month's rent before tax, and is kept before tax.
function agencyFee(house: House, rentYen: number, at: string): { agency?: Fee } {
  const months = /([\d.]+)\s*ヶ月/.exec(house.agencyTerms ?? "")?.[1];
  if (!months) return {};
  return {
    agency: { state: "known", yen: Math.round(Number(months) * rentYen), from: "listing", at },
  };
}

function roomOf(house: House, rentYen: number, sizeSqm: number | null, now: Date): ReadRoom {
  return {
    ...noRoom(rentYen),
    sizeSqm,
    stops: house.stops,
    address: house.address,
    buildingName: house.name,
    builtYear: house.builtYear,
    facts: { ...house.facts, ...known({ size_sqm: sizeSqm }) },
    pageTerms: house.agencyTerms,
    fees: agencyFee(house, rentYen, now.toISOString()),
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page, normalize(textOf(first(page, "h1"))));
  const list = first(page, "section.room-list-component");
  if (!house || !list) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = card(house.name, url, house.stops, house.facts);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  if (first(list, "div.room-list-component__no-rooms")) found.statedFree = 0;
  const at = now.toISOString();
  for (const row of select(list, "div.room-list-component__room")) {
    const cell = (name: string): string => textOf(first(row, `div.room-list-component__${name}`));
    const label = cell("room-unit-number");
    const rentYen = yenIn(cell("room-amount"));
    const link = first(row, "a")?.href;
    const [layout = "", size = ""] = select(row, "div.room-list-component__room-detail").map(
      textOf,
    );
    if (!label || !rentYen || !link) {
      found.rejected.push({ why: "a row that was not understood", text: textOf(row) });
      continue;
    }
    const base = roomOf(house, rentYen, sizeOf(size), now);
    const common = cell("room-management-cost");
    const room: ReadRoom = {
      ...base,
      ...opening(cell("room-availability-date"), now),
      label,
      layout: layout || null,
      url: link,
      fees: { ...base.fees, ...(common ? { common: feeIn(common, rentYen, at) } : {}) },
    };
    found.rooms.push(room);
    found.words.set(room, `${textOf(row)}\n${house.agencyTerms ?? ""}`);
  }
  return found;
}

// A campaign strikes the usual key money through and asks for conditions, so the usual one counts.
function keyMoneyIn(cell: PageTree): string {
  if (!first(cell, "div.room__on-campaign-cost")) return textOf(cell);
  const usual = select(cell, "span").find((span) => !span.cls.includes("room__table-note"));
  return textOf(usual);
}

function readRoom(page: PageTree, now: Date): Fixed {
  const house = houseOf(page, normalize(textOf(first(page, "h2.room__building-name"))));
  const label = /^(\S+?)号室$/.exec(textOf(first(page, "div.room_unit-number")))?.[1];
  const tables = select(page, "div.room__table");
  const rows = rowsOf(tables);
  const said = (name: string): string => textOf(rows.get(name)).replaceAll("\n", "");
  const rentYen = yenIn(said("賃料"));
  if (!house || !label || !rentYen) return nothing();
  const at = now.toISOString();
  const keyMoney = rows.get("礼金");
  const stated: Partial<Record<keyof Fees, string>> = {
    common: said("管理費"),
    // The management fee covers only the shared areas, so 0円 here means the operator charges
    // nothing, not that a resident pays nothing.
    utilities: yenIn(said("水道光熱費")) ? said("水道光熱費") : "",
    deposit: said("敷金・保証金"),
    key_money: keyMoney ? keyMoneyIn(keyMoney) : "",
  };
  const base = roomOf(house, rentYen, sizeOf(said("専有面積")), now);
  const fees = { ...base.fees };
  for (const [key, text] of Object.entries(stated))
    if (text) fees[key as keyof Fees] = feeIn(text, rentYen, at);
  const furniture = said("備え付け家具");
  const facing = said("方角");
  const room: ReadRoom = {
    ...base,
    ...opening(said("入居可能日"), now),
    label,
    layout: textOf(first(page, "div.room__detail-content")) || null,
    fees,
    facts: {
      ...base.facts,
      ...factsIn(furniture),
      ...(furniture ? { furnished: true } : {}),
      ...(facing ? { south_facing: facing.includes("南") } : {}),
    },
  };
  const words = [label, ...tables.map(textOf), house.agencyTerms ?? ""].join("\n");
  return { ...nothing(), rooms: [room], words: new Map([[room, words]]) };
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (/^\/builds\/?$/.test(path)) return readList(page);
  if (HOUSE_PATH.test(path)) return readHouse(page, url, now);
  if (ROOM_PATH.test(path)) return readRoom(page, now);
  return nothing();
}

export const socialApartment: Site = {
  id: "social-apartment",
  name: "Social Apartment",
  hosts: ["social-apartment.com"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/builds`],
  kindOf: (url) => {
    const path = new URL(url).pathname;
    return HOUSE_PATH.test(path) || ROOM_PATH.test(path) ? "share_house" : null;
  },
  fix: readPage,
};
