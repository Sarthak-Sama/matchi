import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HuntBrief, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { bedroomsOf, layoutIn, stopsIn } from "../reader/fields.js";
import { children, oncePerStation } from "./find-in-page.js";
import {
  bedroomsNeeded,
  builtFrom,
  feeIn,
  first,
  floorOf,
  hasClass,
  known,
  moveIn,
  mustWishes,
  noRoom,
  onePerFlat,
  select,
  sizeOf,
  slashDay,
  sumOf,
  textOf,
  walkOf,
  wantsFlats,
  yenIn,
} from "./tree-find.js";

const ORIGIN = "https://www.chintai.net";
const LIST_PATH = /^\/list\/area\/tokyo\/\d{5}\/$/;
const ROOM_PATH = /^\/detail\/bk\/[0-9A-Z]+\/$/;

// Their own tick boxes, as the search form names them.
const TICKS: Partial<Record<FactKey, string>> = {
  south_facing: "A5",
  corner: "A1",
  top_floor: "A4",
  system_kitchen: "B1",
  gas_stove: "B2",
  induction: "B3",
  two_burners: "B4",
  separate_bath_toilet: "C2",
  reheating_bath: "C3",
  bathroom_dryer: "C4",
  washstand: "C5",
  closet: "D1",
  walk_in_closet: "D2",
  video_intercom: "E1",
  delivery_box: "E2",
  auto_lock: "E3",
  cameras: "E4",
  free_internet: "F5",
  aircon: "G1",
  floor_heating: "G2",
  loft: "H1",
  indoor_washer: "H2",
  barrier_free: "H3",
  balcony: "H5",
  furnished: "H7",
  renovated: "H8",
  lift: "I2",
  city_gas: "I3",
  quake_resistant: "I4",
  car_parking: "J1",
  bicycle_parking: "J4",
  motorbike_parking: "J5",
  move_in_now: "K1",
  piano_ok: "K2",
  instruments_ok: "K3",
  office_ok: "K4",
  women_only: "K5",
  older_people_ok: "K6",
  pets_ok: "K8",
  // Their label: two people, room sharing included.
  two_people_ok: "KB",
  friends_may_share: "KB",
};
const CODES: Partial<Record<FactKey, string>> = {
  ...Object.fromEntries(Object.entries(TICKS).map(([fact, tick]) => [fact, `kj=${tick}`])),
  floor: "kj=A3",
  bedrooms: "m",
  built_year: "cn",
  walk_minutes: "j",
  size_sqm: "sf",
};

const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);

// The values their menus offer. Rent is in thousands of yen.
const RENTS = [...range(40, 95, 5), ...range(100, 200, 10), 250, 300, 400, 500, 1000];
const SIZES = [...range(10, 55, 5), ...range(60, 200, 10)];
const WALKS = [3, 5, 7, 10, 15, 20];
const AGES = [0, 1, 2, 3, 5, 7, 10, 15, 20, 25, 30];
const LAYOUTS: readonly (readonly [code: string, bedrooms: number])[] = [
  ["1", 1],
  ["2", 1],
  ["3", 1],
  ["4", 1],
  ["5", 2],
  ["6", 2],
  ["7", 2],
  ["8", 3],
  ["9", 3],
  ["A", 3],
  ["B", 4],
  ["C", 4],
  ["D", 4],
  ["E", 5],
  ["F", 5],
];

function layoutParams(brief: HuntBrief): string[] {
  const least = bedroomsNeeded(brief) ?? 0;
  const most = mustWishes(brief).get("bedrooms")?.max ?? Infinity;
  if (least <= 1 && most === Infinity) return [];
  return LAYOUTS.filter(([, n]) => n >= least && n <= most).map(([code]) => `m=${code}`);
}

function rangeParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const params: string[] = [];
  const add = (name: string, value: number | undefined) => {
    if (value !== undefined) params.push(`${name}=${value}`);
  };
  const size = musts.get("size_sqm");
  add("sf", SIZES.filter((s) => s <= (size?.min ?? 0)).at(-1));
  add("st", size?.max === undefined ? undefined : SIZES.find((s) => s >= size.max!));
  const built = musts.get("built_year")?.min;
  const age = built === undefined ? undefined : new Date().getFullYear() - built;
  add("cn", age === undefined ? undefined : AGES.find((years) => years >= age));
  const walk = musts.get("walk_minutes")?.max;
  add("j", walk === undefined ? undefined : WALKS.find((minutes) => minutes >= walk));
  return params;
}

function tickParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const ticks = [...musts.keys()].flatMap((fact) => TICKS[fact] ?? []);
  if ((musts.get("floor")?.min ?? 0) >= 2) ticks.push("A3");
  return [...new Set(ticks)].map((tick) => `kj=${tick}`);
}

function listsBetween(brief: HuntBrief, fromYen: number | null, toYen: number | null) {
  if (!wantsFlats(brief)) return [];
  const from = RENTS.filter((k) => k * 1000 <= (fromYen ?? 0)).at(-1);
  const to = toYen === null ? undefined : RENTS.find((k) => k * 1000 >= toYen);
  const houses = brief.kinds.length > 0 && brief.kinds.every((kind) => kind === "house");
  const query = [
    ...(from ? [`cf=${from}`] : []),
    ...(to ? [`ct=${to}`] : []),
    // The rent limits count the monthly fee.
    "cd=1",
    ...layoutParams(brief),
    ...rangeParams(brief),
    ...(houses ? ["sb=3"] : []),
    ...tickParams(brief),
  ].join("&");
  return brief.wards.map((ward) => ({
    url: `${ORIGIN}/list/area/tokyo/${ward}/?${query}`,
    covers: `Flats in ward ${ward}`,
  }));
}

const addresses = (brief: HuntBrief) => listsBetween(brief, null, brief.budgetYen);

function nextPage(url: string): string | null {
  if (!LIST_PATH.test(new URL(url).pathname)) return null;
  const page = /&p=(\d+)/.exec(url);
  return page ? url.replace(page[0], `&p=${Number(page[1]) + 1}`) : `${url}&p=2`;
}

const absolute = (href: string | null | undefined): string | null =>
  href ? new URL(href, ORIGIN).href : null;

// A building they have no name for is called after its line, town, height and age.
const nameOf = (text: string): string | null =>
  !text || /\d+階建\s*(?:1年未満|新築|築\d+年)$/.test(text) ? null : text;

const builtOf = (text: string, now: Date): number | null =>
  /1年未満|新築/.test(text) ? now.getFullYear() : builtFrom(text, now);

// "なし", "(10,000円)" or "(管理費等なし)".
const moneyFee = (text: string, rentYen: number, at: string) =>
  feeIn(text.replace(/[()]|管理費等/g, ""), rentYen, at);

function stopsFrom(lines: string): ReadRoom["stops"] {
  const stops = oncePerStation(stopsIn(lines).filter((stop) => stop.walkMinutes !== null));
  return stops.length ? stops : null;
}

function numbersOf(room: Pick<ReadRoom, "sizeSqm" | "floor" | "layout" | "stops" | "builtYear">) {
  return known({
    size_sqm: room.sizeSqm,
    floor: room.floor,
    built_year: room.builtYear,
    bedrooms: bedroomsOf(room.layout),
    walk_minutes: walkOf(room.stops),
  });
}

interface Building {
  // Chome, age and height: what two shops' adverts of one building share.
  id: string;
  name: string | null;
  address: string | null;
  stops: ReadRoom["stops"];
  builtYear: number | null;
  outside: string | null;
  words: string;
}

function buildingOf(section: PageTree, now: Date): Building {
  const head = first(section, "div.c-building__header") ?? section;
  const rows = select(head, "div.c-building__meta-row");
  const area = rows.find((row) => first(row, "span.c-building__meta-icon--area"));
  const about = textOf(first(first(head, "div.c-building__meta-row--corporate") ?? head, "p"));
  const address = textOf(area && first(area, "p")).replace(/\s+/g, "") || null;
  const builtYear = builtOf(about.split("/")[0]!, now);
  const station = textOf(first(head, "span.c-building__meta-station"));
  const walk = textOf(first(head, "span.c-building__meta-walk"));
  const height = /(\d+)階建/.exec(about)?.[1] ?? "";
  return {
    id: [address, builtYear, height].join("|"),
    name: nameOf(textOf(first(head, "h2.c-building__name"))),
    address,
    stops: stopsFrom(`${station} ${walk}`),
    builtYear,
    outside: absolute(first(first(head, "div.c-building__thumb") ?? head, "img")?.src),
    words: textOf(head),
  };
}

function listFees(row: PageTree, rentYen: number, at: string): Partial<Fees> {
  const common = textOf(first(row, "p.c-cassette-list__price-sub"));
  const fees: Partial<Fees> = { common: moneyFee(common, rentYen, at) };
  for (const line of select(row, "div.c-cassette-list__deposit-row")) {
    const badge = textOf(first(line, "span.c-cassette-list__deposit-badge"));
    const value = textOf(first(line, "span.c-cassette-list__deposit-text"));
    if (badge === "敷") fees.deposit = moneyFee(value, rentYen, at);
    if (badge === "礼") fees.key_money = moneyFee(value, rentYen, at);
  }
  return fees;
}

function listRoom(row: PageTree, building: Building, now: Date): ReadRoom | null {
  const link = first(row, "a.c-cassette-list__overlay");
  const rentYen = yenIn(textOf(first(row, "div.c-cassette-list__price-main")));
  const url = ROOM_PATH.test(link?.href ?? "") ? absolute(link!.href) : null;
  if (!rentYen || !url) return null;
  const spec = first(row, "div.c-cassette-list__spec");
  const layoutCell =
    spec && children(spec).find((cell) => !hasClass(cell, "c-cassette-list__area"));
  const place = textOf(first(row, "div.c-cassette-list__room")).replace(/\s+/g, "");
  const [, number = null, floorText = place] = /^(.+?)号室(.*)$/.exec(place) ?? [];
  const read = {
    layout: layoutIn(textOf(layoutCell)),
    sizeSqm: sizeOf(textOf(first(row, "span.c-cassette-list__area"))),
    floor: floorOf(floorText),
    builtYear: building.builtYear,
    stops: building.stops,
  };
  const tags = select(row, "span.c-cassette-list__tag")
    .map((tag) => textOf(tag))
    .join("\n");
  return {
    ...noRoom(rentYen),
    ...read,
    label: number && !number.includes("*") ? number : null,
    fees: listFees(row, rentYen, now.toISOString()),
    address: building.address,
    url,
    facts: { ...factsIn(tags), ...numbersOf(read) },
    previewUrl: building.outside,
    advertiser: textOf(first(row, "a.c-cassette-list__store-link")) || null,
    buildingName: building.name,
  };
}

const monthly = (room: ReadRoom): number => room.rentYen + sumOf(room.fees, "common");

const betterTerms = (a: ReadRoom, b: ReadRoom): number =>
  monthly(a) - monthly(b) ||
  sumOf(a.fees, "deposit", "key_money") - sumOf(b.fees, "deposit", "key_money");

// Every shop that lets a flat advertises it. A flat with a number is one home; where the number is
// hidden, rows from different shops that agree on every figure are one home.
function onePerRoom(rows: readonly (readonly [ReadRoom, Building])[]): ReadRoom[] {
  const of = new Map(rows);
  const keyOf = (room: ReadRoom): string => {
    const { label, floor, layout, sizeSqm, fees } = room;
    const terms = [monthly(room), sumOf(fees, "deposit"), sumOf(fees, "key_money")];
    return [of.get(room)!.id, label, floor, layout, sizeSqm, ...(label ? [] : terms)].join("|");
  };
  const shopOf = (room: ReadRoom): string | null => (room.label ? room.url : room.advertiser);
  return onePerFlat([...of.keys()], keyOf, shopOf, betterTerms);
}

// Only the rooms each building shows. The ones behind "残りN件" are not read.
function readList(page: PageTree, now: Date) {
  const words = new Map<ReadRoom, string>();
  const rejected: ReadResult["rejected"] = [];
  const found: [ReadRoom, Building][] = [];
  for (const section of select(page, "section.c-building")) {
    const building = buildingOf(section, now);
    for (const row of select(section, "article.c-cassette-list")) {
      const room = listRoom(row, building, now);
      if (!room) rejected.push({ why: "no clear rent", text: textOf(row).slice(0, 200) });
      else {
        found.push([room, building]);
        words.set(room, `${building.words}\n${textOf(row)}`);
      }
    }
  }
  return { rooms: onePerRoom(found), houses: [], statedFree: null, rejected, words };
}

// Each cell of the summary table and each row of the detail lists, by its label.
function detailRows(page: PageTree): Map<string, PageTree> {
  const rows = new Map<string, PageTree>();
  for (const cell of select(page, "div.p-detail-sub__cell")) {
    const value = first(cell, "span.p-detail-sub__cell-value");
    if (value) rows.set(textOf(first(cell, "span.p-detail-sub__cell-label")), value);
  }
  for (const item of select(page, "div.c-room-detail-info__item")) {
    const value = first(item, "dd");
    if (value) rows.set(textOf(first(item, "dt")), value);
  }
  return rows;
}

const OTHER_FEES = [
  ["cleaning", /(?:室内清掃費用|クリーニング[^:()/]{0,8}):\s*([\d,.]+\s*万?円)/],
  ["contract", /(?:事務手数料|契約事務手数料):\s*([\d,.]+\s*万?円)/],
  ["agency", /仲介手数料:?\s*(無料|なし|[\d.]+\s*ヶ月|[\d,]+\s*円)/],
] as const;

// What the advert does not name stays unknown. A share of the rent, as in "55%", is not read.
function detailFees(rows: Map<string, PageTree>, rentYen: number, at: string): Partial<Fees> {
  const text = (label: string) => textOf(rows.get(label));
  const fee = (value: string) => moneyFee(value, rentYen, at);
  const [deposit = "", held = ""] = text("敷金/保証金").split("/");
  const [keyMoney = ""] = text("礼金/償却").split("/");
  const paidDown = fee(deposit).state === "known" || fee(held).state !== "known" ? deposit : held;
  const fees: Partial<Fees> = {
    common: fee(text("管理費等")),
    deposit: fee(paidDown),
    key_money: fee(keyMoney),
  };
  if (text("更新料")) fees.renewal = fee(text("更新料"));
  const named = ["その他諸費用", "その他初期費用", "支払い"].map(text).join("\n");
  for (const [key, pattern] of OTHER_FEES) {
    const amount = pattern.exec(named)?.[1];
    if (amount) fees[key] = feeIn(amount, rentYen, at);
  }
  return fees;
}

const FACT_ROWS = [
  "放送・通信",
  "収納",
  "キッチン",
  "バス・トイレ",
  "洗面所",
  "セキュリティ",
  "室内設備",
  "位置",
  "電気・ガス・水道",
  "ベランダ・バルコニー・庭",
  "駐車・駐輪",
  "その他",
  "建物タイプ・デザイン",
  "入居条件",
  "入居時期",
];

function detailFacts(rows: Map<string, PageTree>, numbers: FactValues): FactValues {
  const words = FACT_ROWS.map((label) => textOf(rows.get(label))).join("\n");
  const facts: FactValues = { ...factsIn(words), ...numbers };
  const facing = textOf(rows.get("方位"));
  if (/[東西南北]/.test(facing)) facts.south_facing = facing.includes("南");
  const contract = textOf(rows.get("契約期間"));
  if (contract) facts.fixed_term = /定借|定期/.test(contract);
  return facts;
}

const NOT_INSIDE = /外観|エントランス|ロビー|共有|共用|周辺|間取|地図|駐車|駐輪|庭|眺望/;

function detailPictures(page: PageTree) {
  const gallery = first(page, "div.p-gallery__main");
  const all = (gallery ? select(gallery, "div.p-gallery__slide") : []).flatMap((slide) => {
    const url = absolute(first(slide, "img")?.src);
    return url ? [{ url, label: textOf(first(slide, "span.p-gallery__img-catch")) }] : [];
  });
  const photos = all.filter((p) => !NOT_INSIDE.test(p.label));
  const outside = all.find((p) => p.label.includes("外観"));
  return {
    planUrl: all.find((p) => p.label.includes("間取"))?.url ?? null,
    photos: photos.length ? photos : null,
    previewUrl: (photos[0] ?? outside)?.url ?? null,
  };
}

function detailRoom(page: PageTree, url: string, now: Date) {
  const rows = detailRows(page);
  const text = (label: string) => textOf(rows.get(label));
  const rentYen = yenIn(text("家賃"));
  if (!rentYen) return null;
  const read = {
    layout: layoutIn(text("間取り")),
    sizeSqm: sizeOf(text("専有面積")),
    floor: floorOf(text("物件階層")),
    builtYear: builtOf(text("築年月") || text("築年数"), now),
    stops: stopsFrom(text("交通")),
  };
  const contract = text("契約期間");
  const term = /(\d+)(年|ヶ月)/.exec(contract);
  const title = textOf(first(page, "h1.c-room-header__title")).split(" / ")[0]!;
  const room: ReadRoom = {
    ...noRoom(rentYen),
    ...read,
    fees: detailFees(rows, rentYen, now.toISOString()),
    ...moveIn(text("入居時期"), now),
    address: text("住所").replace(/\s+/g, "") || null,
    url: `${ORIGIN}${new URL(url).pathname}`,
    facts: detailFacts(rows, numbersOf(read)),
    ...detailPictures(page),
    advertiser: textOf(first(first(page, "a.p-detail-store") ?? page, "span")) || null,
    updatedOn: slashDay(text("情報更新日")),
    nextUpdateOn: slashDay(text("次回更新予定日")),
    termMonths: term ? Number(term[1]) * (term[2] === "年" ? 12 : 1) : null,
    buildingName: nameOf(title.replace(/\s*B?\d+階$/, "")),
  };
  const words = [...rows].map(([label, value]) => `${label} ${textOf(value)}`).join("\n");
  return {
    rooms: [room],
    houses: [],
    statedFree: null,
    rejected: [],
    words: new Map([[room, words]]),
  };
}

// Any other page of theirs, such as the home page a gone advert leads to, gives nothing.
function fix(page: PageTree, _read: ReadResult, url: string, now: Date) {
  const nothing = { rooms: [], houses: [], statedFree: null, rejected: [] };
  const { pathname } = new URL(url);
  if (LIST_PATH.test(pathname)) return readList(page, now);
  return (ROOM_PATH.test(pathname) && detailRoom(page, url, now)) || nothing;
}

export const chintai: Site = {
  id: "chintai",
  name: "CHINTAI",
  hosts: ["www.chintai.net"],
  codes: CODES,
  addresses,
  nextPage,
  kindOf: (url) => (ROOM_PATH.test(new URL(url).pathname) ? "apartment" : null),
  band: listsBetween,
  fix,
};
