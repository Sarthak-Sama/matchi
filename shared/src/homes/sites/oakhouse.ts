import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fee, Fees } from "../../contracts/fees.js";
import type { HomeKind } from "../../contracts/homes.js";
import type {
  HouseCard,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
  StationStop,
} from "../../contracts/hunt.js";
import { bedroomsOf, normalize } from "../reader/fields.js";
import { children, oncePerStation, select, textOf, textsOf } from "./find-in-page.js";

// One page a building. Buildings Oakhouse runs have a table of rooms; flats and houses it only
// lets for others have a block for each.

const SITEMAP = "https://www.oakhouse.jp/sitemap-pages.xml";
const MAX_PHOTOS = 8;

const CATEGORY_KINDS: Record<string, HomeKind> = {
  SHAREHOUSE: "share_house",
  "SOCIAL RESIDENCE": "share_house",
  "APART & SHAREHOUSE": "share_house",
  APARTMENT: "apartment",
  一戸建て: "house",
};

// The words of the site's condition labels that answer one of our facts.
const LABELS: readonly (readonly [RegExp, FactKey, boolean])[] = [
  [/外国人入居可/, "foreigners_ok", true],
  [/カップル(?!.*(?:不可|NG))/, "couples_ok", true],
  [/カップル(?!.*(?:不可|NG))|二人入居可|2名入居可/, "two_people_ok", true],
  [/女性専用(?!部屋)/, "women_only", true],
  [/男性\/女性|男性専用/, "women_only", false],
  [/男性\/女性/, "men_only", false],
  [/男性専用(?!部屋)/, "men_only", true],
  [/短期契約|マンスリー利用可/, "monthly_ok", true],
  [/保証人不要/, "no_guarantor_person", true],
  [/家具・家電なし/, "furnished", false],
  [/家具・家電なし/, "appliances", false],
  [/^冷暖房$/, "aircon", true],
  [/^駐車場$/, "car_parking", true],
  [/インターネット使用料：なし/, "free_internet", true],
  [/窓向き：.*南/, "south_facing", true],
  [/窓向き：[^南]+$/, "south_facing", false],
];

function factsOfItems(items: readonly string[]): FactValues {
  const facts: FactValues = {};
  for (const item of items) {
    // "Some rooms are for women" (or men) says nothing about this one.
    if (/[女男]性専用部屋あり/.test(item)) continue;
    Object.assign(facts, factsIn(item));
    for (const [words, fact, value] of LABELS) if (words.test(item)) facts[fact] = value;
  }
  return facts;
}

const itemsIn = (node: PageTree): string[] =>
  select(node, "ul.p-room__caset__facilities").flatMap((list) => textsOf(list, "li"));

const toYen = (digits: string): number => Number(digits.replace(/,/g, ""));
const amountAfter = (text: string, label: string): number | null => {
  const found = new RegExp(`${label}\\s*[¥￥]\\s*([\\d,]+)`).exec(text)?.[1];
  return found ? toYen(found) : null;
};

function dayIn(text: string): string | null {
  const found = /(\d{4})[/-](\d{1,2})(?:[/-](\d{1,2})|(上旬|中旬|下旬))?/.exec(text);
  if (!found) return null;
  const [, year, month, day, part] = found;
  const start = { 上旬: 1, 中旬: 11, 下旬: 21 }[part ?? "上旬"]!;
  return `${year}-${month!.padStart(2, "0")}-${String(day ?? start).padStart(2, "0")}`;
}

interface Building {
  name: string;
  kind: HomeKind;
  address: string | null;
  stops: StationStop[];
  builtYear: number | null;
  updatedOn: string | null;
  // What the page's own labels say of the whole building.
  labels: string[];
  facts: FactValues;
  minMonths: number | null;
  fees: Partial<Fees>;
}

const sectionNamed = (page: PageTree, title: string): PageTree | undefined =>
  select(page, "section").find((section) =>
    children(section).some((child) => /^h[23]$/.test(child.tag) && textOf(child) === title),
  );

const itemNamed = (section: PageTree | undefined, name: RegExp): PageTree | undefined =>
  section && select(section, "li").find((li) => name.test(textOf(select(li, "strong")[0])));

function stopsOf(access: PageTree | undefined): StationStop[] {
  const stops = (access ? select(access, "span") : []).flatMap((span) => {
    const text = textOf(span);
    const station = select(span, "a").find((a) => a.href?.startsWith("/station/"));
    const walk = /徒歩\s*(\d{1,2})\s*分/.exec(text)?.[1];
    // A walk written after a bus ride starts at the bus stop, not the station.
    if (!station || !walk || /バス.*徒歩/.test(text)) return [];
    return [{ station: textOf(station).replace(/駅$/, ""), walkMinutes: Number(walk) }];
  });
  return oncePerStation(stops);
}

// A fee the labels say is never charged. Other fees are only stated beside each room.
function statedAbsent(labels: readonly string[], at: string): Partial<Fees> {
  const zero: Fee = { state: "zero", from: "listing", at };
  const absent = (label: string): boolean => labels.includes(label);
  return {
    ...(absent("敷金なし") ? { deposit: zero } : {}),
    ...(absent("礼金なし") ? { key_money: zero } : {}),
    ...(absent("仲介手数料なし") ? { agency: zero } : {}),
    ...(absent("保証会社不要") ? { guarantor: zero } : {}),
  };
}

function minMonthsOf(labels: readonly string[]): number | null {
  if (labels.some((label) => label.startsWith("短期契約"))) return 1;
  for (const label of labels) {
    const long = /長期契約向け：(\d+)(年|ヶ月)/.exec(label);
    if (long) return Number(long[1]) * (long[2] === "年" ? 12 : 1);
  }
  return null;
}

function buildingOf(page: PageTree, now: string): Building | null {
  // Written as the checks will look for it.
  const name = normalize(textOf(select(page, "h1.p-description__name")[0]));
  const kind = CATEGORY_KINDS[textOf(select(page, "p.p-description__category")[0])];
  if (!name || !kind) return null;
  const access = sectionNamed(page, "アクセス");
  const address = textOf(itemNamed(access, /^住所$/))
    .replace(/^住所/, "")
    .replace(/\s+/g, "");
  const conditions = sectionNamed(page, "初期費用と条件");
  const labels = conditions
    ? select(conditions, "div.p-description__label").flatMap((box) => children(box).map(textOf))
    : [];
  const about = textOf(sectionNamed(page, "建物・周辺・管理情報"));
  const built = /建築年月\s*[:：]\s*(\d{4})/.exec(about)?.[1];
  const shared = sectionNamed(page, "共用設備");
  const equipment = shared ? textsOf(shared, "a") : [];
  return {
    name,
    kind,
    address: address || null,
    stops: stopsOf(access),
    builtYear: built ? Number(built) : null,
    updatedOn: dayIn(textOf(select(page, "p.p-description__date")[0])),
    labels,
    facts: factsOfItems(equipment),
    minMonths: minMonthsOf(labels),
    fees: statedAbsent(labels, now),
  };
}

const known = (yen: number | null, at: string): Fee => {
  if (yen === null) return { state: "unknown" };
  if (yen === 0) return { state: "zero", from: "listing", at };
  return { state: "known", yen, from: "listing", at };
};

type Own = Pick<ReadRoom, "label" | "layout" | "sizeSqm" | "rentYen" | "status" | "fees"> & {
  statedTotalYen: number | null;
  availableFrom: string | null;
  floor: number | null;
  minMonths: number | null;
  items: string[];
  photos: string[];
  planUrl: string | null;
};

function roomOf(building: Building, own: Own): ReadRoom {
  const { items, photos, planUrl, fees, floor, minMonths, ...stated } = own;
  const facts: FactValues = {
    ...building.facts,
    ...factsOfItems([...building.labels, ...items]),
  };
  const numbers = {
    size_sqm: own.sizeSqm,
    bedrooms: bedroomsOf(own.layout),
    floor,
    built_year: building.builtYear,
    walk_minutes: building.stops.length
      ? Math.min(...building.stops.map((stop) => stop.walkMinutes!))
      : null,
  };
  for (const [key, value] of Object.entries(numbers))
    if (value !== null) facts[key as FactKey] = value;
  // A full room is not offered, so its pictures are not worth keeping.
  const pictures = own.status === "full" ? [] : photos.slice(0, MAX_PHOTOS);
  return {
    ...stated,
    fees: { ...building.fees, ...fees },
    tatami: null,
    stops: building.stops,
    address: building.address,
    url: null,
    facts,
    bedroomsTatami: null,
    planUrl,
    previewUrl: pictures[0] ?? null,
    photos: pictures.map((url) => ({ url, label: "" })),
    advertiser: null,
    updatedOn: building.updatedOn,
    buildingName: building.name,
    builtYear: building.builtYear,
    floor,
    minMonths,
  };
}

const picturesIn = (node: PageTree): string[] =>
  select(node, "img").flatMap((img) => (img.src?.startsWith("/uploads/") ? [img.src] : []));

interface Row {
  label: string | null;
  text: string;
  room: ReadRoom | null;
}

// A row of a building Oakhouse runs itself.
function tableRow(building: Building, row: PageTree, shared: string[], now: string): Row {
  const head = select(row, "div.ext-spheader")[0];
  const label = head ? textOf(select(head, "h3")[0]) || null : null;
  const marks = head ? [...select(head, "em"), ...select(head, "span")].map(textOf).join(" ") : "";
  const text = textOf(row);
  const rentYen = /賃料\s*[¥￥]\s*([\d,]+)/.exec(text)?.[1];
  if (!rentYen) return { label, text, room: null };
  const [, , , center, conditions, place] = children(row);
  const cell = textOf(center);
  const type = /部屋タイプ\s*(\S+)/.exec(cell)?.[1] ?? "";
  const size = /広さ\s*([\d.]+)\s*(?:㎡|m²|m2)/.exec(cell)?.[1];
  const capacity = /定員\s*(\d+)\s*名/.exec(cell)?.[1];
  const opens = dayIn(marks);
  const free = /空室/.test(marks) && !/予定/.test(marks);
  let status: ReadRoom["status"] = null;
  if (/満室/.test(marks)) status = "full";
  else if (opens) status = "soon";
  else if (free) status = "open";
  // The site's own notes on a room's place, of which only these answer a fact.
  const aspect = place ? itemsIn(place).filter((item) => /^角部屋$|^窓向き/.test(item)) : [];
  const common = amountAfter(text, "共益費");
  // A room for two is stated; a room for one is stated too.
  const forTwo = capacity ? [Number(capacity) >= 2] : [];
  const room = roomOf(building, {
    label,
    layout: /間取り\s*(\d\s?S?(?:LDK|DK|K|R))/.exec(cell)?.[1] ?? null,
    sizeSqm: size ? Number(size) : null,
    rentYen: toYen(rentYen),
    statedTotalYen: amountAfter(text, "月額家賃"),
    status,
    availableFrom: opens ?? (status === "open" ? building.updatedOn : null),
    fees: {
      common: known(common, now),
      utilities: { state: "unknown" },
      contract: known(amountAfter(text, "契約料"), now),
    },
    floor: null,
    minMonths: /マンスリー利用可/.test(textOf(conditions)) ? 1 : building.minMonths,
    items: [...shared, ...(conditions ? itemsIn(conditions) : []), ...aspect],
    photos: picturesIn(row),
    planUrl: null,
  });
  for (const value of forTwo) room.facts!.two_people_ok = value;
  if (/ドミトリ/.test(type)) room.roomType = "dorm";
  if (/セミプライベート|相部屋/.test(type)) room.roomType = "shared";
  return { label, text, room };
}

function tableRows(page: PageTree, building: Building, now: string): Row[] {
  // Equipment only one room has, listed under its number.
  const own = new Map(
    select(page, "div.p-room__caset__category.ext-unique").map((box) => [
      textOf(select(box, "h4")[0]),
      itemsIn(box),
    ]),
  );
  return select(page, "div.c-tab__content").flatMap((tab) => {
    // Equipment every room of this kind has.
    const common = [
      ...select(tab, "div.p-room__common"),
      ...select(tab, "div.p-room__equipContent"),
    ].flatMap(itemsIn);
    return select(tab, "tr.p-room__caset__row").map((row) => {
      const number = textOf(select(row, "h3")[0]);
      return tableRow(building, row, [...common, ...(own.get(number) ?? [])], now);
    });
  });
}

// "22,000円", "1ヶ月", "賃料の1.1ヶ月分" or "なし".
function feeIn(value: string | undefined, rentYen: number, at: string): Fee | null {
  if (value === undefined) return null;
  if (/^(?:なし|無し?|不要)/.test(value)) return { state: "zero", from: "listing", at };
  const months = /(\d+(?:\.\d+)?)\s*(?:ヶ|か|カ|ケ)月/.exec(value)?.[1];
  if (months) return known(Math.round(Number(months) * rentYen), at);
  const yen = /[¥￥]\s*([\d,]+)|([\d,]+)\s*円/.exec(value);
  return yen ? known(toYen(yen[1] ?? yen[2]!), at) : { state: "unknown" };
}

function tableOf(article: PageTree): Map<string, string> {
  const rows = new Map<string, string>();
  for (const tr of select(article, "tr")) {
    let name = "";
    for (const cell of children(tr))
      if (cell.tag === "th") name = textOf(cell);
      else if (cell.tag === "td") rows.set(name, textOf(cell));
  }
  return rows;
}

// A block of a flat or house Oakhouse lets for someone else.
function flatBlock(building: Building, article: PageTree, plan: string | null, now: string): Row {
  const number = textOf(select(article, "p.p-room__caset__number")[0]);
  const [name = "", mark = ""] = number.split("|").map((part) => part.trim());
  const label = name && name !== "-" ? name : null;
  const text = textOf(article);
  const table = tableOf(article);
  const rent = /[¥￥]\s*([\d,]+)/.exec(table.get("賃料") ?? "")?.[1];
  if (!rent) return { label, text, room: null };
  const rentYen = toYen(rent);
  const details = new Map(
    select(article, "div.p-room__inlinelist").flatMap((list) =>
      select(list, "span").map((span) => {
        const [key = "", ...rest] = textOf(span).split("：");
        return [key.trim(), rest.join("：").trim()] as const;
      }),
    ),
  );
  const move = details.get("引き渡し・入居") ?? "";
  let status: ReadRoom["status"] = null;
  if (/満室|成約/.test(mark)) status = "full";
  else if (/予定|相談/.test(mark)) status = "soon";
  else if (/空室/.test(mark)) status = "open";
  const size = /([\d.]+)\s*(?:m²|㎡|m2)/.exec(details.get("広さ") ?? "")?.[1];
  const floor = /^(\d+)階/.exec(details.get("所在階") ?? "")?.[1];
  const fee = (value: string | undefined): Fee | null => feeIn(value, rentYen, now);
  const guarantor = /利用なし|加入不要|^不要/.test(table.get("保証会社") ?? "");
  const stated = {
    common: fee(table.get("共益費・管理費")),
    deposit: fee(table.get("敷金")),
    key_money: fee(table.get("礼金")),
    agency: fee(table.get("仲介手数料")),
    guarantor: guarantor ? known(0, now) : null,
    // Our fees have one place for what is paid at signing; a second such fee is left out.
    contract: fee(table.get("事務手数料") ?? table.get("鍵交換費用")),
    cleaning: fee(table.get("室内清掃費用") ?? table.get("退去時クリーニング費用")),
  };
  const room = roomOf(building, {
    label,
    layout: details.get("間取り") || null,
    sizeSqm: size ? Number(size) : null,
    rentYen,
    statedTotalYen: null,
    status,
    availableFrom: dayIn(move) ?? (/即/.test(move) ? building.updatedOn : dayIn(mark)),
    fees: Object.fromEntries(Object.entries(stated).filter(([, value]) => value !== null)),
    floor: floor ? Number(floor) : null,
    minMonths: building.minMonths,
    items: itemsIn(article),
    photos: picturesIn(article),
    planUrl: plan,
  });
  return { label, text, room };
}

function flatBlocks(page: PageTree, building: Building, now: string): Row[] {
  const blocks = select(page, "article.p-room__caset");
  const drawings = select(page, "ul.ext-drawing").flatMap(picturesIn);
  // Only where there is one of each does a drawing say which home it shows.
  const plan = blocks.length === 1 && drawings.length === 1 ? drawings[0]! : null;
  return blocks.map((article) => flatBlock(building, article, plan, now));
}

function readHome(page: PageTree, _read: ReadResult, url: string): ReadResult {
  const empty: ReadResult = { rooms: [], houses: [], statedFree: null, rejected: [] };
  const now = new Date().toISOString();
  const building = buildingOf(page, now);
  // A hotel page, or a layout this reader does not know: nothing is better than a guess.
  if (!building) return empty;
  const rows = [...tableRows(page, building, now), ...flatBlocks(page, building, now)];
  const card: HouseCard = {
    name: building.name,
    homeKind: building.kind,
    rentFromYen: null,
    rentToYen: null,
    stops: building.stops,
    facts: building.facts,
    url,
  };
  const none = !rows.length && textOf(page).includes("現在空室、空室予定のお部屋がありません");
  return {
    rooms: rows.flatMap((row) => row.room ?? []),
    houses: [card],
    statedFree: none ? 0 : null,
    rejected: rows
      .filter((row) => !row.room)
      .map((row) => ({ why: "no clear rent", text: row.text.slice(0, 200) })),
  };
}

export const oakhouse: Site = {
  id: "oakhouse",
  name: "Oakhouse",
  hosts: ["oakhouse.jp"],
  // The site's own feature pages. Its lists are empty without scripts, so none is opened.
  codes: {
    monthly_ok: "/kodawari/monthly",
    furnished: "/kodawari/furnished",
    foreigners_ok: "/kodawari/worldwide",
    couples_ok: "/kodawari/couple",
    students_ok: "/kodawari/student",
    bicycle_parking: "/kodawari/parkingcycle",
    motorbike_parking: "/kodawari/motorbikes_parking",
    delivery_box: "/kodawari/deliverylocker",
  },
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [SITEMAP],
  kindOf: (url) => {
    const kind = /^\/(house|apartment)\/\d+\/?$/.exec(new URL(url).pathname)?.[1];
    if (!kind) return null;
    return kind === "house" ? "share_house" : "apartment";
  },
  fix: readHome,
};
