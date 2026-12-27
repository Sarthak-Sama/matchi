import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { normalize, stopsIn, tokyoDay } from "../reader/fields.js";
import {
  feeIn,
  first,
  known,
  linesOf,
  moveIn,
  noRoom,
  select,
  tablePairs,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A list for each ward names its houses, and a house's page tables only the rooms that are free.
// The list of every house is not used: it holds Chiba, Kanagawa and Saitama ones too, without saying
// where they are.

const HOST = "https://fineselect.jp";
const WARDS =
  "千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川".split(
    "|",
  );
const LIST_PATH = /^\/sys\/properties\/lists\/?$/i;
const HOUSE_PATH = /^\/sys\/properties\/view\/\d+\/?$/;
const WARD_ADDRESS = new RegExp(`^(?:東京都)?(?=(?:${WARDS.join("|")})区)`);

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

function cardOf(
  name: string,
  url: string,
  rent: Pick<HouseCard, "rentFromYen" | "rentToYen">,
  stops: HouseCard["stops"],
): HouseCard {
  return {
    name,
    url,
    ...rent,
    stops,
    facts: known({ walk_minutes: walkOf(stops) }),
    homeKind: "share_house",
  };
}

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const item of select(page, "li")) {
    const name = normalize(textOf(first(item, "p.rec_list_tit")));
    const link = first(item, "a");
    if (!name || !link?.href) continue;
    // "63,000円~65,000円", one rent, or nothing.
    const [low = "", high = ""] = textOf(first(item, "p.rec_list_price")).split("~");
    const house = cardOf(
      name,
      new URL(link.href, HOST).href,
      { rentFromYen: yenIn(low), rentToYen: yenIn(high) },
      [],
    );
    found.houses.push(house);
    found.words.set(house, textOf(item));
  }
  return found;
}

// "<dt>所在地</dt><dd>世田谷区…</dd>"
function accessOf(page: PageTree): Map<string, PageTree> {
  return new Map(
    select(page, "dl.room_access").flatMap((list) => {
      const value = first(list, "dd");
      return value ? [[textOf(first(list, "dt")), value] as const] : [];
    }),
  );
}

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  facts: FactValues;
}

function houseOf(page: PageTree): House | null {
  const crumb = select(page, "li.pan_list").flatMap((item) => select(item, "h3"))[0];
  const name = normalize(textOf(crumb));
  const access = accessOf(page);
  const written = textOf(access.get("所在地"));
  if (!name || !WARD_ADDRESS.test(written)) return null;
  const stops = stopsIn(linesOf(access.get("アクセス")).join("\n"));
  const rules = textOf(first(page, "p.conditions_txt"));
  const shared = new Map(
    select(page, "table.outline_table").flatMap((table) => [...tablePairs(table)]),
  );
  const facts: FactValues = factsIn(rules);
  if (textOf(shared.get("インターネット")).includes("無料")) facts.free_internet = true;
  // "外国人：パスポート、在留カード" lists what a person from abroad brings.
  if (rules.includes("外国人:")) facts.foreigners_ok = true;
  return {
    name,
    address: written.replace(WARD_ADDRESS, "東京都"),
    stops,
    facts: { ...facts, ...known({ walk_minutes: walkOf(stops) }) },
  };
}

// A note such as "デポジットは退去時に10,000円償却". One that states only what is returned gives no
// figure for what is kept.
const keptOf = (note: string): string | null => /([\d,]+円)\s*償却/.exec(note)?.[1] ?? null;

function stateOf(words: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  if (words.includes("予定"))
    return { status: "soon", availableFrom: moveIn(words, now).availableFrom };
  return { status: "open", availableFrom: tokyoDay(now) };
}

// Cells: "101 / 7.7畳", "¥63,000- / ¥19,000-", "¥30,000-", remarks.
function roomOf(house: House, block: PageTree, now: Date): ReadRoom | null {
  const cells = select(block, "td");
  const [label = "", size = ""] = linesOf(cells[0]);
  const [rent = "", common = ""] = linesOf(cells[1]);
  const rentYen = yenIn(rent);
  if (!label || !rentYen) return null;
  const at = now.toISOString();
  const deposit = textOf(cells[2]);
  const note = textOf(first(block, "p.note"));
  const remarks = textOf(cells[3]);
  const kept = keptOf(note);
  return {
    ...noRoom(rentYen),
    ...stateOf(`${remarks}\n${note}`, now),
    label,
    tatami: Number(/([\d.]+)畳/.exec(size)?.[1]) || null,
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    fees: {
      ...(common ? { common: feeIn(common, rentYen, at) } : {}),
      ...(deposit ? { deposit: feeIn(deposit, rentYen, at) } : {}),
      ...(kept ? { cleaning: feeIn(kept, rentYen, at) } : {}),
    },
    facts: { ...house.facts, ...factsIn(remarks) },
    photos: select(block, "img").flatMap(({ src }) =>
      src ? [{ url: new URL(src, HOST).href, label: "" }] : [],
    ),
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page);
  if (!house) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = cardOf(house.name, url, { rentFromYen: null, rentToYen: null }, house.stops);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  // The page tables each room twice, for wide screens and for phones.
  const wide = select(page, "div.pc").flatMap((part) => select(part, "div.vacancy_box"));
  for (const block of wide) {
    const room = roomOf(house, block, now);
    if (!room) {
      found.rejected.push({ why: "a room with no rent", text: textOf(block) });
      continue;
    }
    found.rooms.push({ ...room, url });
    found.words.set(found.rooms.at(-1)!, textOf(block));
  }
  // A full house keeps the heading with nothing under it.
  const hasVacancies = select(page, "p.room_subtit").some((title) => textOf(title) === "空室情報");
  if (hasVacancies) found.statedFree = wide.length;
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (LIST_PATH.test(path)) return readList(page);
  return HOUSE_PATH.test(path) ? readHouse(page, url, now) : nothing();
}

export const fineselect: Site = {
  id: "fineselect",
  name: "FineSelect",
  hosts: ["fineselect.jp"],
  // Its keyword filters are not ones we have checked.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () =>
    WARDS.map((ward) => `${HOST}/sys/properties/lists?city=${encodeURIComponent(`${ward}区`)}`),
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
