// What the sites' own fixes share: walking a page and reading what its cells hold.
import type { Fee, Fees } from "../../contracts/fees.js";
import type { HuntBrief, PageTree, ReadRoom } from "../../contracts/hunt.js";
import type { FactKey, FactValues, Wish } from "../../contracts/facts.js";
import { layoutOf, meetsLayout } from "../../domain/layout.js";
import { builtYearIn, normalize, stopsIn, tokyoDay } from "../reader/fields.js";

export function findAll(node: PageTree, match: (node: PageTree) => boolean): PageTree[] {
  const found: PageTree[] = [];
  const waiting: PageTree[] = [node];
  while (waiting.length) {
    const at = waiting.pop()!;
    if (match(at)) found.push(at);
    for (let i = at.items.length - 1; i >= 0; i -= 1) {
      const item = at.items[i]!;
      if (typeof item !== "string") waiting.push(item);
    }
  }
  return found;
}

export const hasClass = (node: PageTree, name: string): boolean =>
  node.cls.split(" ").includes(name);

// "tag.class", ".class" or "tag".
export function select(node: PageTree, selector: string): PageTree[] {
  const [tag, name] = selector.split(".");
  return findAll(node, (at) => (!tag || at.tag === tag) && (!name || hasClass(at, name)));
}

export const first = (node: PageTree, selector: string): PageTree | undefined =>
  select(node, selector)[0];

const INLINE_TAGS = new Set(["a", "b", "em", "i", "small", "span", "strong", "sup", "sub"]);

function blocks(node: PageTree): string {
  return node.items
    .map((item) => {
      if (typeof item === "string") return normalize(item);
      return INLINE_TAGS.has(item.tag) ? blocks(item) : `\n${blocks(item)}\n`;
    })
    .join("");
}

// One line for each block, with full-width letters and digits made plain.
export const textOf = (node: PageTree | undefined): string =>
  node
    ? blocks(node)
        .replace(/ *\n\s*/g, "\n")
        .trim()
    : "";

export const linesOf = (node: PageTree | undefined): string[] =>
  textOf(node).split("\n").filter(Boolean);

// Each table label with the cell after it. The first of a repeated label wins.
export function tablePairs(node: PageTree): Map<string, PageTree> {
  const pairs = new Map<string, PageTree>();
  for (const row of select(node, "tr")) {
    let label: string | null = null;
    for (const cell of row.items) {
      if (typeof cell === "string") continue;
      if (cell.tag === "th") label = textOf(cell).replace(/\s+/g, "");
      else if (cell.tag === "td" && label !== null) {
        if (!pairs.has(label)) pairs.set(label, cell);
        label = null;
      }
    }
  }
  return pairs;
}

export const yenIn = (text: string): number | null => {
  // "1万5000円" is 15,000.
  const man = /(\d+(?:\.\d+)?)\s*万(?:\s*(\d,?\d{3})\s*円)?/.exec(text);
  if (man) return Math.round(Number(man[1]) * 10_000 + Number(man[2]?.replace(",", "") ?? 0));
  const yen =
    /(\d{1,3}(?:,\d{3})+|\d+)\s*円/.exec(text) ?? /¥\s*(\d{1,3}(?:,\d{3})+|\d+)/.exec(text);
  return yen ? Number(yen[1]!.replaceAll(",", "")) : null;
};

const MONTHS = /(\d+(?:\.\d+)?)\s*(?:ヶ|ケ|か|カ|ヵ|箇)月/;

// One cell that holds one fee: an amount, months of rent, none, or nothing we can read.
export function feeIn(text: string, rentYen: number, at: string): Fee {
  const clean = text.trim();
  const months = MONTHS.exec(clean);
  const yen = months ? Math.round(Number(months[1]) * rentYen) : yenIn(clean);
  if (yen !== null && yen > 0) return { state: "known", yen, from: "listing", at };
  const none = yen === 0 || /^(?:なし|無し?|-+|0)$|^\(?なし\)?$/.test(clean);
  return none ? { state: "zero", from: "listing", at } : { state: "unknown" };
}

export const mustWishes = (brief: HuntBrief): Map<FactKey, Wish> =>
  new Map(brief.wishes.filter((w) => w.strength === "must").map((w) => [w.fact, w]));

// The fewest bedrooms the home must have. Null when any layout will do.
export function bedroomsNeeded(brief: HuntBrief): number | null {
  const { bedrooms, ownDoors, people } = brief.party;
  const asked = bedrooms ?? (ownDoors === true && people > 1 ? people : 0);
  const least = Math.max(asked, mustWishes(brief).get("bedrooms")?.min ?? 0);
  return least > 0 ? least : null;
}

// Which of the layouts a site can filter on to ask it for. Empty when any will do.
export function layoutsToAsk(brief: HuntBrief, offered: readonly string[]): string[] {
  const least = bedroomsNeeded(brief) ?? 0;
  const most = mustWishes(brief).get("bedrooms")?.max ?? Infinity;
  const { layouts } = brief;
  if (least <= 1 && most === Infinity && !layouts) return [];
  return offered.filter((name) => {
    const rooms = layoutOf(name)?.rooms ?? 0;
    return rooms >= least && rooms <= most && (!layouts || meetsLayout(name, layouts));
  });
}

export const wantsFlats = (brief: HuntBrief): boolean =>
  brief.kinds.length === 0 || brief.kinds.some((kind) => kind !== "share_house");

// A room that says nothing but its rent, for a site's fix to fill.
export const noRoom = (rentYen: number): ReadRoom => ({
  label: null,
  layout: null,
  sizeSqm: null,
  tatami: null,
  rentYen,
  fees: null,
  statedTotalYen: null,
  status: null,
  availableFrom: null,
  stops: null,
  address: null,
  url: null,
  facts: null,
  bedroomsTatami: null,
  planUrl: null,
  previewUrl: null,
  photos: null,
  advertiser: null,
  updatedOn: null,
});

export const slashDay = (text: string): string | null => {
  const match = /(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(text);
  return match ? `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}` : null;
};

const PARTS: Record<string, string> = { 上旬: "01", 中旬: "11", 下旬: "21", 末: "28" };
const DATE = /(\d{4})[/年](\d{1,2})月?(?:\/?(\d{1,2})日?|\/?(上旬|中旬|下旬|末))?/;

// "即入居可", "2027/01下旬", "2027年1月15日" or "相談".
export function moveIn(text: string, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  const today = tokyoDay(now);
  if (/即(?:入居|可)/.test(text)) return { status: "open", availableFrom: today };
  const date = DATE.exec(text);
  if (!date) return { status: null, availableFrom: null };
  const day = date[3]?.padStart(2, "0") ?? PARTS[date[4] ?? ""] ?? "01";
  const from = `${date[1]}-${date[2]!.padStart(2, "0")}-${day}`;
  return { status: from > today ? "soon" : "open", availableFrom: from };
}

export const floorOf = (text: string): number | null => {
  // "1-2階" is a home on two floors, which is no one floor.
  const match = /^(B|地下)?(\d{1,2})(?![\d~-])/.exec(text);
  return match ? Number(match[2]) * (match[1] ? -1 : 1) : null;
};

export const sizeOf = (text: string): number | null => {
  const match = /(\d+(?:\.\d+)?)\s*m2/.exec(text);
  return match ? Number(match[1]) : null;
};

// The stations in a cell that lists one to a line or a list item.
export function stationsIn(cell: PageTree | undefined): ReadRoom["stops"] {
  if (!cell) return null;
  const items = select(cell, "li");
  const lines = items.map((li) => textOf(li).replaceAll("\n", " "));
  const stops = stopsIn(lines.join("\n"));
  return stops.length ? stops : null;
}

export const walkOf = (stops: ReadRoom["stops"]): number | null => {
  const walks = (stops ?? []).flatMap((s) => (s.walkMinutes === null ? [] : [s.walkMinutes]));
  return walks.length ? Math.min(...walks) : null;
};

// Only the numbers the page did give.
export const known = (numbers: Record<string, number | null | undefined>): FactValues =>
  Object.fromEntries(
    Object.entries(numbers).filter(([, value]) => value !== null && value !== undefined),
  );

export const yenOf = (fee: Fee | undefined): number =>
  fee?.state === "known" ? fee.yen : fee?.state === "zero" ? 0 : -1;

export const sumOf = (fees: ReadRoom["fees"], ...keys: (keyof Fees)[]): number =>
  keys.reduce((sum, key) => sum + Math.max(yenOf(fees?.[key]), 0), 0);

// Some sites show one home once for each shop that lets it. Rows with the same key are one home, and
// the shop with the most rows of it, then the best terms, speaks for it. `shopOf` keeps alike rows
// from one shop apart, where nothing on the page tells two rooms from one.
export function onePerFlat(
  rooms: readonly ReadRoom[],
  keyOf: (room: ReadRoom) => string,
  shopOf: (room: ReadRoom) => string | null,
  better: (a: ReadRoom, b: ReadRoom) => number,
): ReadRoom[] {
  const flats = new Map<string, Map<string | null, ReadRoom[]>>();
  for (const room of rooms) {
    const key = keyOf(room);
    const shops = flats.get(key) ?? new Map<string | null, ReadRoom[]>();
    shops.set(shopOf(room), [...(shops.get(shopOf(room)) ?? []), room]);
    flats.set(key, shops);
  }
  return [...flats.values()].flatMap(
    (shops) => [...shops.values()].sort((a, b) => b.length - a.length || better(a[0]!, b[0]!))[0]!,
  );
}

// The date itself is read: the age printed after it is rounded up, or is only "new".
export const builtFrom = (text: string, now: Date): number | null =>
  builtYearIn(`築年月 ${text.split(/[(（]/)[0]}`, now);

// How long a contract runs. A contract may give the day it ends instead, as 2028年3月.
export function termIn(contract: string): number | null {
  const term = /(?<!\d|令和\s?)(\d{1,2})(?:(年)(?!\s?\d{1,2}月)|ヶ月)/.exec(contract);
  return term ? Number(term[1]) * (term[2] ? 12 : 1) : null;
}
