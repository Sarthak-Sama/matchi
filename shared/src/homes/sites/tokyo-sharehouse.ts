import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fee, FeeKey, Fees } from "../../contracts/fees.js";
import type {
  HouseCard,
  HuntBrief,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
  StationStop,
} from "../../contracts/hunt.js";
import { stopsIn } from "../reader/fields.js";
import { oncePerStation } from "./find-in-page.js";
import {
  feeIn,
  findAll,
  first,
  floorOf,
  hasClass,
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

const ORIGIN = "https://tokyosharehouse.com";
const LIST_PATH = /^\/jpn\/area\/search\/\d+\/(?:page:\d+)?$/;
const HOUSE_PATH = /^\/jpn\/house\/detail\/\d+\/$/;
const ROOMS_PATH = /^\/jpn\/house\/room\/\d+\/(?:empty\/)?$/;

// Their areas by number. The rest of their fifty or so are outside the 23 wards.
const AREAS = {
  1: "Ikebukuro and Otsuka",
  2: "Shinjuku, Yoyogi and Takadanobaba",
  3: "Shibuya, Ebisu and Meguro",
  4: "Shinagawa, Osaki and Oimachi",
  5: "Korakuen, Ochanomizu and Iidabashi",
  6: "Roppongi, Azabu and Mita",
  7: "Tamachi, Hamamatsucho and Kachidoki",
  8: "Tokyo, Ginza and Nihonbashi",
  9: "Ueno, Asakusa and Okachimachi",
  10: "Tabata, Nippori and Kita-Senju",
  163: "Sangenjaya and Futako-Tamagawa",
  164: "Nakameguro and Jiyugaoka",
  169: "Den-en-chofu, Kamata and Haneda",
  173: "Narimasu and further out",
  175: "Akabane, Jujo and Oji",
  176: "Nishiarai and further out",
  178: "Nerima and Ekoda",
  179: "Itabashi and Takashimadaira",
  186: "Koenji, Ogikubo and Asagaya",
  187: "Nakano and Numabukuro",
  190: "Chitose-Karasuyama and Seijo",
  191: "Sasazuka, Shimokitazawa and Meidaimae",
  194: "Kameari, Ayase and Horikiri",
  197: "Skytree, Ryogoku and Kinshicho",
  198: "Kasai, Koiwa and Funabori",
  201: "Monzen-Nakacho, Toyosu and Ariake",
} as const;

// Every ward, with each area that reaches into it.
const WARDS: Readonly<Record<string, readonly (keyof typeof AREAS)[]>> = {
  13101: [5, 8, 9],
  13102: [8, 7],
  13103: [6, 7, 4],
  13104: [2, 5],
  13105: [5, 10],
  13106: [9, 10],
  13107: [197],
  13108: [201, 197],
  13109: [4],
  13110: [3, 164],
  13111: [169, 4],
  13112: [163, 191, 190, 164],
  13113: [3, 2, 191],
  13114: [187],
  13115: [186, 191],
  13116: [1],
  13117: [175, 10],
  13118: [10],
  13119: [179, 173],
  13120: [178],
  13121: [176, 10],
  13122: [194],
  13123: [198],
};

const wantsShareHouses = (brief: HuntBrief): boolean =>
  brief.kinds.length === 0 || brief.kinds.includes("share_house");

// Only the area: their other filters were not tried, so none of them may narrow a search.
function addresses(brief: HuntBrief): { url: string; covers: string }[] {
  if (!wantsShareHouses(brief)) return [];
  const areas = [...new Set(brief.wards.flatMap((ward) => WARDS[ward] ?? []))];
  return areas.map((area) => ({
    url: `${ORIGIN}/jpn/area/search/${area}/`,
    covers: `Share houses around ${AREAS[area]}, free rooms first`,
  }));
}

function nextPage(url: string): string | null {
  if (!LIST_PATH.test(new URL(url).pathname)) return null;
  const page = /page:(\d+)$/.exec(url);
  return page ? url.replace(page[0], `page:${Number(page[1]) + 1}`) : `${url}page:2`;
}

// Lines such as "東新宿駅 A1番出口 徒歩約5分" or "東新宿駅 6分": the exit is left out, and a bare time
// after a station is a walk. A station with no time is left out.
const stopsFrom = (lines: readonly string[]): StationStop[] =>
  oncePerStation(
    lines
      .flatMap((line) =>
        stopsIn(line.replace(/駅\s*\S*?口\s*/, "駅 ").replace(/駅\s*(?=\d+分)/, "駅 徒歩")),
      )
      .filter((stop) => stop.walkMinutes !== null),
  );

// Who may move in. Who lives there now is never read.
function entryFacts(text: string): FactValues {
  const facts: FactValues = {};
  if (text.includes("女性専用")) facts.women_only = true;
  else if (text.includes("男性")) facts.women_only = false;
  else if (text.includes("女性")) facts.women_only = true;
  if (/男性(?:専用|限定)/.test(text)) facts.men_only = true;
  else if (text.includes("男性")) facts.men_only = !text.includes("女性");
  const oldest = /(\d)0代まで/.exec(text);
  const limit = /(\d{2})歳まで/.exec(text);
  if (oldest) facts.max_age = Number(oldest[1]) * 10 + 9;
  if (limit) facts.max_age = Number(limit[1]);
  return facts;
}

const absolute = (href: string): string => new URL(href, ORIGIN).href;

const STATUS = { 空室: "open", 空室予定: "soon", 満室: "full" } as const;

const definition = (item: PageTree, name: string): PageTree | undefined =>
  first(first(item, `dl.${name}`) ?? item, "dd");

function houseCard(item: PageTree): HouseCard | null {
  const title = first(item, "div.houseName");
  const link = title && findAll(title, (n) => HOUSE_PATH.test(n.href ?? ""))[0];
  if (!link) return null;
  const rent = definition(item, "rent");
  const access = definition(item, "access");
  const stops = stopsFrom(access ? select(access, "div").map((line) => textOf(line)) : []);
  const status = textOf(first(item, "div.room-status")) as keyof typeof STATUS;
  const yen = (name: string) => yenIn(textOf(rent && first(rent, name)));
  return {
    name: textOf(link),
    rentFromYen: yen("span.min"),
    rentToYen: yen("span.max"),
    stops,
    facts: {
      ...entryFacts(textOf(definition(item, "condition"))),
      ...known({ walk_minutes: walkOf(stops) }),
    },
    url: absolute(link.href!),
    status: STATUS[status] ?? null,
    homeKind: "share_house",
  };
}

function readList(page: PageTree) {
  const words = new Map<HouseCard, string>();
  const rejected: ReadResult["rejected"] = [];
  for (const item of select(page, "div.listItem")) {
    if (!first(item, "div.lineupRight")) continue;
    const card = houseCard(item);
    if (card) words.set(card, textOf(item));
    else rejected.push({ why: "no house page", text: textOf(item).slice(0, 200) });
  }
  return { rooms: [], houses: [...words.keys()], statedFree: null, rejected, words };
}

// What the house's own page says for all its rooms. The room list page says none of it.
interface House {
  name: string | null;
  address: string | null;
  stops: StationStop[] | null;
  facts: FactValues;
  deposit: string;
  minMonths: number | null;
}

// The summary's labelled rows, and the boxes of house rules under them.
function houseRows(main: PageTree) {
  const summary = new Map<string, PageTree>();
  for (const row of select(main, "div.detail-value-area")) {
    const value = first(row, "div.labelDesc");
    if (value) summary.set(textOf(first(row, "div.label")), value);
  }
  const rules = new Map<string, PageTree>();
  for (const box of select(main, "td.condition-item")) {
    rules.set(textOf(first(box, "td.imageBlock")), box);
  }
  return { summary, rules };
}

function monthsIn(text: string): number | null {
  const term = /(\d+)\s*(年|[ヶケかカ]月)/.exec(text);
  return term ? Number(term[1]) * (term[2] === "年" ? 12 : 1) : null;
}

function houseOf(main: PageTree): House {
  const { summary, rules } = houseRows(main);
  const explained = (label: string) =>
    textOf(first(rules.get(label) ?? main, "td.explainBlock")) || "";
  const rule = (label: string) => (rules.has(label) ? explained(label) : "");
  const stops = stopsFrom(linesOf(summary.get("アクセス")));
  const facts: FactValues = {
    ...factsIn(rule("ルール")),
    ...entryFacts(textOf(summary.get("入居条件"))),
  };
  // Their box for foreigners is lit, and lists what one must bring.
  const abroad = rules.get("外国人");
  if (abroad && first(abroad, "div.foreigner-1")) facts.foreigners_ok = true;
  return {
    name: textOf(first(main, "h1")) || null,
    address: textOf(summary.get("エリア")).replace(/\s+/g, "") || null,
    stops: stops.length ? stops : null,
    facts,
    // "保証金無し" or "保証金30,000円".
    deposit: rule("保証金").replace(/保証金|\s/g, ""),
    minMonths: monthsIn(rule("契約")),
  };
}

const ICONS = [
  ["air_conditioner-on", "aircon"],
  ["loft-on", "loft"],
  ["corner_room-on", "corner"],
  ["storage-on", "closet"],
] as const satisfies readonly (readonly [string, FactKey])[];

function roomFacts(room: PageTree): FactValues {
  const lit = (icon: string) => findAll(room, (n) => hasClass(n, icon)).length > 0;
  const facts: FactValues = Object.fromEntries(
    ICONS.filter(([icon]) => lit(icon)).map(([, fact]) => [fact, true]),
  );
  if (lit("bed-on") && lit("desk-on")) facts.furnished = true;
  // The lit figures say who the room is for.
  if (lit("female-1")) facts.women_only = !lit("male-1");
  else if (lit("male-1")) facts.women_only = false;
  if (lit("male-1")) facts.men_only = !lit("female-1");
  const rule = textOf(first(room, "span.condition"));
  if (/[2二]人NG/.test(rule)) facts.two_people_ok = false;
  if (/[2二]人OK/.test(rule)) facts.two_people_ok = true;
  return facts;
}

const amountAfter = (label: string, text: string): string | undefined =>
  new RegExp(`${label}[^\\d円。/+]{0,6}([\\d,.]+\\s*万?円|なし|無し)`).exec(text)?.[1];

// The one-off costs named in a room's note. A guarantee charged as a share of rent is not read.
function noteFees(note: string, rentYen: number, at: string): Partial<Fees> {
  const fee = (text: string): Fee => feeIn(text, rentYen, at);
  const named = (key: FeeKey, label: string): Partial<Fees> => {
    const amount = amountAfter(label, note);
    return amount ? { [key]: fee(amount) } : {};
  };
  const fees: Partial<Fees> = {
    ...named("key_money", "礼金"),
    ...named("deposit", "(?:敷金|保証金|デポジット)"),
    ...named("cleaning", "清掃費(?:用)?"),
    ...named("contract", "事務手数料"),
  };
  const signing = amountAfter("契約金", note);
  if (!signing) return fees;
  // One sum, split up in brackets. When the parts do not add up to it, the sum is what is paid.
  const parts = [fees.cleaning, fees.contract].map((part) =>
    part?.state === "known" ? part.yen : 0,
  );
  if (parts[0]! + parts[1]! === yenIn(signing)) return fees;
  delete fees.cleaning;
  return { ...fees, contract: fee(signing) };
}

function priceIn(room: PageTree, row: string): string {
  return textOf(first(first(room, `div.${row}`) ?? room, "div.value"));
}

function houseRoom(item: PageTree, house: House, now: Date): ReadRoom | null {
  const rentYen = yenIn(priceIn(item, "rent-area"));
  if (!rentYen) return null;
  const at = now.toISOString();
  const kind = textOf(first(item, "div.room-info"));
  const status = first(item, "div.room-status-area");
  const open = status && findAll(status, (n) => n.cls.includes("btnAvailable")).length > 0;
  const facts: FactValues = { ...house.facts, ...roomFacts(item) };
  const sizeSqm = sizeOf(textOf(first(item, "span.width")));
  const floor = floorOf(textOf(first(item, "div.room-floor")));
  const photos = select(item, "img.room_image").flatMap((img) =>
    img.src ? [{ url: absolute(img.src), label: "" }] : [],
  );
  const room: ReadRoom = {
    ...noRoom(rentYen),
    ...(open ? { status: "open" as const } : moveIn(textOf(status), now)),
    label: textOf(first(item, "div.room-num")) || null,
    sizeSqm,
    floor,
    fees: {
      common: feeIn(priceIn(item, "fee-area"), rentYen, at),
      ...(house.deposit ? { deposit: feeIn(house.deposit, rentYen, at) } : {}),
      ...noteFees(textOf(first(item, "span.remarks")), rentYen, at),
    },
    stops: house.stops,
    address: house.address,
    facts: { ...facts, ...known({ size_sqm: sizeSqm, floor, walk_minutes: walkOf(house.stops) }) },
    photos: photos.length ? photos : null,
    previewUrl: photos[0]?.url ?? null,
    buildingName: house.name,
    minMonths: house.minMonths,
  };
  if (kind.includes("ドミトリー")) room.roomType = "dorm";
  else if (/シェア|相部屋/.test(kind)) room.roomType = "shared";
  return room;
}

// A house's own page shows a few of its free rooms and what holds for all of them; its room list
// shows every free room and no house rules. Both use the same room blocks.
function readHouse(page: PageTree, now: Date) {
  // The column beside it lists other houses.
  const main = first(page, "div.leftColumn") ?? page;
  const house = houseOf(main);
  const words = new Map<ReadRoom, string>();
  const rejected: ReadResult["rejected"] = [];
  for (const item of select(main, "div.room-item")) {
    const room = houseRoom(item, house, now);
    if (room) words.set(room, `${textOf(item)}\n${house.deposit}`);
    else rejected.push({ why: "no clear rent", text: textOf(item).slice(0, 200) });
  }
  return { rooms: [...words.keys()], houses: [], statedFree: null, rejected, words };
}

function fix(page: PageTree, _read: ReadResult, url: string, now: Date) {
  const { pathname } = new URL(url);
  if (LIST_PATH.test(pathname)) return readList(page);
  if (HOUSE_PATH.test(pathname) || ROOMS_PATH.test(pathname)) return readHouse(page, now);
  return { rooms: [], houses: [], statedFree: null, rejected: [] };
}

export const tokyoSharehouse: Site = {
  id: "tokyo-sharehouse",
  name: "Tokyo Sharehouse",
  hosts: ["tokyosharehouse.com"],
  codes: {},
  addresses,
  order: "free_first",
  nextPage,
  kindOf: (url) => {
    const { pathname } = new URL(url);
    return HOUSE_PATH.test(pathname) || ROOMS_PATH.test(pathname) ? "share_house" : null;
  },
  fix,
};
