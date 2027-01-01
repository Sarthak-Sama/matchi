import { factsIn, type FactKey, type FactValues } from "../../contracts/facts.js";
import type { Fee, Fees } from "../../contracts/fees.js";
import type {
  HouseCard,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
  StationStop,
} from "../../contracts/hunt.js";
import { normalize } from "../reader/fields.js";
import { oncePerStation, select, textOf, textsOf } from "./find-in-page.js";

// One page a house, with its rooms in two tabs: the free ones, and all of them. Full rooms have no
// price, so only the others are read. Fees paid once are stated once, for the whole house.

const SITEMAP = "https://couri-s.com/house-sitemap.xml";

// A house may also let studios, on terms of their own. A share room is smaller than this.
const STUDIO_TERMS = /【\s*1\s*ROOMタイプ\s*】[^【]*?(?=【|再契約料|備考)/;
const STUDIO_SQM = 16;

const sectionNamed = (page: PageTree, title: string): PageTree | undefined =>
  select(page, "section").find((section) => textsOf(section, "h1")[0] === title);

// A section's boxes, each a short title and what it says.
function boxes(page: PageTree, title: string): Map<string, string> {
  const section = sectionNamed(page, title);
  const found = new Map<string, string>();
  for (const box of section ? select(section, "div.col-12.col-lg-6") : []) {
    const name = textOf(select(box, "p.heading01")[0]);
    found.set(name, textOf(box).slice(name.length).trim());
  }
  return found;
}

function stopsOf(page: PageTree): StationStop[] {
  const access = sectionNamed(page, "アクセス");
  const stops = (access ? textsOf(access, "li") : []).flatMap((line) => {
    const found = /(\S+?)駅\s*(?:より|から)?\s*徒歩\s*(\d{1,2})\s*分/.exec(line);
    return found ? [{ station: found[1]!, walkMinutes: Number(found[2]) }] : [];
  });
  return oncePerStation(stops);
}

function minMonthsOf(stay: string): number | null {
  if (/半年/.test(stay)) return 6;
  const found = /(\d+)\s*(年|ヶ月|か月|カ月)/.exec(stay);
  return found ? Number(found[1]) * (found[2] === "年" ? 12 : 1) : null;
}

interface House {
  name: string;
  stops: StationStop[];
  facts: FactValues;
  minMonths: number | null;
  terms: string;
  hasStudios: boolean;
  // In months of rent, or in yen.
  contractMonths: number | null;
  renewalMonths: number | null;
  cleaningYen: number | null;
}

const monthsIn = (text: string, label: RegExp): number | null => {
  const found = label.exec(text)?.[1];
  return found ? Number(found) : null;
};

function houseOf(page: PageTree): House | null {
  // Written as the checks will look for it.
  const name = normalize(textOf(select(page, "h1")[0]));
  const conditions = boxes(page, "入居条件");
  if (!name || !sectionNamed(page, "空室情報")) return null;
  const terms = textOf(sectionNamed(page, "初期費用等"));
  const stated = normalize(terms);
  const plain = stated.replace(STUDIO_TERMS, "");
  const equipment = [...boxes(page, "共有設備").values(), ...boxes(page, "ルール").values()];
  const facts: FactValues = Object.assign({}, ...equipment.map((item) => factsIn(item)));
  const oldest = /(\d{2})\s*歳以下/.exec(conditions.get("年齢制限") ?? "")?.[1];
  if (oldest) facts.max_age = Number(oldest);
  const others = conditions.get("その他") ?? "";
  if (/外国人/.test(others)) facts.foreigners_ok = true;
  if (/日常会話程度の日本語|日本語の読み書き/.test(others)) facts.japanese_needed = true;
  const cleaning = /クリーニング費用\s*([\d,]+)\s*円/.exec(plain)?.[1];
  return {
    name,
    stops: stopsOf(page),
    facts,
    minMonths: minMonthsOf(conditions.get("最低入居期間") ?? ""),
    terms,
    hasStudios: plain !== stated,
    contractMonths: monthsIn(plain, /契約手数料\s*(?:賃料\s*)?(\d+(?:\.\d+)?)\s*[ヶかカ]月/),
    renewalMonths: monthsIn(plain, /再契約(?:手数)?料\s*賃料の\s*(\d+(?:\.\d+)?)\s*[ヶかカ]月/),
    cleaningYen: cleaning ? Number(cleaning.replace(/,/g, "")) : null,
  };
}

const yenIn = (text: string, label: string): number | null => {
  const found = new RegExp(`${label}\\s*[¥￥]\\s*([\\d,]+)`).exec(text)?.[1];
  return found ? Number(found.replace(/,/g, "")) : null;
};

function feesOf(house: House, rentYen: number, common: number | null, at: string): Partial<Fees> {
  const known = (yen: number): Fee =>
    yen > 0 ? { state: "known", yen, from: "listing", at } : { state: "zero", from: "listing", at };
  const fees: Partial<Fees> = {};
  if (common !== null) fees.common = known(common);
  if (house.contractMonths !== null)
    fees.contract = known(Math.round(house.contractMonths * rentYen));
  if (house.renewalMonths !== null) fees.renewal = known(Math.round(house.renewalMonths * rentYen));
  if (house.cleaningYen !== null) fees.cleaning = known(house.cleaningYen);
  return fees;
}

const NO_TERMS = { contractMonths: null, renewalMonths: null, cleaningYen: null };

interface Row {
  full: boolean;
  room: ReadRoom | null;
  text: string;
}

function roomOf(house: House, row: PageTree, now: string): Row | null {
  const [number, ...cells] = textsOf(row, "li.list-group-item");
  if (!number || !/^[A-Z]?-?\d{1,4}[A-Z]?$/.test(number)) return null;
  const text = textOf(row);
  const full = cells.some((cell) => cell === "満室");
  const rentYen = yenIn(text, "賃料");
  if (full || rentYen === null) return { full, room: null, text };
  // Only free rooms have a price: with no date it is free now.
  const soon = /空室予定\s*[:：]?\s*(\d{4}-\d{2}-\d{2})/.exec(text)?.[1] ?? null;
  const size = /([\d.]+)\s*(?:㎡|m²|m2)/.exec(text)?.[1];
  const sizeSqm = size ? Number(size) : null;
  // Which terms a studio gets is not said on its row, so it gets none.
  const isStudio = house.hasStudios && (sizeSqm === null || sizeSqm >= STUDIO_SQM);
  const common = yenIn(text, "共益費");
  const facts: FactValues = { ...house.facts };
  if (/男女OK|男性専用|男性限定/.test(text)) facts.women_only = false;
  if (/男女OK/.test(text)) facts.men_only = false;
  if (/男性専用|男性限定/.test(text)) facts.men_only = true;
  if (/女性専用|女性限定/.test(text)) facts.women_only = true;
  if (/二人入居可|2人入居可/.test(text)) facts.two_people_ok = true;
  const walks = house.stops.map((stop) => stop.walkMinutes!);
  const numbers: Partial<Record<FactKey, number | null>> = {
    size_sqm: sizeSqm,
    walk_minutes: walks.length ? Math.min(...walks) : null,
  };
  for (const [key, value] of Object.entries(numbers))
    if (value !== null) facts[key as FactKey] = value;
  const photos = select(row, "a.img-fluid").flatMap((a) =>
    a.href ? [{ url: a.href, label: "" }] : [],
  );
  const room: ReadRoom = {
    label: number,
    layout: null,
    sizeSqm,
    tatami: null,
    rentYen,
    fees: feesOf(isStudio ? { ...house, ...NO_TERMS } : house, rentYen, common, now),
    statedTotalYen: null,
    status: soon ? "soon" : "open",
    availableFrom: soon,
    stops: house.stops,
    address: null,
    url: null,
    facts,
    bedroomsTatami: null,
    planUrl: null,
    previewUrl: photos[0]?.url ?? null,
    photos,
    advertiser: null,
    updatedOn: null,
    buildingName: house.name,
    minMonths: house.minMonths,
    pageTerms: house.terms,
  };
  return { full, room, text };
}

function readHouse(page: PageTree, _read: ReadResult, url: string): ReadResult {
  const house = houseOf(page);
  if (!house) return { rooms: [], houses: [], statedFree: null, rejected: [] };
  // The tab of all rooms holds the most; the other repeats some of them.
  const tabs = select(page, "div.tab-pane").map((tab) =>
    select(tab, "div.row.gy-4").flatMap(
      (row) => roomOf(house, row, new Date().toISOString()) ?? [],
    ),
  );
  const rows = tabs.sort((a, b) => b.length - a.length)[0] ?? [];
  const offered = rows.filter((row) => !row.full);
  const card: HouseCard = {
    name: house.name,
    homeKind: "share_house",
    rentFromYen: null,
    rentToYen: null,
    stops: house.stops,
    facts: house.facts,
    url,
  };
  return {
    rooms: offered.flatMap((row) => row.room ?? []),
    houses: [card],
    // With every row understood, this tells the store that the other rooms are taken.
    statedFree: rows.length ? offered.length : null,
    rejected: offered
      .filter((row) => !row.room)
      .map((row) => ({ why: "no clear rent", text: row.text.slice(0, 200) })),
  };
}

export const couri: Site = {
  id: "couri",
  name: "COURI",
  hosts: ["couri-s.com"],
  // It has no search of its own to set.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [SITEMAP],
  kindOf: (url) => (/^\/house\/[^/]+\/?$/.test(new URL(url).pathname) ? "share_house" : null),
  fix: readHouse,
};
