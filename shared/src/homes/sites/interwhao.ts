import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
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

// One list names every house in Tokyo. A house's page gives its terms and a table of the rooms it is
// showing, two lines a room.

const HOST = "https://www.interwhao.co.jp";
const LIST_PATH = /^\/area\/tokyo\/?$/;
const HOUSE_PATH = /^\/[\w-]+\.html$/;
const WARD_ADDRESS = /^東京都\S+?区/;
const MAX_PHOTOS = 8;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

// "ハウス名（新宿直通12分!）女性専用♪" is the house before the bracket.
const nameIn = (text: string): string => normalize(text.split("|")[0]!.split(/[(（]/)[0]!).trim();

function cardOf(
  name: string,
  url: string,
  rents: number[],
  stops: HouseCard["stops"],
  facts: FactValues,
): HouseCard {
  return {
    name,
    url,
    rentFromYen: rents.length ? Math.min(...rents) : null,
    rentToYen: rents.length ? Math.max(...rents) : null,
    stops,
    facts,
    homeKind: "share_house",
  };
}

const rentsIn = (text: string): number[] =>
  [...text.matchAll(/\d{2,3},\d{3}/g)].map(([yen]) => Number(yen.replace(",", "")));

// The list's table of terms: a label, then what it says.
function termsOf(block: PageTree): Map<string, PageTree> {
  const terms = new Map<string, PageTree>();
  for (const list of select(block, "dl")) {
    let label = "";
    for (const item of list.items) {
      if (typeof item === "string") continue;
      if (item.tag === "dt") label = textOf(item);
      else if (item.tag === "dd") terms.set(label, item);
    }
  }
  return terms;
}

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const block of select(page, "section")) {
    const link = first(block, "h2") && first(first(block, "h2")!, "a");
    const url = link?.href ?? "";
    if (!url.startsWith(`${HOST}/`) || !HOUSE_PATH.test(new URL(url).pathname)) continue;
    const terms = termsOf(block);
    const rents = rentsIn(textOf(terms.get("家賃")));
    const stops = stopsIn(textOf(terms.get("最寄駅")));
    const facts = { ...known({ walk_minutes: walkOf(stops) }) };
    const house = cardOf(nameIn(textOf(link)), url, rents, stops, facts);
    found.houses.push(house);
    found.words.set(house, textOf(block));
  }
  return found;
}

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  facts: FactValues;
  minMonths: number | null;
  billsIncluded: boolean;
}

function houseOf(page: PageTree): House | null {
  const title = textOf(first(page, "h1"));
  // Some houses write their labels as "<所在地>".
  const rows = new Map(
    [...tablePairs(page)].map(([label, cell]) => [label.replace(/[<>]/g, ""), cell]),
  );
  const address = normalize(textOf(rows.get("所在地")));
  if (!title || !WARD_ADDRESS.test(address)) return null;
  const said = (...labels: string[]): string =>
    labels.map((label) => textOf(rows.get(label))).join("\n");
  const access = linesOf(rows.get("最寄駅")).concat(linesOf(rows.get("交通機関")));
  const stops = stopsIn(access.filter((line) => line.includes("徒歩")).join("\n"));
  const rules = said("入居条件", "家賃", "賃料");
  const oldest = Number(/(\d{2})歳まで/.exec(rules)?.[1]) || null;
  // "トイレ(女性専用あり)" is about a toilet, not about who may live here.
  const equipment = factsIn(said("個室設備", "共有設備", "共用設備"));
  delete equipment.women_only;
  delete equipment.men_only;
  return {
    name: nameIn(title),
    address,
    stops,
    facts: {
      ...equipment,
      ...(title.includes("女性専用") ? { women_only: true } : {}),
      ...(rules.includes("二人入居不可") ? { two_people_ok: false } : {}),
      ...known({ max_age: oldest, walk_minutes: walkOf(stops) }),
    },
    minMonths: Number(/最低契約期間\D{0,3}(\d+)\s*[ヶヵかカ]月/.exec(textOf(page))?.[1]) || null,
    billsIncluded: /(電気|ガス|水道)[^)）\n]*(含|込)/.test(said("共益費", "家賃", "賃料")),
  };
}

// "空室", "入居中", "満室", or "3/1以降空室予定".
function stateOf(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  const today = tokyoDay(now);
  if (text.includes("空室予定")) {
    const day = dateIn(text, now);
    return { status: day && day <= today ? "open" : "soon", availableFrom: day };
  }
  if (text === "空室") return { status: "open", availableFrom: today };
  return { status: ["入居中", "満室"].includes(text) ? "full" : null, availableFrom: null };
}

interface Cells {
  // 部屋番号, 写真, 家賃, 共益費, 管理料, 初回総額.
  money: PageTree[];
  // 広さ, 空室状態, 備考.
  room: PageTree[];
}

// Some rents are typed without 円.
function sumIn(cell: PageTree | undefined): string {
  const said = textOf(cell);
  return /^[\d,]+$/.test(said) ? `${said}円` : said;
}

function roomOf(house: House, cells: Cells, url: string, now: Date): ReadRoom | null {
  const [number, pictures, rent, common, entry] = cells.money;
  const [area, state, note] = cells.room;
  const label = textOf(number);
  const rentYen = yenIn(sumIn(rent));
  if (!label || !rentYen) return null;
  const at = now.toISOString();
  const size = normalize(textOf(area));
  const sizeSqm = sizeOf(size);
  const fees: Partial<Fees> = {
    common: feeIn(textOf(common), rentYen, at),
    contract: feeIn(textOf(entry), rentYen, at),
    ...(house.billsIncluded ? { utilities: { state: "zero", from: "listing", at } } : {}),
  };
  const photos = (pictures ? select(pictures, "a") : [])
    .flatMap((link) => (link.href?.startsWith(`${HOST}/`) ? [link.href] : []))
    .slice(0, MAX_PHOTOS)
    .map((photo) => ({ url: photo, label: "" }));
  return {
    ...noRoom(rentYen),
    ...stateOf(textOf(state), now),
    label,
    sizeSqm,
    tatami: Number(/([\d.]+)\s*畳/.exec(size)?.[1]) || null,
    fees,
    url,
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    minMonths: house.minMonths,
    facts: {
      ...house.facts,
      ...(textOf(note).includes("女性専用") ? { women_only: true } : {}),
      ...known({ size_sqm: sizeSqm }),
    },
    photos: photos.length ? photos : null,
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page);
  if (!house) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = cardOf(house.name, url, [], house.stops, house.facts);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  const table = select(page, "table").find((at) => textOf(at).includes("部屋番号"));
  const body = table && first(table, "tbody");
  const lines = body ? select(body, "tr").map((row) => select(row, "td")) : [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const cells = { money: lines[i]!, room: lines[i + 1]! };
    const words = [...cells.money.map(sumIn), ...cells.room.map(textOf)].join("\n");
    // The table ends on a blank pair.
    if (!textOf(cells.money[0])) continue;
    const room = roomOf(house, cells, url, now);
    if (!room) {
      found.rejected.push({ why: "a row that was not understood", text: words });
      continue;
    }
    found.rooms.push(room);
    found.words.set(room, words);
  }
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (LIST_PATH.test(path)) return readList(page);
  return HOUSE_PATH.test(path) ? readHouse(page, url, now) : nothing();
}

export const interwhao: Site = {
  id: "interwhao",
  name: "Interwhao",
  hosts: ["interwhao.co.jp"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/area/tokyo`],
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
