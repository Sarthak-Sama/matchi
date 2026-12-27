import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { dateIn, normalize, stopsIn, tokyoDay } from "../reader/fields.js";
import {
  feeIn,
  first,
  known,
  linesOf,
  noRoom,
  select,
  sizeOf,
  tablePairs,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A share house's page states what every room shares above a table of its rooms. Flats the company
// lets or brokers have other pages, which are not read.

const HOST = "https://jafplaza.com";
const HOUSE_PATH = /^\/share_item\/[\w%-]+\/?$/;
// The company also has houses in Osaka, Aichi and Saitama.
const WARD_ADDRESS = /^東京都\S+?区/;
const DIGITS = "一二三四五六七八九";

type Words = Map<ReadRoom, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  facts: FactValues;
  minMonths: number | null;
  // One sum for every room, and the words that state it. A range is left out.
  deposit: string;
}

// The part under a heading, such as the entry rules.
function sectionOf(page: PageTree, heading: string): string {
  const section = select(page, "section").find((at) => textOf(first(at, "h4")) === heading);
  return textOf(section);
}

function houseOf(page: PageTree): House | null {
  const trail = first(page, "p.topicpath");
  const name = trail?.items.filter((item): item is string => typeof item === "string").at(-1);
  const rows = tablePairs(page);
  const address = textOf(rows.get("住所"));
  if (!name || !WARD_ADDRESS.test(address)) return null;
  const rules = sectionOf(page, "入居条件");
  // "新宿3丁目" is the station 新宿三丁目.
  const access = linesOf(rows.get("アクセス"))
    .join("\n")
    .replace(/([1-9])丁目/g, (_, n: string) => `${DIGITS[Number(n) - 1]}丁目`);
  const stops = stopsIn(access);
  const deposit = textOf(rows.get("敷金(保証金)"));
  return {
    name: normalize(name).replace(/^[\s>]+/, ""),
    address,
    stops,
    facts: {
      ...factsIn(`${textOf(rows.get("共有設備"))}\n${rules}`),
      ...(rules.includes("女性専用") ? { women_only: true } : {}),
      ...known({ walk_minutes: walkOf(stops) }),
    },
    minMonths: Number(/最短入居期間\s*(\d+)\s*[ヶヵかカ]月/.exec(rules)?.[1]) || null,
    deposit: /[~〜]/.test(deposit) ? "" : deposit,
  };
}

// "空室", "入居中", or "空室予定 2027/1/21".
function stateOf(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  if (text.startsWith("空室予定")) return { status: "soon", availableFrom: dateIn(text, now) };
  if (text === "空室") return { status: "open", availableFrom: tokyoDay(now) };
  return { status: text === "入居中" ? "full" : null, availableFrom: null };
}

function roomOf(house: House, cells: Map<string, PageTree>, now: Date): ReadRoom | null {
  const cell = (name: string): string => textOf(cells.get(name)).replaceAll("\n", " ");
  // "201(Women Only)" is a room on a floor for women.
  const [label = "", note = ""] = cell("部屋番号").split(/(?=\()/);
  const rentYen = yenIn(cell("賃料"));
  if (!label.trim() || !rentYen) return null;
  const at = now.toISOString();
  const common = cell("共益費・管理費");
  const entry = cell("入居費");
  const size = sizeOf(cell("広さ(m2)")) ?? Number(/^[\d.]+/.exec(cell("広さ(m2)"))?.[0] ?? 0);
  const kind = cell("契約種類");
  const link = cells.get("部屋番号") && first(cells.get("部屋番号")!, "a")?.href;
  return {
    ...noRoom(rentYen),
    ...stateOf(cell("状況"), now),
    label: label.trim(),
    // A room that states 0 m2 states no size.
    sizeSqm: size || null,
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    url: link ?? null,
    minMonths: house.minMonths,
    fees: {
      ...(common ? { common: feeIn(common, rentYen, at) } : {}),
      ...(entry ? { contract: feeIn(entry, rentYen, at) } : {}),
      ...(house.deposit ? { deposit: feeIn(house.deposit, rentYen, at) } : {}),
    },
    facts: {
      ...house.facts,
      ...(/women only|女性/i.test(note) ? { women_only: true } : {}),
      ...known({ size_sqm: size || null }),
    },
    ...(kind.includes("ドミトリ") ? { roomType: "dorm" as const } : {}),
    ...(kind.includes("セミ") ? { roomType: "shared" as const } : {}),
  };
}

function readHouse(page: PageTree, now: Date): Fixed {
  const house = houseOf(page);
  const table = first(page, "table.data");
  if (!house || !table) return nothing();
  const names = select(table, "th").map((th) => textOf(th).replaceAll("\n", ""));
  const found = { ...nothing(), words: new Map() as Words };
  for (const row of select(table, "tr")) {
    const values = select(row, "td");
    if (values.length === 0) continue;
    const cells = new Map(values.map((value, i) => [names[i] ?? "", value]));
    const room = roomOf(house, cells, now);
    if (!room) {
      found.rejected.push({ why: "a row that was not understood", text: textOf(row) });
      continue;
    }
    found.rooms.push(room);
    found.words.set(room, `${textOf(row)}\n${house.deposit}`);
  }
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  return HOUSE_PATH.test(new URL(url).pathname) ? readHouse(page, now) : nothing();
}

export const jfPlaza: Site = {
  id: "jf-plaza",
  name: "J&F Plaza",
  hosts: ["jafplaza.com"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/wp-sitemap-posts-share_item-1.xml`],
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
