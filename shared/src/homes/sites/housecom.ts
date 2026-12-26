import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HuntBrief, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { bedroomsOf, layoutIn } from "../reader/fields.js";
import {
  bedroomsNeeded,
  builtFrom,
  feeIn,
  findAll,
  first,
  floorOf,
  hasClass,
  known,
  linesOf,
  moveIn,
  mustWishes,
  noRoom,
  onePerFlat,
  select,
  sizeOf,
  slashDay,
  stationsIn,
  sumOf,
  tablePairs,
  textOf,
  walkOf,
  wantsFlats,
  yenIn,
} from "./tree-find.js";

const ORIGIN = "https://www.housecom.jp";

const TAGS: Partial<Record<FactKey, number>> = {
  system_kitchen: 1,
  gas_stove: 3,
  induction: 4,
  separate_bath_toilet: 11,
  reheating_bath: 13,
  bathroom_dryer: 15,
  washstand: 19,
  video_intercom: 21,
  auto_lock: 22,
  delivery_box: 23,
  smart_key: 24,
  closet: 25,
  walk_in_closet: 26,
  balcony: 33,
  aircon: 38,
  wood_floor: 39,
  floor_heating: 42,
  indoor_washer: 43,
  loft: 44,
  designer: 49,
  barrier_free: 50,
  renovated: 51,
  furnished: 53,
  appliances: 54,
  top_floor: 57,
  corner: 58,
  south_facing: 59,
  city_gas: 67,
  lift: 70,
  cameras: 71,
  car_parking: 74,
  bicycle_parking: 78,
  motorbike_parking: 79,
  quake_resistant: 86,
  pets_ok: 89,
  instruments_ok: 90,
  two_people_ok: 91,
  friends_may_share: 92,
  students_ok: 93,
  women_only: 95,
  older_people_ok: 96,
  foreigners_ok: 97,
  office_ok: 100,
  monthly_ok: 101,
  no_guarantor_person: 109,
  move_in_now: 110,
  free_rent: 154,
  free_internet: 155,
  card_payment: 157,
};
const CODES: Partial<Record<FactKey, string>> = {
  ...Object.fromEntries(Object.entries(TAGS).map(([fact, tag]) => [fact, `tag[]=${tag}`])),
  // 2F and up. The rest have their own parameters.
  floor: "tag[]=56",
  bedrooms: "cc_mdr[]",
  built_year: "cc_byr",
  walk_minutes: "cc_wtm",
  size_sqm: "cc_mnf",
};

// The 23 wards in the order of their city codes, 13101 to 13123.
const WARDS = [
  "chiyoda",
  "chuo",
  "minato",
  "shinjuku",
  "bunkyo",
  "taito",
  "sumida",
  "koto",
  "shinagawa",
  "meguro",
  "ota",
  "setagaya",
  "shibuya",
  "nakano",
  "suginami",
  "toshima",
  "kita",
  "arakawa",
  "itabashi",
  "nerima",
  "adachi",
  "katsushika",
  "edogawa",
];
const slugOf = (ward: string): string | undefined => WARDS[Number(ward) - 13101];

// The layout codes and the bedrooms in each.
const LAYOUTS = [0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4];
// The age codes, each with the most years it allows.
const AGES = [
  [1, 2],
  [3, 2],
  [5, 3],
  [10, 4],
  [15, 5],
  [20, 6],
  [25, 7],
  [30, 8],
] as const;
// The walk codes seen to work, each with the most minutes it allows.
const WALKS = [
  [3, 1],
  [5, 2],
  [10, 3],
] as const;
const STEP_YEN = 5_000;
const STEP_SQM = 5;

function layoutParams(brief: HuntBrief): string[] {
  const least = bedroomsNeeded(brief) ?? 0;
  const most = mustWishes(brief).get("bedrooms")?.max ?? Infinity;
  if (least <= 1 && most === Infinity) return [];
  const codes = LAYOUTS.flatMap((n, code) => (code > 0 && n >= least && n <= most ? [code] : []));
  return codes.map((code, i) => `cc_mdr%5B${i}%5D=${code}`);
}

function rangeParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const params: string[] = [];
  const size = musts.get("size_sqm");
  const least = Math.floor((size?.min ?? 0) / STEP_SQM) * STEP_SQM;
  if (least > 0) params.push(`cc_mnf=${least}`);
  if (size?.max !== undefined) params.push(`cc_mnt=${Math.ceil(size.max / STEP_SQM) * STEP_SQM}`);
  const walk = musts.get("walk_minutes")?.max;
  const near = walk === undefined ? undefined : WALKS.find(([minutes]) => minutes >= walk)?.[1];
  if (near) params.push(`cc_wtm=${near}`);
  const built = musts.get("built_year")?.min;
  if (built !== undefined) {
    const age = new Date().getFullYear() - built;
    const code = AGES.find(([years]) => years >= age)?.[1];
    if (code) params.push(`cc_byr=${code}`);
  }
  return params;
}

function tagParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const tags = [...musts.keys()].flatMap((fact) => TAGS[fact] ?? []);
  if ((musts.get("floor")?.min ?? 0) >= 2) tags.push(56);
  return tags.sort((a, b) => a - b).map((tag, i) => `tag%5B${i}%5D=${tag}`);
}

// Written the way the site rewrites its own addresses, so a page is not opened twice.
function listsBetween(brief: HuntBrief, fromYen: number | null, toYen: number | null) {
  if (!wantsFlats(brief)) return [];
  const from = Math.floor((fromYen ?? 0) / STEP_YEN) * STEP_YEN;
  const to = toYen === null ? null : Math.ceil(toYen / STEP_YEN) * STEP_YEN;
  const query = [
    ...(from > 0 ? [`cc_hrf=${from}`] : []),
    ...(to ? [`cc_hrt=${to}`] : []),
    // The rent limits count the monthly fee.
    "cc_icm=1",
    ...rangeParams(brief),
    ...layoutParams(brief),
    ...tagParams(brief),
    "sort=0",
  ].join("&");
  return brief.wards.flatMap((ward) => {
    const slug = slugOf(ward);
    if (!slug) return [];
    const url = `${ORIGIN}/tokyo/${slug}ku-city/?${query}`;
    return [{ url, covers: `Flats in ${slug} ward, cheapest first` }];
  });
}

const addresses = (brief: HuntBrief) => listsBetween(brief, null, brief.budgetYen);

function nextPage(url: string): string | null {
  if (!new URL(url).pathname.startsWith("/tokyo/")) return null;
  const page = /&page=(\d+)/.exec(url);
  return page ? url.replace(page[0], `&page=${Number(page[1]) + 1}`) : `${url}&page=2`;
}

const absolute = (href: string | null | undefined): string | null =>
  href ? new URL(href, ORIGIN).href : null;

const pictureOf = (src: string | null | undefined): string | null =>
  !src || src.includes("noimage") ? null : absolute(src);

const isDash = (text: string): boolean => /^-*(?:円|ヶ月)?$/.test(text.trim());

// A dash in a list of fees means there is none.
const moneyFee = (text: string, rentYen: number, at: string) =>
  feeIn(isDash(text) ? "-" : text, rentYen, at);

// What is shared by the rooms of one building.
interface Building {
  id: string;
  name: string | null;
  address: string | null;
  stops: ReadRoom["stops"];
  builtYear: number | null;
  outside: string | null;
  words: string;
}

// A building they have no name for is called after its town and age, which names nothing.
const nameOf = (text: string): string | null =>
  !text || /の\d{4}\/\d{2}築の賃貸/.test(text) ? null : text;

function definitions(node: PageTree): Map<string, PageTree> {
  const pairs = new Map<string, PageTree>();
  for (const list of select(node, "dl")) {
    let label: string | null = null;
    for (const item of findAll(list, (n) => n.tag === "dt" || n.tag === "dd")) {
      if (item.tag === "dt") label = textOf(item);
      else if (label !== null) pairs.set(label, item);
    }
  }
  return pairs;
}

interface RowParts {
  row: PageTree;
  priceAt: string;
  info: string;
  label: string;
  shop: string;
}

// One room in a list of a building's rooms. The two kinds of page use different class names.
function rowRoom(parts: RowParts, building: Building, now: Date): ReadRoom | null {
  const { row } = parts;
  const price = textOf(first(row, parts.priceAt));
  const rentYen = yenIn(price);
  const link = findAll(row, (n) => n.tag === "a" && /^\/room_\d+\/$/.test(n.href ?? ""))[0];
  const info = first(row, parts.info);
  if (!rentYen || !link || !info) return null;
  const at = now.toISOString();
  const money = definitions(info);
  const paid = (key: string) => moneyFee(textOf(money.get(key)), rentYen, at);
  const held = paid("保");
  const deposit = paid("敷");
  const figures = info.items
    .flatMap((item) => (typeof item === "string" || hasClass(item, "price") ? [] : [textOf(item)]))
    .find((text) => text.includes("m2"));
  const [floorText = "", layoutText = "", sizeText = ""] = (figures ?? "").split("/");
  const layout = layoutIn(layoutText);
  const sizeSqm = sizeOf(sizeText);
  const floor = floorOf(floorText.trim());
  const number = textOf(first(row, parts.label)).replace(/号室$/, "");
  const words = `${building.words}\n${textOf(row)}`;
  const plan = findAll(row, (n) => n.tag === "img" && n.alt === "間取")[0];
  return {
    ...noRoom(rentYen),
    label: number && !number.includes("*") ? number : null,
    layout,
    sizeSqm,
    floor,
    builtYear: building.builtYear,
    fees: {
      common: moneyFee(/共益費\s*([^)]*)/.exec(price)?.[1] ?? "", rentYen, at),
      // Money held as a guarantee is a deposit by another name.
      deposit: deposit.state !== "known" && held.state === "known" ? held : deposit,
      key_money: paid("礼"),
    },
    stops: building.stops,
    address: building.address,
    url: absolute(link.href),
    facts: {
      ...factsIn(words),
      ...known({ size_sqm: sizeSqm, floor, built_year: building.builtYear }),
      ...known({ bedrooms: bedroomsOf(layout), walk_minutes: walkOf(building.stops) }),
    },
    planUrl: pictureOf(plan?.src),
    previewUrl: building.outside,
    advertiser: textOf(first(first(row, parts.shop) ?? row, "a")) || null,
    updatedOn: slashDay(textOf(first(row, "time"))),
    buildingName: building.name,
  };
}

const monthly = (room: ReadRoom): number => room.rentYen + sumOf(room.fees, "common");

const betterTerms = (a: ReadRoom, b: ReadRoom): number =>
  monthly(a) - monthly(b) ||
  sumOf(a.fees, "deposit", "key_money") - sumOf(b.fees, "deposit", "key_money") ||
  (b.updatedOn ?? "").localeCompare(a.updatedOn ?? "");

// Each shop's advert of a room is one row. A room with a number is one home; where the number is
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

function readRows(
  buildings: readonly (readonly [PageTree[], Building])[],
  parts: Omit<RowParts, "row">,
  now: Date,
) {
  const words = new Map<ReadRoom, string>();
  const rejected: ReadResult["rejected"] = [];
  const found: [ReadRoom, Building][] = [];
  for (const [rows, building] of buildings) {
    for (const row of rows) {
      const room = rowRoom({ ...parts, row }, building, now);
      if (!room) rejected.push({ why: "no clear rent", text: textOf(row).slice(0, 200) });
      else {
        found.push([room, building]);
        words.set(room, `${building.words}\n${textOf(row)}`);
      }
    }
  }
  return { rooms: onePerRoom(found), houses: [], statedFree: null, rejected, words };
}

const outsideOf = (node: PageTree): string | null =>
  pictureOf(findAll(node, (n) => n.tag === "img" && /外観$/.test(n.alt ?? ""))[0]?.src);

const addressFrom = (cell: PageTree | undefined): string | null =>
  textOf(cell).replace(/\s+/g, "") || null;

function readList(page: PageTree, now: Date) {
  // The box above the results repeats one of them as an advertisement.
  const results = findAll(page, (n) => hasClass(n, "property") && !hasClass(n, "pickup"))[0];
  const articles = (results?.items ?? []).filter(
    (item): item is PageTree => typeof item !== "string" && item.tag === "article",
  );
  const buildings = articles.map((article) => {
    const head = article.items.find(
      (item): item is PageTree => typeof item !== "string" && item.tag === "div",
    );
    const link = head && findAll(head, (n) => /^\/build_\d+\/$/.test(n.href ?? ""))[0];
    const pairs = definitions(head ?? article);
    const building: Building = {
      id: link?.href ?? "",
      name: nameOf(textOf(head && first(head, "h3"))),
      address: addressFrom(pairs.get("所在地")),
      stops: stationsIn(pairs.get("最寄駅")),
      builtYear: builtFrom(textOf(pairs.get("築年月")), now),
      outside: head ? outsideOf(head) : null,
      words: textOf(head),
    };
    return [select(article, "article.property_room"), building] as const;
  });
  const parts = {
    priceAt: "span.price",
    info: "div.property_room_info",
    label: "h4",
    shop: "p.property_room_shop",
  };
  return readRows(buildings, parts, now);
}

// A building's page: its open rooms, once for each shop. The rent history below them is past.
function readBuilding(page: PageTree, url: string, now: Date) {
  const main = first(page, "main.content") ?? page;
  const overview = first(main, "div.overview_overview");
  const rows = tablePairs(overview ?? main);
  const title = textOf(first(main, "h1")).split("(東京都")[0]!;
  const building: Building = {
    id: new URL(url).pathname,
    name: nameOf(title.replace(/の賃貸物件$/, "")),
    address: addressFrom(rows.get("所在地")),
    stops: stationsIn(rows.get("最寄駅")),
    builtYear: builtFrom(textOf(rows.get("築年数")), now),
    outside: outsideOf(main),
    words: [first(main, "h1"), overview].map((node) => textOf(node)).join("\n"),
  };
  const parts = {
    priceAt: "p.build-vacant_price",
    info: "div.build-vacant_info",
    label: "h3",
    shop: "p.build-vacant_shop",
  };
  return readRows([[select(main, "article.build-vacant"), building]], parts, now);
}

// The amounts of a cell that holds several, each under its own small heading.
function parts(cell: PageTree | undefined): Map<string, string> {
  const amounts = new Map<string, string>();
  for (const block of cell ? select(cell, "div") : []) {
    const heading = first(block, "h4");
    if (heading) amounts.set(textOf(heading), textOf(first(block, "span.detail_info_price")));
  }
  return amounts;
}

function roomFees(rows: Map<string, PageTree>, rentYen: number, common: string, at: string) {
  const start = parts(rows.get("初期費用"));
  const fees: Partial<Fees> = {
    common: moneyFee(common, rentYen, at),
    deposit: moneyFee(start.get("敷金") ?? "", rentYen, at),
    key_money: moneyFee(start.get("礼金") ?? "", rentYen, at),
  };
  // Here a dash is an empty cell, not a promise that there is nothing to pay.
  const stated = [
    ["renewal", "更新料"],
    ["cleaning", "室内清掃費用"],
    ["contract", "事務手数料"],
  ] as const;
  for (const [key, label] of stated) {
    const text = textOf(rows.get(label));
    if (text && !isDash(text)) fees[key] = feeIn(text, rentYen, at);
  }
  return fees;
}

const NOT_INSIDE = /外観|周辺|間取|エントランス|駐車|駐輪/;

function roomPictures(main: PageTree) {
  const slider = first(main, "ul.room-main-slider");
  const all = (slider ? select(slider, "img") : []).flatMap((img) => {
    const url = pictureOf(img.src);
    return url ? [{ url, label: (img.alt ?? "").replace(/^\d+\/\d+\s*/, "") }] : [];
  });
  const photos = all.filter((p) => !NOT_INSIDE.test(p.label) && !p.url.includes("/img/spot/"));
  const outside = all.find((p) => p.label.includes("外観"));
  return {
    planUrl: all.find((p) => p.label.includes("間取"))?.url ?? null,
    photos: photos.length ? photos : null,
    previewUrl: (photos[0] ?? outside)?.url ?? null,
  };
}

function roomFacts(main: PageTree, rows: Map<string, PageTree>, numbers: FactValues) {
  const words = [...select(main, "div.room-equip"), ...select(main, "div.room-tag-info")]
    .map((node) => textOf(node))
    .concat(textOf(rows.get("備考")))
    .join("\n");
  const facts: FactValues = { ...factsIn(words), ...numbers };
  const facing = textOf(rows.get("方位・位置")).split("/")[0]!.trim();
  if (facing && facing !== "-") facts.south_facing = facing.includes("南");
  return facts;
}

function readRoom(page: PageTree, url: string, now: Date) {
  const main = first(page, "main.content");
  if (!main) return null;
  const rows = tablePairs(main);
  const monthlyParts = parts(rows.get("毎月支払う金額"));
  const rentYen = yenIn(monthlyParts.get("家賃") ?? "");
  if (!rentYen) return null;
  const layout = layoutIn(textOf(rows.get("間取り")));
  const sizeSqm = sizeOf(textOf(rows.get("専有面積")));
  const floor = floorOf(textOf(rows.get("階数")));
  const builtYear = builtFrom(textOf(rows.get("築年数")), now);
  const stops = stationsIn(rows.get("最寄駅"));
  const [updated, next] = linesOf(first(main, "div.summary_date"))
    .map(slashDay)
    .filter((day) => day !== null);
  const contract = textOf(rows.get("契約期間"));
  const term = /(\d+)(年|ヶ月)/.exec(contract);
  const facts = roomFacts(main, rows, {
    ...known({ size_sqm: sizeSqm, floor, built_year: builtYear }),
    ...known({ bedrooms: bedroomsOf(layout), walk_minutes: walkOf(stops) }),
  });
  if (contract.includes("定期")) facts.fixed_term = true;
  const number = textOf(rows.get("部屋番号")).replace(/号室$/, "");
  const room: ReadRoom = {
    ...noRoom(rentYen),
    label: number && !/[*-]$/.test(number) ? number : null,
    layout,
    sizeSqm,
    floor,
    builtYear,
    fees: roomFees(rows, rentYen, monthlyParts.get("共益費") ?? "", now.toISOString()),
    ...moveIn(textOf(rows.get("入居可能日")), now),
    stops,
    address: addressFrom(rows.get("所在地")),
    url: `${ORIGIN}${new URL(url).pathname}`,
    facts,
    ...roomPictures(main),
    advertiser: textOf(first(main, "p.room-vacant_shop_name")) || null,
    updatedOn: updated ?? null,
    nextUpdateOn: next ?? null,
    termMonths: term ? Number(term[1]) * (term[2] === "年" ? 12 : 1) : null,
    buildingName: nameOf(textOf(rows.get("建物名称"))),
  };
  const words = new Map([[room, textOf(main)]]);
  return { rooms: [room], houses: [], statedFree: null, rejected: [], words };
}

function fix(page: PageTree, read: ReadResult, url: string, now: Date) {
  const { pathname } = new URL(url);
  if (pathname.startsWith("/tokyo/")) return readList(page, now);
  if (/^\/build_\d+\/$/.test(pathname)) return readBuilding(page, url, now);
  if (!/^\/room_\d+\/$/.test(pathname)) return read;
  return readRoom(page, url, now) ?? { ...read, rooms: [] };
}

export const housecom: Site = {
  id: "housecom",
  name: "Housecom",
  hosts: ["www.housecom.jp"],
  codes: CODES,
  addresses,
  order: "cheapest_first",
  nextPage,
  band: listsBetween,
  fix,
};
