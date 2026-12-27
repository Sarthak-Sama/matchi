import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { normalize, stopsIn, tokyoDay } from "../reader/fields.js";
import {
  feeIn,
  first,
  known,
  linesOf,
  noRoom,
  select,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// One list names every house. A house's page lists each room with its state, and prices only the
// free ones, so a room that is let is left out.

const HOST = "https://www.zestshare.jp";
const LIST_PATH = /^\/sharehouse\/?$/;
const HOUSE_PATH = /^\/(?!sharehouse\/?$)[a-z0-9-]+\/?$/;
const WARD_ADDRESS = /^東京都\S+?区/;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

function cardOf(
  name: string,
  url: string,
  rentFromYen: number | null,
  stops: HouseCard["stops"],
): HouseCard {
  return {
    name,
    url,
    rentFromYen,
    rentToYen: null,
    stops,
    facts: known({ walk_minutes: walkOf(stops) }),
    homeKind: "share_house",
  };
}

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const block of select(page, "article.index_contents")) {
    const title = first(block, "h1");
    const link = title && first(title, "a");
    if (!link?.href) continue;
    const rent = yenIn(textOf(first(block, "p.price")));
    const stops = stopsIn(textOf(first(block, "small")));
    const house = cardOf(normalize(textOf(link)), link.href, rent, stops);
    if (textOf(first(block, "span.vc")) === "満室") house.status = "full";
    found.houses.push(house);
    found.words.set(house, textOf(block));
  }
  return found;
}

// Each "<dt>label</dt><dd>what it says</dd>".
function termsOf(page: PageTree): Map<string, PageTree> {
  return new Map(
    select(page, "dl").flatMap((list) => {
      const value = first(list, "dd");
      return value ? [[textOf(first(list, "dt")), value] as const] : [];
    }),
  );
}

// A line of the basic facts, such as "所在地 : 東京都…".
const basicLines = (basics: PageTree | undefined, label: string): string[] => {
  const line = basics && select(basics, "p").find((at) => textOf(at).includes(label));
  return linesOf(line && first(line, "strong"));
};

// "女性のみ" for the whole house, or a rule for each floor.
function womenOnly(rules: string, label: string): FactValues {
  if (!rules.includes("男女")) return rules.includes("女性のみ") ? { women_only: true } : {};
  const floor = label.length === 3 ? label[0] : undefined;
  const rule = new RegExp(`${floor}階\\s*(女性のみ|男女)`).exec(rules)?.[1];
  return floor && rule ? { women_only: rule === "女性のみ" } : {};
}

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  rules: string;
  facts: FactValues;
}

function houseOf(page: PageTree): House | null {
  const name = normalize(textOf(first(page, "h1.page_title")));
  const terms = termsOf(page);
  const basics = terms.get("基本情報");
  const address = basicLines(basics, "所在地").join("");
  if (!name || !WARD_ADDRESS.test(address)) return null;
  const stops = stopsIn(basicLines(basics, "最寄駅").join("\n"));
  const rules = textOf(terms.get("入居条件"));
  return {
    name,
    address,
    stops,
    rules,
    facts: { ...factsIn(textOf(terms.get("個室設備"))), ...known({ walk_minutes: walkOf(stops) }) },
  };
}

function roomOf(house: House, block: PageTree, label: string, now: Date): ReadRoom | null {
  const lines = select(block, "li").map((line) => textOf(line).replaceAll("\n", ""));
  const said = (name: string): string =>
    lines.find((line) => line.startsWith(name))?.slice(name.length + 1) ?? "";
  const rentYen = yenIn(said("賃料"));
  if (!rentYen) return null;
  const common = said("共益費");
  const note = said("その他");
  const picture = first(block, "img")?.src;
  return {
    ...noRoom(rentYen),
    status: "open",
    availableFrom: tokyoDay(now),
    label,
    tatami: Number(/([\d.]+)畳/.exec(said("広さ"))?.[1]) || null,
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    fees: common ? { common: feeIn(common, rentYen, now.toISOString()) } : {},
    facts: {
      ...house.facts,
      ...factsIn(note),
      ...(/エアコン.*(使え|利用でき)ません/.test(note) ? { aircon: false } : {}),
      ...womenOnly(house.rules, label),
    },
    photos: picture ? [{ url: picture, label: "" }] : null,
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page);
  if (!house) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = cardOf(house.name, url, null, house.stops);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  let free = 0;
  for (const block of select(page, "li")) {
    const label = /^(\w+)号室$/.exec(textOf(first(block, "h3")))?.[1];
    if (!label || textOf(first(block, "em")) !== "空室") continue;
    free += 1;
    const room = roomOf(house, block, label, now);
    if (!room) {
      found.rejected.push({ why: "a free room with no rent", text: textOf(block) });
      continue;
    }
    found.rooms.push({ ...room, url });
    found.words.set(found.rooms.at(-1)!, textOf(block));
  }
  found.statedFree = free;
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (LIST_PATH.test(path)) return readList(page);
  return HOUSE_PATH.test(path) ? readHouse(page, url, now) : nothing();
}

export const zestshare: Site = {
  id: "zestshare",
  name: "Zest share",
  hosts: ["zestshare.jp"],
  // It has no search filters.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/sharehouse/`],
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
