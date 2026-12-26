import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HuntBrief, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { bedroomsOf, layoutIn, normalize } from "../reader/fields.js";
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
  tablePairs,
  textOf,
  walkOf,
  wantsFlats,
  yenIn,
  yenOf,
} from "./tree-find.js";

const ORIGIN = "https://www.able.co.jp";
const DETAIL = "/detail/Detail.do";

const CODES: Partial<Record<FactKey, string>> = {
  separate_bath_toilet: "t=0",
  aircon: "t=1",
  indoor_washer: "t=2",
  auto_lock: "t=3",
  wood_floor: "t=4",
  lift: "t=5",
  balcony: "t=6",
  system_kitchen: "t=7",
  induction: "t=8",
  free_internet: "t=AA",
  loft: "t=B",
  delivery_box: "t=C",
  gas_stove: "t=D",
  reheating_bath: "t=F",
  video_intercom: "t=G",
  corner: "t=H",
  closet: "t=J",
  walk_in_closet: "t=K",
  bicycle_parking: "t=Q",
  washstand: "t=S",
  top_floor: "t=T",
  furnished: "t=U",
  bathroom_dryer: "t=V",
  two_burners: "t=W",
  card_payment: "t=X",
  car_parking: "n=1",
  south_facing: "n=3",
  move_in_now: "n=4",
  piano_ok: "n=5",
  pets_ok: "n=6",
  office_ok: "n=7",
  women_only: "n=8",
  older_people_ok: "n=9",
  instruments_ok: "n=C",
  motorbike_parking: "n=G",
  // Their own label: two people, room sharing included.
  two_people_ok: "n=L",
  friends_may_share: "n=L",
  // A range, each with its own parameter.
  floor: "n=0",
  bedrooms: "m",
  built_year: "h",
  walk_minutes: "j",
  size_sqm: "sf",
};

// The layout codes, and the bedrooms in each.
const LAYOUTS: readonly (readonly [code: string, bedrooms: number])[] = [
  ["1", 1],
  ["2", 1],
  ["3", 1],
  ["4", 2],
  ["5", 2],
  ["6", 3],
  ["7", 3],
  ["8", 4],
  ["A", 5],
];
// Each code with the most years or minutes it allows.
const AGES = [
  [0, "0"],
  [1, "1"],
  [3, "2"],
  [5, "3"],
  [7, "3.5"],
  [10, "4"],
  [15, "5"],
  [20, "6"],
  [25, "7"],
  [30, "8"],
] as const;
const WALKS = [
  [3, "1"],
  [5, "2"],
  [7, "3"],
  [10, "4"],
  [15, "5"],
  [20, "6"],
] as const;
const SIZES = [15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100];

function layoutParams(brief: HuntBrief): string[] {
  const least = bedroomsNeeded(brief) ?? 0;
  const most = mustWishes(brief).get("bedrooms")?.max ?? Infinity;
  if (least <= 1 && most === Infinity) return [];
  return LAYOUTS.filter(([, n]) => n >= least && n <= most).map(([code]) => `m=${code}`);
}

function rangeParams(brief: HuntBrief): string[] {
  const musts = mustWishes(brief);
  const params: string[] = [];
  const size = musts.get("size_sqm");
  const least = SIZES.filter((s) => s <= (size?.min ?? 0)).at(-1);
  const most = SIZES.find((s) => s >= (size?.max ?? Infinity));
  if (least) params.push(`sf=${least}`);
  if (most) params.push(`st=${most}`);
  const built = musts.get("built_year")?.min;
  if (built !== undefined) {
    const age = new Date().getFullYear() - built;
    const code = AGES.find(([years]) => years >= age)?.[1];
    if (code) params.push(`h=${code}`);
  }
  const walk = musts.get("walk_minutes")?.max;
  const near = walk === undefined ? undefined : WALKS.find(([minutes]) => minutes >= walk)?.[1];
  if (near) params.push(`j=${near}`);
  if ((musts.get("floor")?.min ?? 0) >= 2) params.push("n=0");
  return params;
}

function filterParams(brief: HuntBrief): string[] {
  const ranged = new Set<FactKey>(["floor", "bedrooms", "built_year", "walk_minutes", "size_sqm"]);
  const facts = [...mustWishes(brief).keys()].flatMap((fact) =>
    !ranged.has(fact) && CODES[fact] ? [CODES[fact]] : [],
  );
  const houses = brief.kinds.length > 0 && brief.kinds.every((kind) => kind === "house");
  return [...new Set([...facts, ...rangeParams(brief), ...(houses ? ["b=3"] : [])])];
}

// The site ignores its rent limit, so lists are read cheapest first and stopped past the budget.
function addresses(brief: HuntBrief): { url: string; covers: string }[] {
  if (!wantsFlats(brief) || brief.wards.length === 0) return [];
  const query = [
    "p=10",
    "prefkey=tokyo",
    ...brief.wards.map((ward) => `g=${ward}`),
    "cf=0",
    "ct=0",
    "k=1",
    ...layoutParams(brief),
    "o=2",
    ...filterParams(brief),
    "i=1",
  ].join("&");
  return [{ url: `${ORIGIN}/list/?${query}`, covers: "Flats in the chosen wards, cheapest first" }];
}

function nextPage(url: string): string | null {
  const page = /([?&]i=)(\d+)/.exec(url);
  return page ? url.replace(page[0], `${page[1]}${Number(page[2]) + 1}`) : null;
}

const detailUrl = (href: string | null | undefined): string | null => {
  const id = /[?&]bk=([0-9A-Z]+)/.exec(href ?? "")?.[1];
  return id ? `${ORIGIN}${DETAIL}?bk=${id}` : null;
};

function factsFrom(words: string, numbers: FactValues): FactValues {
  const facts = factsIn(words);
  if (/ルームシェア含む/.test(words)) facts.friends_may_share = true;
  return { ...facts, ...numbers };
}

const imageOf = (node: PageTree | undefined): string | null =>
  node ? (first(node, "img")?.src ?? null) : null;

const SMALL = "interpolation=lanczos-none&output-quality=80&resize=342:*";
const smallCopy = (url: string): string => `${url.split("?")[0]}?${SMALL}`;

const addressOf = (cell: PageTree | undefined): string | null =>
  textOf(cell).split("周辺地図")[0]!.replaceAll("\n", "") || null;

// The agency fee after the site's discount, which everyone gets: "0.55ヶ月" or "無料".
function listAgency(section: PageTree, rentYen: number, at: string): Fees["agency"] | null {
  const tag = findAll(section, (n) => n.tag === "a" && /\/list\/tesuuryou\//.test(n.href ?? ""))[0];
  return tag ? feeIn(textOf(tag), rentYen, at) : null;
}

// One flat of a list: the building's table, then the row with its rent. Offers around them are
// left alone.
function listRoom(section: PageTree, now: Date): ReadRoom | null {
  const link = first(section, "a.js-detailLinkUrl");
  const url = detailUrl(link?.href);
  const row = first(section, "tr.detail-inner");
  const prices = row ? select(row, "td.price").map(linesOf) : [];
  const rentYen = yenIn(prices[0]?.[0] ?? "");
  if (!url || !row || !rentYen) return null;
  const at = now.toISOString();
  const building = tablePairs(section);
  const [layoutText = "", sizeText = ""] = linesOf(first(row, "td.layout"));
  const floorText = textOf(first(row, "td.floar"));
  const stops = stationsIn(building.get("交通"));
  const layout = layoutIn(layoutText);
  const sizeSqm = sizeOf(sizeText);
  const floor = floorOf(floorText);
  const builtYear = builtFrom(textOf(building.get("築年")), now);
  const agency = listAgency(section, rentYen, at);
  const shop = findAll(section, (n) => n.tag === "a" && /\/\/shop\.able\./.test(n.href ?? ""))[0];
  const opens = moveIn(floorText, now);
  const outside = imageOf(first(section, "div.photo-box"));
  return {
    ...noRoom(rentYen),
    layout,
    sizeSqm,
    floor,
    builtYear,
    fees: {
      common: feeIn(prices[0]![1] ?? "", rentYen, at),
      deposit: feeIn(prices[1]?.[0] ?? "", rentYen, at),
      key_money: feeIn(prices[1]?.[1] ?? "", rentYen, at),
      ...(agency ? { agency } : {}),
    },
    ...opens,
    stops,
    address: addressOf(building.get("住所")),
    url,
    facts: factsFrom(linesOf(section).join("\n"), {
      ...known({ size_sqm: sizeSqm, floor, built_year: builtYear }),
      ...known({ bedrooms: bedroomsOf(layout), walk_minutes: walkOf(stops) }),
    }),
    planUrl: imageOf(first(row, "div.plan-box")),
    previewUrl: outside,
    advertiser: shop ? textOf(shop) : null,
    updatedOn: slashDay(textOf(first(section, "time"))),
    buildingName: textOf(link),
  };
}

// Everything the two adverts say about which flat it is and what it costs a month and to move in.
const flatKey = ({ buildingName, address, floor, layout, sizeSqm, rentYen, fees }: ReadRoom) =>
  [buildingName, address, floor, layout, sizeSqm, rentYen]
    .concat([fees?.common, fees?.deposit, fees?.key_money].map(yenOf))
    .join("|");

const agencyOf = (room: ReadRoom): number =>
  room.fees?.agency?.state === "unknown" || !room.fees?.agency ? Infinity : yenOf(room.fees.agency);

const cheaperAgency = (a: ReadRoom, b: ReadRoom): number =>
  agencyOf(a) - agencyOf(b) || (b.updatedOn ?? "").localeCompare(a.updatedOn ?? "");

function readList(page: PageTree, now: Date): ReadResult & { words: Map<ReadRoom, string> } {
  const words = new Map<ReadRoom, string>();
  const rejected: ReadResult["rejected"] = [];
  for (const section of select(page, "section.m-list_cassette")) {
    const room = listRoom(section, now);
    if (room) words.set(room, linesOf(section).join("\n"));
    else rejected.push({ why: "no clear rent", text: textOf(section).slice(0, 200) });
  }
  const rooms = onePerFlat([...words.keys()], flatKey, (room) => room.advertiser, cheaperAgency);
  return { rooms, houses: [], statedFree: null, rejected, words };
}

// "2K(和6･和4.5･K3.5)": only the rooms one could sleep in.
const bedroomTatami = (text: string): number[] | null => {
  const sizes = [...text.matchAll(/(?<![A-Za-z])[洋和](\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  return sizes.length ? sizes : null;
};

// The number the shop quotes ends in the room number, after the building's own number.
function roomNumber(asked: string, url: string): string | null {
  const building = /[?&]bk=[0-9A-Z]{9}(\d{6})/.exec(url)?.[1];
  const after = asked.split("-")[1] ?? "";
  const at = building ? after.lastIndexOf(building) : -1;
  return at < 0 ? null : after.slice(at + 6).replace(/^0+/, "") || null;
}

const NOT_INSIDE = /外観|周辺|エントランス|駐車|駐輪|まで|間取|建物設備/;
// Their folder numbers for the plan, the outside, the street and the shops, for unnamed pictures.
const OUTSIDE_FOLDER = /\/(?:0[1237]\d|17\d)\//;

// The flat's own pictures, and the one of its building for when none shows the inside. Pictures of
// shops and stations nearby are neither.
function picturesIn(main: PageTree, name: string) {
  const view = first(main, "div.photo-view");
  const all = (view ? select(view, "img") : []).flatMap((img) => {
    const label = normalize(img.alt ?? "")
      .replace(name, "")
      .trim();
    return img.src ? [{ url: smallCopy(img.src), label }] : [];
  });
  const photos = all.filter(
    (photo) => !NOT_INSIDE.test(photo.label) && !OUTSIDE_FOLDER.test(photo.url),
  );
  const outside = all.find((photo) => photo.url.includes("/021/"));
  return { photos: photos.length ? photos : null, previewUrl: (photos[0] ?? outside)?.url ?? null };
}

// The shop's name without the badges and buttons printed inside its heading.
function shopName(main: PageTree): string | null {
  const heading = first(first(main, "section.store-area") ?? main, "h4");
  const link = heading ? first(heading, "a") : undefined;
  const own = (link?.items ?? []).filter((item): item is string => typeof item === "string");
  return own.join("").trim() || null;
}

// The blocks of a flat's page that speak of the flat itself, not of other homes.
const OWN_BLOCKS = [
  "div.main-area",
  "div.summary",
  "section.equipment-area",
  "section.summary-area",
  "div.service-area",
];

// Every fee the advert states. What it does not name stays unknown.
function detailFees(main: PageTree, rows: Map<string, PageTree>, rentYen: number, at: string) {
  const top = tablePairs(first(main, "div.summary") ?? main);
  const [deposit = ""] = textOf(top.get("敷金/保証金")).split("/");
  const [keyMoney = ""] = textOf(top.get("礼金/償却")).split("/");
  const [, common = ""] = linesOf(top.get("家賃管理費"));
  const fees: Partial<Fees> = {
    common: feeIn(common, rentYen, at),
    deposit: feeIn(deposit, rentYen, at),
    key_money: feeIn(keyMoney, rentYen, at),
  };
  const service = first(main, "div.service-area");
  const offer = service ? first(service, "div.detail-inner") : undefined;
  const chosen = offer ? select(offer, "li").find((li) => !hasClass(li, "not")) : undefined;
  if (offer && chosen) {
    const free = textOf(chosen).includes("無料");
    fees.agency = feeIn(free ? "無料" : textOf(first(offer, "dd")), rentYen, at);
  }
  const terms = ["備考", "契約", "諸費用"].map((key) => textOf(rows.get(key))).join("\n");
  const named = (pattern: RegExp) => pattern.exec(terms)?.[1];
  const renewal = named(/更新料[:：]?\s*(なし|[\d.,]+\s*(?:万?円|ヶ月|か月|カ月))/);
  const cleaning = named(/クリーニング[^/()\n]{0,8}[:：]\s*([\d,.]+\s*万?円)/);
  const contract = named(/(?:契約事務|事務)手数料[^/()\n]{0,8}[:：]\s*([\d,.]+\s*万?円)/);
  if (renewal) fees.renewal = feeIn(renewal, rentYen, at);
  if (cleaning) fees.cleaning = feeIn(cleaning, rentYen, at);
  if (contract) fees.contract = feeIn(contract, rentYen, at);
  return fees;
}

const FACT_ROWS = [
  "お部屋の特徴",
  "キッチン/バス・トイレ",
  "お部屋の設備サービス",
  "セキュリティ",
  "共有スペースの特徴・設備",
  "入居条件",
  "入居時期",
  "備考",
  "駐車場",
];

// What the advert lists as present. The pictures for what it lacks are not taken as a "no".
function detailFacts(main: PageTree, rows: Map<string, PageTree>, numbers: FactValues) {
  const equipment = first(main, "div.equipment-inner");
  const lit = equipment ? select(equipment, "li").filter((li) => !hasClass(li, "not")) : [];
  const words = [
    ...FACT_ROWS.map((key) => `${key === "駐車場" ? key : ""}${textOf(rows.get(key))}`),
    ...lit.map((li) => textOf(li)),
    textOf(first(main, "p.point_text")),
  ].join("\n");
  const facts = factsFrom(words, numbers);
  const facing = textOf(rows.get("向き"));
  if (facing) facts.south_facing = facing.includes("南");
  const contract = textOf(rows.get("契約"));
  if (contract) facts.fixed_term = contract.includes("定期");
  return facts;
}

function detailRoom(page: PageTree, url: string, now: Date): ReadRoom | null {
  const main = first(page, "div.contents");
  if (!main) return null;
  const summary = first(main, "section.summary-area");
  const rows = new Map([
    ...tablePairs(first(main, "section.equipment-area") ?? main),
    ...(summary ? tablePairs(summary) : []),
    ...tablePairs(first(main, "div.summary") ?? main),
  ]);
  const top = tablePairs(first(main, "div.summary") ?? main);
  const rentYen = yenIn(linesOf(top.get("家賃管理費"))[0] ?? "");
  const address = detailUrl(url);
  if (!rentYen || !address) return null;
  const title = first(main, "section.main-ttlBox");
  const name = textOf(title ? first(title, "h2") : undefined);
  const layoutText = textOf(summary ? tablePairs(summary).get("間取り") : top.get("間取り"));
  const layout = layoutIn(layoutText) ?? layoutIn(textOf(top.get("間取り")));
  const sizeSqm = sizeOf(textOf(top.get("広さ")));
  const floor = floorOf(textOf(top.get("階/階建")));
  const builtYear = builtFrom(textOf(rows.get("築年/築年月")), now);
  const stops = stationsIn(top.get("交通"));
  const tatami = bedroomTatami(layoutText);
  const dates = textOf(rows.get("登録日/掲載有効期限"));
  const at = now.toISOString();
  const term = /定期借家[^\d]{0,6}(\d+)(年|ヶ月)/.exec(textOf(rows.get("契約")));
  return {
    ...noRoom(rentYen),
    label: roomNumber(textOf(rows.get("物件のお問合せ番号")), address),
    layout,
    sizeSqm,
    tatami: tatami?.length === 1 ? tatami[0]! : null,
    bedroomsTatami: tatami,
    floor,
    builtYear,
    fees: detailFees(main, rows, rentYen, at),
    ...moveIn(textOf(rows.get("入居時期")), now),
    stops,
    address: textOf(top.get("住所")).replaceAll("\n", "") || null,
    url: address,
    facts: detailFacts(main, rows, {
      ...known({ size_sqm: sizeSqm, floor, built_year: builtYear }),
      ...known({ bedrooms: bedroomsOf(layout), walk_minutes: walkOf(stops) }),
    }),
    planUrl: imageOf(first(main, "div.photo-floorplan")),
    ...picturesIn(main, name),
    advertiser: shopName(main),
    updatedOn: slashDay(/情報更新日\]?[:：]?\s*(\S+)/.exec(dates)?.[1] ?? ""),
    nextUpdateOn: slashDay(/広告更新予定日\]?[:：]?\s*(\S+)/.exec(dates)?.[1] ?? ""),
    termMonths: term ? Number(term[1]) * (term[2] === "年" ? 12 : 1) : null,
    buildingName: name || null,
  };
}

function fix(page: PageTree, read: ReadResult, url: string, now: Date) {
  const { pathname } = new URL(url);
  if (pathname.startsWith("/list")) return readList(page, now);
  if (pathname !== DETAIL) return read;
  const room = detailRoom(page, url, now);
  if (!room) return { ...read, rooms: [] };
  const own = OWN_BLOCKS.flatMap((selector) => select(page, selector).slice(0, 1));
  const words = new Map([[room, own.map((block) => textOf(block)).join("\n")]]);
  return { rooms: [room], houses: [], statedFree: null, rejected: [], words };
}

export const able: Site = {
  id: "able",
  name: "Able",
  hosts: ["www.able.co.jp"],
  codes: CODES,
  addresses,
  order: "cheapest_first",
  nextPage,
  fix,
};
