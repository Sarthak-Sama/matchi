import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HuntBrief, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { bedroomsOf, layoutIn, stopsIn } from "../reader/fields.js";
import {
  bedroomsNeeded,
  builtFrom,
  feeIn,
  findAll,
  first,
  floorOf,
  hasClass,
  known,
  moveIn,
  mustWishes,
  noRoom,
  select,
  sizeOf,
  textOf,
  walkOf,
  wantsFlats,
  yenIn,
} from "./tree-find.js";

const ORIGIN = "https://www.r-store.jp";
const ROOM_PATH = /^\/chintai\/room\/(\d+)$/;
// Newest first puts the free flats at the top, so later pages are nearly all taken ones.
const LAST_PAGE = 8;

// Their own tick boxes.
const TICKS: Partial<Record<FactKey, string>> = {
  friends_may_share: "ルームシェア可",
  children_ok: "子ども可",
  furnished: "家具付き",
  top_floor: "最上階",
  corner: "角部屋",
  instruments_ok: "音出しOK",
};
const CODES: Partial<Record<FactKey, string>> = {
  ...Object.fromEntries(
    Object.entries(TICKS).map(([fact, tick]) => [fact, `sb_kodawari_category[]=${tick}`]),
  ),
  floor: "sb_kodawari_category[]=2階以上",
  bedrooms: "sb_floor_plan[]",
  built_year: "sb_age_of_building",
  walk_minutes: "sb_walk_from",
  size_sqm: "sb_area_up",
};

const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);

// The values their menus offer.
const RENTS = [
  ...range(30_000, 95_000, 5_000),
  ...range(100_000, 250_000, 10_000),
  ...range(300_000, 500_000, 50_000),
  1_000_000,
];
const SIZES = [...range(20, 100, 5), 150, 200, 300];
const WALKS = [1, 5, 7, 10, 15];
const AGES = [1, 5, 10, 15, 20, 25, 30];
const LAYOUTS: readonly (readonly [bedrooms: number, names: readonly string[]])[] = [
  [1, ["1R", "1K", "1DK", "1LDK", "1SLDK"]],
  [2, ["2K", "2DK", "2LDK", "2SLDK"]],
  [3, ["3K", "3DK", "3LDK", "3SLDK"]],
  [4, ["4K", "4DK", "4LDK", "4SLDK"]],
  [5, ["5K以上"]],
];

const param = (name: string, value: string | number): string =>
  `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;

function layoutParams(brief: HuntBrief): string[] {
  const least = bedroomsNeeded(brief) ?? 0;
  const most = mustWishes(brief).get("bedrooms")?.max ?? Infinity;
  if (least <= 1 && most === Infinity) return [];
  return LAYOUTS.filter(([n]) => n >= least && n <= most).flatMap(([, names]) =>
    names.map((name) => param("sb_floor_plan[]", name)),
  );
}

function rangeParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const params: string[] = [];
  const add = (name: string, value: number | undefined) => {
    if (value !== undefined) params.push(param(name, value));
  };
  const size = musts.get("size_sqm");
  add("sb_area_up", SIZES.filter((s) => s <= (size?.min ?? 0)).at(-1));
  add("sb_area_down", size?.max === undefined ? undefined : SIZES.find((s) => s >= size.max!));
  const walk = musts.get("walk_minutes")?.max;
  add("sb_walk_from", walk === undefined ? undefined : WALKS.find((minutes) => minutes >= walk));
  const built = musts.get("built_year")?.min;
  const age = built === undefined ? undefined : new Date().getFullYear() - built;
  add("sb_age_of_building", age === undefined ? undefined : AGES.find((years) => years >= age));
  return params;
}

function tickParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const ticks = [...musts.keys()].flatMap((fact) => TICKS[fact] ?? []);
  if ((musts.get("floor")?.min ?? 0) >= 2) ticks.push("2階以上");
  return ticks.map((tick) => param("sb_kodawari_category[]", tick));
}

function addresses(brief: HuntBrief): { url: string; covers: string }[] {
  if (!wantsFlats(brief) || brief.wards.length === 0) return [];
  const { budgetYen } = brief;
  const rent = budgetYen === null ? undefined : RENTS.find((yen) => yen >= budgetYen);
  const query = [
    param("sb_purpose1[]", "R"),
    ...tickParams(brief),
    ...brief.wards.map((ward) => param("sb_c[]", ward)),
    // The rent limit counts the monthly fee.
    ...(rent ? [param("sb_price", 1), param("sb_r_max", rent)] : []),
    ...layoutParams(brief),
    ...rangeParams(brief),
    "sort_key=1",
    "view_num=100",
    "page=1",
  ].join("&");
  return [{ url: `${ORIGIN}/search/?${query}`, covers: "Flats in the chosen wards, newest first" }];
}

function nextPage(url: string): string | null {
  const page = /([?&]page=)(\d+)/.exec(url);
  if (!page || Number(page[2]) >= LAST_PAGE) return null;
  return url.replace(page[0], `${page[1]}${Number(page[2]) + 1}`);
}

const TAKEN = /成約済|入居中|募集終了|申込|商談中/;

const isTaken = (node: PageTree): boolean =>
  findAll(node, (n) => /property-card__status__(full|sold)/.test(n.cls)).length > 0 ||
  TAKEN.test(textOf(first(node, "div.property-card__overlay")));

const imagesIn = (node: PageTree) =>
  select(node, "img").flatMap((img) => (img.src ? [{ url: img.src, alt: img.alt ?? "" }] : []));

// "明治神宮前 地下の立体暮らし 001号室": the station, their name for the flat, and its number.
function titleParts(title: string) {
  const words = title.split(" ").filter(Boolean);
  const station = words.shift() ?? "";
  const number = /^([A-Z]?-?\d{1,4}[A-Z]?)(?:号室)?$/.exec(words.at(-1) ?? "")?.[1] ?? null;
  if (number || /^[-ー]$/.test(words.at(-1) ?? "")) words.pop();
  return { station, name: words.join(" ") || null, number };
}

const roomUrl = (id: string): string => `${ORIGIN}/chintai/room/${id}`;

function numbersOf(room: Pick<ReadRoom, "sizeSqm" | "floor" | "layout" | "stops" | "builtYear">) {
  return known({
    size_sqm: room.sizeSqm,
    floor: room.floor,
    built_year: room.builtYear,
    bedrooms: bedroomsOf(room.layout),
    walk_minutes: walkOf(room.stops),
  });
}

function cardRoom(card: PageTree, id: string, now: Date): ReadRoom | null {
  const [rent = "", common = ""] = textOf(first(card, "h3.property-card__price")).split("/");
  const rentYen = yenIn(rent);
  if (!rentYen) return null;
  const meta = textOf(first(card, "span.property-card__meta"));
  const [walk = "", size = "", layout = ""] = meta.split("/").map((part) => part.trim());
  const { station, name, number } = titleParts(textOf(first(card, "h2.property-card__title")));
  const stops = stopsIn(`${station}駅 ${walk}`);
  const images = imagesIn(card);
  const read = {
    layout: layoutIn(layout),
    sizeSqm: sizeOf(size),
    floor: null,
    stops: stops.length ? stops : null,
    builtYear: builtFrom(meta.split("/")[3] ?? "", now),
  };
  return {
    ...noRoom(rentYen),
    ...read,
    label: number,
    fees: { common: feeIn(common.trim(), rentYen, now.toISOString()) },
    url: roomUrl(id),
    facts: numbersOf(read),
    planUrl: images.find((i) => i.url.includes(`/photo/room/${id}/`))?.url ?? null,
    previewUrl: images.find((i) => i.url.includes("/photo/building/"))?.url ?? null,
    buildingName: name,
  };
}

// Taken flats show no rent. They are left out, never counted as bad rows.
function readList(page: PageTree, now: Date) {
  const words = new Map<ReadRoom, string>();
  const rejected: ReadResult["rejected"] = [];
  for (const card of select(page, "a.property-card")) {
    const id = ROOM_PATH.exec(card.href ?? "")?.[1];
    if (!id || isTaken(card)) continue;
    const room = cardRoom(card, id, now);
    if (room) words.set(room, textOf(card));
    else rejected.push({ why: "no clear rent", text: textOf(card).slice(0, 200) });
  }
  return { rooms: [...words.keys()], houses: [], statedFree: null, rejected, words };
}

// Each label of the side panel with its value. The first of a repeated label wins.
function infoRows(node: PageTree): Map<string, PageTree> {
  const rows = new Map<string, PageTree>();
  for (const row of select(node, "div.info-row")) {
    const cells = row.items.filter((item): item is PageTree => typeof item !== "string");
    const at = cells.findIndex(
      (cell) => findAll(cell, (n) => hasClass(n, "info-label")).length > 0,
    );
    const label = textOf(first(row, "div.info-label")).replace(/\s+/g, "");
    const value = cells[at + 1];
    if (value && !rows.has(label)) rows.set(label, value);
  }
  return rows;
}

const NOT_INSIDE = /外観|エントランス|共用|周辺|駐車|駐輪/;

function roomPictures(main: PageTree) {
  const gallery = first(main, "div.gallery-swiper");
  const all = gallery ? select(gallery, "img") : [];
  const photos = all.flatMap((img) =>
    img.src && !hasClass(img, "is-floor-plan") && !NOT_INSIDE.test(img.alt ?? "")
      ? [{ url: img.src, label: img.alt ?? "" }]
      : [],
  );
  return {
    planUrl: all.find((img) => hasClass(img, "is-floor-plan"))?.src ?? null,
    photos: photos.length ? photos : null,
    previewUrl: photos[0]?.url ?? all.find((img) => img.src)?.src ?? null,
  };
}

function roomFees(rows: Map<string, PageTree>, rentYen: number, at: string): Partial<Fees> {
  const text = (label: string) => textOf(rows.get(label));
  const fee = (value: string) => feeIn(value, rentYen, at);
  const fees: Partial<Fees> = {
    common: fee(text("管理費")),
    deposit: fee(text("敷金/保証金")),
    key_money: fee(text("礼金")),
  };
  // Elsewhere a dash is an empty cell, not a promise that there is nothing to pay.
  if (!/^-?$/.test(text("更新・再契約料"))) fees.renewal = fee(text("更新・再契約料"));
  const agency = /(\d+(?:\.\d+)?ヶ月)分?の仲介手数料/.exec(text("備考"))?.[1];
  if (agency) fees.agency = fee(agency);
  return fees;
}

function roomFacts(rows: Map<string, PageTree>, numbers: FactValues): FactValues {
  const text = (label: string) => textOf(rows.get(label));
  const words = ["こだわり", "共用部設備", "専有部設備", "駐輪場", "バイク置場"]
    .map((label) => (/駐|バイク/.test(label) ? `${label}${text(label)}` : text(label)))
    .join("\n");
  const facts: FactValues = { ...factsIn(words), ...numbers };
  const pets = text("ペット飼育");
  if (/可/.test(pets)) facts.pets_ok = !/^不可$/.test(pets);
  const facing = text("採光");
  if (/[東西南北]/.test(facing)) facts.south_facing = facing.includes("南");
  if (text("契約期間").includes("定期")) facts.fixed_term = true;
  return facts;
}

function readRoom(page: PageTree, id: string, now: Date) {
  const main = first(page, "div.property-page");
  const gallery = main && first(main, "div.main-gallery");
  const header = main && first(main, "section.article-header");
  if (!main || !gallery || !header) return null;
  // Only this flat's blocks: the page goes on to other flats and their rents.
  if (isTaken(gallery) || TAKEN.test(textOf(header))) {
    return { rooms: [], houses: [], statedFree: 0, rejected: [] };
  }
  const panel = first(main, "aside.page-detail-sidebar");
  if (!panel) return null;
  const rows = infoRows(panel);
  const text = (label: string) => textOf(rows.get(label));
  const rentYen = yenIn(text("賃料"));
  if (!rentYen) return null;
  const stops = stopsIn(text("最寄り駅"));
  const read = {
    layout: layoutIn(text("間取り")),
    sizeSqm: sizeOf(text("面積")),
    floor: floorOf(text("所在階")),
    stops: stops.length ? stops : null,
    builtYear: builtFrom(text("築年"), now),
  };
  const contract = text("契約期間");
  const term = /(\d+)(年|ヶ月)/.exec(contract);
  const day = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text("最終更新日"));
  const { name, number } = titleParts(textOf(first(header, "h1")));
  const room: ReadRoom = {
    ...noRoom(rentYen),
    ...read,
    label: number,
    fees: roomFees(rows, rentYen, now.toISOString()),
    ...moveIn(text("入居可能日") || text("入居時期"), now),
    address: text("所在地").replace(/\s+/g, "") || null,
    url: roomUrl(id),
    facts: roomFacts(rows, numbersOf(read)),
    ...roomPictures(main),
    updatedOn: day ? `${day[1]}-${day[2]!.padStart(2, "0")}-${day[3]!.padStart(2, "0")}` : null,
    termMonths: term ? Number(term[1]) * (term[2] === "年" ? 12 : 1) : null,
    buildingName: name,
  };
  const words = new Map([[room, `${textOf(header)}\n${textOf(panel)}`]]);
  return { rooms: [room], houses: [], statedFree: null, rejected: [], words };
}

// Any other page of theirs mixes free and taken flats in ways not read here, so it gives nothing.
function fix(page: PageTree, _read: ReadResult, url: string, now: Date) {
  const nothing = { rooms: [], houses: [], statedFree: null, rejected: [] };
  const { pathname } = new URL(url);
  if (pathname === "/search/") return readList(page, now);
  const id = ROOM_PATH.exec(pathname)?.[1];
  return (id && readRoom(page, id, now)) || nothing;
}

export const rStore: Site = {
  id: "r-store",
  name: "R-Store",
  hosts: ["www.r-store.jp"],
  codes: CODES,
  addresses,
  order: "free_first",
  nextPage,
  fix,
};
