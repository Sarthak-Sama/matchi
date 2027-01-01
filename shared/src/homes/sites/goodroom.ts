import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fee, Fees } from "../../contracts/fees.js";
import type {
  HuntBrief,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
  StationStop,
} from "../../contracts/hunt.js";
import { meetsLayout } from "../../domain/layout.js";
import { normalize } from "../reader/fields.js";
import { children, select, textOf, textsOf } from "./find-in-page.js";

// Flats chosen for their design. A list page shows rent, deposit and key money for each free room;
// the room's own page adds the monthly fee, the other one-off fees, pictures and equipment.

const SEARCH = "https://www.goodrooms.jp/search?type=rental";
const TOKYO = "8113";
const ROOM_PATH = /^\/[a-z]+\/detail\/\d+\/(\d+)\/?$/;
const MOST_PHOTOS = 8;

// Its own filter codes. It drops a code it does not know from the search it shows back.
const CODES: Partial<Record<FactKey, string>> = {
  separate_bath_toilet: "BATH_TOILET_SEPARATE",
  washstand: "INDEPENDENT_WASHBASIN",
  reheating_bath: "REHEATING_BATH",
  bathroom_dryer: "BATHROOM_DRYER",
  system_kitchen: "SYSTEM_KITCHEN",
  two_burners: "TWO_OR_MORE_BURNERS",
  gas_stove: "GAS_STOVE_OK",
  induction: "IH_STOVE",
  aircon: "AIR_CONDITIONER",
  south_facing: "SOUTH_FACING",
  corner: "CORNER_ROOM",
  top_floor: "TOP_FLOOR",
  indoor_washer: "INDOOR_WASHER_SPACE",
  furnished: "FURNITURE_AND_APPLIANCES",
  appliances: "FURNITURE_AND_APPLIANCES",
  renovated: "RENOVATED",
  designer: "DESIGNERS",
  free_internet: "FREE_INTERNET",
  lift: "ELEVATOR",
  auto_lock: "AUTO_LOCK",
  video_intercom: "VIDEO_INTERCOM",
  delivery_box: "DELIVERY_BOX",
  city_gas: "CITY_GAS",
  pets_ok: "PET_OK",
  instruments_ok: "MUSICAL_INSTRUMENTS_OK",
  office_ok: "SOHO_OK",
  free_rent: "FREE_RENT",
};

const FILTERS = ["1R", "1K", "1DK", "1LDK", "2K", "2DK", "2LDK", "3K", "3DK", "3LDK"];

// Two people take one bedroom or more; friends take a bedroom each. It has no filter past 3LDK.
function layoutsFor({ party, layouts }: HuntBrief): string[] {
  if (layouts) return FILTERS.filter((name) => meetsLayout(name, layouts));
  const own = party.ownDoors === true && party.people > 1;
  const bedrooms = own ? (party.bedrooms ?? party.people) : (party.bedrooms ?? 1);
  if (bedrooms > 3) return [];
  if (bedrooms === 3) return ["3K", "3DK", "3LDK"];
  const two = ["2K", "2DK", "2LDK", "3K", "3DK", "3LDK"];
  if (bedrooms === 2) return two;
  return party.people > 1 ? ["1LDK", ...two] : [];
}

function search(brief: HuntBrief, fromYen: number | null, toYen: number | null) {
  if (brief.kinds.length > 0 && !brief.kinds.includes("apartment")) return [];
  const cities = brief.wards
    .filter((ward) => ward.startsWith("13"))
    .map((ward) => TOKYO + ward.slice(2));
  if (brief.wards.length > 0 && cities.length === 0) return [];
  const musts = brief.wishes.filter((wish) => wish.strength === "must");
  const features = new Set(musts.flatMap(({ fact }) => CODES[fact] ?? []));
  const size = musts.find((wish) => wish.fact === "size_sqm")?.min;
  const walk = musts.find((wish) => wish.fact === "walk_minutes")?.max;
  const layouts = layoutsFor(brief);
  // The prefecture and a ward together mean either, so a ward goes alone.
  const parts = [cities.length ? `city=${cities.join(",")}` : `pref=${TOKYO}`];
  if (fromYen !== null) parts.push(`min=${fromYen}`);
  if (toYen !== null) parts.push(`max=${toYen}`);
  // The site has one code for the three smallest layouts and ignores their own names.
  const codes = layouts.map((name) => (/^1(?:R|K|DK)$/.test(name) ? "1R1K" : name));
  if (codes.length) parts.push(`layout=${[...new Set(codes)].join(",")}`);
  if (size !== undefined) parts.push(`sqmMin=${Math.floor(size)}`);
  if (walk !== undefined) parts.push(`walk=${walk}`);
  if (features.size) parts.push(`rentalFeature=${[...features].join(",")}`);
  const wards = cities.length === 1 ? "1 ward" : `${cities.length} wards`;
  const where = cities.length ? wards : "Tokyo";
  const up = toYen === null ? "" : ` up to ¥${toYen.toLocaleString("en-US")} before fees`;
  return [
    { url: `${SEARCH}&${parts.join("&")}`, covers: `Free flats at goodroom in ${where}${up}` },
  ];
}

const yen = (text: string): number => Number(text.replace(/,/g, ""));

// "1ヶ月" of the rent, a sum in yen, or "なし".
function amount(text: string | undefined, rentYen: number, at: string): Fee | null {
  if (!text) return null;
  const found = /([\d.,]+)\s*(ヶ月|か月|カ月|円)/.exec(text);
  if (!found) return /なし|不要/.test(text) ? { state: "zero", from: "listing", at } : null;
  const value = found[2] === "円" ? yen(found[1]!) : Math.round(Number(found[1]) * rentYen);
  return value > 0
    ? { state: "known", yen: value, from: "listing", at }
    : { state: "zero", from: "listing", at };
}

const after = (label: string): RegExp =>
  new RegExp(`${label}\\s*:?\\s*(なし|[\\d.]+\\s*(?:ヶ月|か月|カ月)|[\\d,]+\\s*円)`);

function stopsIn(text: string): StationStop[] {
  const found = /([^\s|]+?)駅\s*徒歩\s*(\d{1,3})\s*分/.exec(text);
  return found ? [{ station: found[1]!, walkMinutes: Number(found[2]) }] : [];
}

function sizeFacts(sizeSqm: number | null, stops: StationStop[]): FactValues {
  const facts: FactValues = {};
  if (sizeSqm !== null) facts.size_sqm = sizeSqm;
  if (stops[0]?.walkMinutes != null) facts.walk_minutes = stops[0].walkMinutes;
  return facts;
}

// Pictures of this room, one of each whatever size it is served in.
function photosOf(node: PageTree, id: string): { url: string; label: string }[] {
  const own = new RegExp(`/rental_room(?:_coverage)?/${id}/`);
  const found = new Map<string, string>();
  for (const { src } of select(node, "img")) {
    if (!src || !own.test(src)) continue;
    const key = src.replace(/\/d\d+x\d+\/.*$/, "");
    if (!found.has(key)) found.set(key, src);
  }
  return [...found.values()].slice(0, MOST_PHOTOS).map((url) => ({ url, label: "" }));
}

function baseRoom(rentYen: number): ReadRoom {
  return {
    label: null,
    layout: null,
    sizeSqm: null,
    tatami: null,
    rentYen,
    fees: {},
    statedTotalYen: null,
    status: null,
    availableFrom: null,
    stops: [],
    address: null,
    url: null,
    facts: {},
    bedroomsTatami: null,
    planUrl: null,
    previewUrl: null,
    photos: [],
    advertiser: null,
    updatedOn: null,
    buildingName: null,
    minMonths: null,
  };
}

const sizeIn = (text: string): number | null => {
  const found = /([\d.]+)\s*(?:㎡|m²|m2)/.exec(text)?.[1];
  return found ? Number(found) : null;
};

const roomNumber = (text: string): string | null =>
  /^([A-Z]?-?\d{2,5}[A-Z]?)(?:号室)?$/.exec(text)?.[1] ?? null;

function listRoom(card: PageTree, link: PageTree, url: string, at: string): ReadRoom | null {
  const id = ROOM_PATH.exec(new URL(link.href!, url).pathname)?.[1];
  const text = textOf(link);
  const rent = /[¥￥]\s*([\d,]+)/.exec(text)?.[1];
  if (!id || !rent) return null;
  const rentYen = yen(rent);
  const spec = textsOf(link, "p").find((p) => p.includes("㎡")) ?? "";
  const sizeSqm = sizeIn(spec);
  const stops = stopsIn(textOf(card));
  const fees: Partial<Fees> = {};
  const deposit = amount(after("敷金\\s*敷?").exec(text)?.[1], rentYen, at);
  const keyMoney = amount(after("礼金\\s*礼?").exec(text)?.[1], rentYen, at);
  if (deposit) fees.deposit = deposit;
  if (keyMoney) fees.key_money = keyMoney;
  const photos = photosOf(card, id);
  return {
    ...baseRoom(rentYen),
    // Its number, or the title the site gives it. Either tells one card from another.
    label: normalize(textOf(select(link, "span")[0])) || null,
    layout: spec.split("/")[0]?.trim() || null,
    sizeSqm,
    fees,
    stops,
    url: new URL(link.href!, url).href,
    facts: sizeFacts(sizeSqm, stops),
    previewUrl: photos[0]?.url ?? null,
    photos,
    buildingName: normalize(textOf(select(card, "h3")[0])) || null,
  };
}

function readList(page: PageTree, url: string): ReadResult {
  const at = new Date().toISOString();
  // A rental building's card holds a second card. Monthly stays, shown between them, do not.
  const cards = select(page, "article").filter((card) => select(card, "article").length > 0);
  const links = cards.flatMap((card) =>
    select(card, "a")
      .filter((a) => a.href && textOf(a).includes("㎡") && textOf(a).includes("¥"))
      .map((link) => ({ card, link })),
  );
  const rooms = links.flatMap(({ card, link }) => listRoom(card, link, url, at) ?? []);
  return { rooms, houses: [], statedFree: null, rejected: [] };
}

const holding = (page: PageTree, selector: string, title: string): PageTree | undefined =>
  select(page, "div")
    .concat(select(page, "section"))
    .find((node) => children(node).some((c) => c.tag === selector && textOf(c) === title));

// The table of terms: each row a name and what it says.
function termsTable(page: PageTree): Map<string, string> {
  const found = new Map<string, string>();
  for (const row of select(page, "dl").flatMap(children)) {
    const name = textOf(select(row, "dt")[0]);
    if (name && !found.has(name)) found.set(name, textOf(select(row, "dd")[0]));
  }
  return found;
}

function dateIn(text: string): string | null {
  const found = /(\d{4})年\s*(\d{1,2})月\s*(?:(\d{1,2})日|(上旬|中旬|下旬))?/.exec(text);
  if (!found) return null;
  const [, year, month, day, part] = found;
  const inPart = { 上旬: "1", 中旬: "11", 下旬: "21" }[part ?? "上旬"]!;
  return `${year}-${month!.padStart(2, "0")}-${(day ?? inPart).padStart(2, "0")}`;
}

function detailFees(page: PageTree, rentYen: number, at: string): Partial<Fees> {
  const head = textOf(page);
  const lines = textsOf(page, "span.whitespace-pre-line").map(normalize);
  const terms = lines.join("\n");
  const fees: Partial<Fees> = {};
  const cleaning = /クリーニング[^\d\n]{0,12}?([\d,]+)\s*円/.exec(terms)?.[0];
  const found = {
    common: after("管理費").exec(head)?.[1],
    deposit: after("敷金\\s*敷?").exec(head)?.[1],
    key_money: after("礼金\\s*礼?").exec(head)?.[1],
    agency: after("仲介手数料\\s*仲?").exec(head)?.[1],
    renewal: after("更新料").exec(terms)?.[1],
    contract: after("鍵交換費用").exec(terms)?.[1],
    cleaning,
  };
  for (const [key, text] of Object.entries(found)) {
    const fee = amount(text, rentYen, at);
    if (fee) fees[key as keyof Fees] = fee;
  }
  // "Not needed" with anything written after it says nothing certain.
  if (lines.some((line) => /^保証会社\(不要\)\s*$/.test(line)))
    fees.guarantor = { state: "zero", from: "listing", at };
  return fees;
}

function detailFacts(page: PageTree, terms: Map<string, string>): FactValues {
  const list = holding(page, "h2", "設備・サービス");
  const stated = (list ? textsOf(list, "li") : []).map((item) => factsIn(item));
  const facts: FactValues = Object.assign({}, ...stated);
  const facing = terms.get("向き");
  if (facing) facts.south_facing = facing.includes("南");
  const floor = /^(\d{1,2})階/.exec(terms.get("所在階") ?? "")?.[1];
  if (floor) facts.floor = Number(floor);
  const contract = terms.get("契約形態") ?? "";
  if (/定期/.test(contract)) facts.fixed_term = true;
  else if (/普通/.test(contract)) facts.fixed_term = false;
  return facts;
}

function readRoom(page: PageTree, url: string): ReadResult {
  const nothing: ReadResult = { rooms: [], houses: [], statedFree: null, rejected: [] };
  const id = ROOM_PATH.exec(new URL(url).pathname)?.[1];
  const rent = /家賃\s*([\d,]+)\s*円/.exec(textOf(page))?.[1];
  const paragraphs = textsOf(page, "p");
  const spec = paragraphs.find((p) => /^[^|・]*\/\s*[\d.]+\s*㎡$/.test(p));
  if (!id || !rent || !spec) return nothing;
  const at = new Date().toISOString();
  const rentYen = yen(rent);
  const terms = termsTable(page);
  const parts = spec.split("/").map((part) => part.trim());
  const sizeSqm = sizeIn(spec);
  const stops = stopsIn(paragraphs.find((p) => /駅\s*徒歩/.test(p)) ?? "");
  const builtYear = Number(/(\d{4})年/.exec(terms.get("築年月") ?? "")?.[1]) || null;
  const updatedOn = dateIn(terms.get("情報更新日") ?? "");
  const moveIn = terms.get("入居") ?? "";
  const isNow = moveIn.startsWith("即");
  const from = dateIn(moveIn);
  let status: ReadRoom["status"] = null;
  if (isNow) status = "open";
  else if (from) status = "soon";
  // The building's own name is by the map link; the heading is often a slogan.
  const byMap = select(page, "div").find((div) => children(div).some((c) => c.href === "#access"));
  const name = textsOf(byMap ?? page, byMap ? "p" : "h1")[0] ?? "";
  const agency = select(page, "div").find((div) =>
    children(div).some((c) => textOf(c) === "取扱不動産会社"),
  );
  const facts = { ...detailFacts(page, terms), ...sizeFacts(sizeSqm, stops) };
  if (builtYear !== null) facts.built_year = builtYear;
  if (isNow) facts.move_in_now = true;
  const photos = photosOf(page, id);
  const room: ReadRoom = {
    ...baseRoom(rentYen),
    label: parts.length === 3 ? roomNumber(parts[0]!) : null,
    layout: parts.at(-2) ?? null,
    sizeSqm,
    fees: detailFees(page, rentYen, at),
    status,
    availableFrom: isNow ? updatedOn : from,
    stops,
    address: paragraphs.find((p) => p.startsWith("東京都")) ?? null,
    facts,
    previewUrl: photos[0]?.url ?? null,
    photos,
    advertiser: agency ? (textsOf(agency, "a")[0] ?? null) : null,
    updatedOn,
    builtYear,
    buildingName: normalize(name) || null,
  };
  return { ...nothing, rooms: [room] };
}

export const goodroom: Site = {
  id: "goodroom",
  name: "goodroom",
  hosts: ["www.goodrooms.jp"],
  codes: CODES,
  addresses: (brief) => search(brief, null, brief.budgetYen),
  band: search,
  nextPage(url) {
    const found = /&page=(\d+)/.exec(url);
    if (!url.startsWith(SEARCH)) return null;
    return found ? url.replace(found[0], `&page=${Number(found[1]) + 1}`) : `${url}&page=2`;
  },
  kindOf: (url) => (ROOM_PATH.test(new URL(url).pathname) ? "apartment" : null),
  fix: (page, _read, url) =>
    ROOM_PATH.test(new URL(url).pathname) ? readRoom(page, url) : readList(page, url),
};
