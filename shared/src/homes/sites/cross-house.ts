import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { Fees } from "../../contracts/fees.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { stopsIn } from "../reader/fields.js";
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

// A furnished flat's page states everything about its one room. A share house's page names one rent
// without saying which room it is for, and its rooms arrive by a later request, so it gives nothing.

const HOST = "https://x-house.co.jp";
const WARDS = [
  "chiyoda|chuo|minato|shinjuku|bunkyo|taito|sumida|koto|shinagawa|meguro|ota|setagaya",
  "shibuya|nakano|suginami|toshima|kita|arakawa|itabashi|nerima|adachi|katsushika|edogawa",
].join("|");
const HOME_PATH = new RegExp(`^/sharehouse/tokyo/city/(?:${WARDS})/xross-\\d+/?$`);
const FLAT = "家具家電付きアパートメント";
const MAX_PHOTOS = 8;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

// The summary and the detail tables; the cards of other homes below have tables of their own.
function rowsOf(page: PageTree): { rows: Map<string, PageTree>; words: string } {
  const tables = [
    ...select(page, "div.overview-table-wrap"),
    ...select(page, "div.c-table01.pc-column2"),
  ];
  const rows = tablePairs({ tag: "div", cls: "", href: null, items: tables });
  return { rows, words: tables.map(textOf).join("\n") };
}

function feesOf(
  rows: Map<string, PageTree>,
  tags: string,
  rentYen: number,
  at: string,
): Partial<Fees> {
  const fee = (text: string) => feeIn(text, rentYen, at);
  const fees: Partial<Fees> = {};
  const support = textOf(rows.get("あんしんサポート料"));
  if (support) fees.common = fee(support);
  // The first figure is struck through for a campaign, and is what is paid without it.
  const entry = textOf(rows.get("初期費用"));
  if (entry) fees.contract = fee(linesOf(rows.get("初期費用"))[0]!);
  const renewal = textOf(rows.get("再契約事務手数料"));
  if (renewal) fees.renewal = fee(renewal);
  if (tags.includes("敷金0円")) fees.deposit = { state: "zero", from: "listing", at };
  if (tags.includes("仲介手数料0円")) fees.agency = { state: "zero", from: "listing", at };
  return fees;
}

// The tags and the title together, since a rule such as women only is named in the title.
function factsOf(rows: Map<string, PageTree>, tags: string): FactValues {
  const contract = textOf(rows.get("契約期間"));
  const people = Number(/(\d+)名/.exec(textOf(rows.get("定員数")))?.[1]) || null;
  const oldest = Number(/[～~〜]\s*(\d{2})歳/.exec(textOf(rows.get("年齢制限")))?.[1]) || null;
  return {
    ...factsIn(tags),
    furnished: true,
    ...(people ? { two_people_ok: people >= 2 } : {}),
    ...(contract.includes("定期借家") ? { fixed_term: true } : {}),
    ...(textOf(rows.get("必要書類")).includes("外国籍") ? { foreigners_ok: true } : {}),
    ...known({ max_age: oldest }),
  };
}

function photosOf(page: PageTree): ReadRoom["photos"] {
  const slider = first(page, "div.main-thumbnail");
  const photos = slider
    ? select(slider, "img")
        .flatMap((image) => (image.src?.startsWith(`${HOST}/storage/`) ? [image.src] : []))
        .slice(0, MAX_PHOTOS)
        .map((url) => ({ url, label: "" }))
    : [];
  return photos.length ? photos : null;
}

function readFlat(page: PageTree, url: string, now: Date): Fixed {
  const { rows, words } = rowsOf(page);
  if (textOf(rows.get("物件タイプ")) !== FLAT) return nothing();
  // "AP12 メゾン・ド・例 201（中野）": the operator's own number, then the building.
  const [, label, name] = /^([A-Z]+\d+)\s+(.+)$/.exec(textOf(first(page, "h1"))) ?? [];
  const rentYen = yenIn(textOf(rows.get("賃料")));
  if (!label || !name || !rentYen) {
    return { ...nothing(), rejected: [{ why: "a page that was not understood", text: url }] };
  }
  const tags = textOf(first(page, "ul.card-point-list"));
  const stops = stopsIn(linesOf(rows.get("交通")).join("\n"));
  const sizeSqm = sizeOf(textOf(rows.get("専有面積")));
  const address = textOf(rows.get("住所"))
    .replace(/〒\s*[\d-]+/, "")
    .trim();
  // The heading over the room list counts the free rooms, and counts none when the home is let.
  const heading = first(page, "section.property-vacancy") ?? page;
  const free = Number(/(\d+)室/.exec(textOf(first(heading, "span.vacancy-count")))?.[1] ?? 0);
  const room: ReadRoom = {
    ...noRoom(rentYen),
    label,
    buildingName: name.replace("女性専用物件", "").trim(),
    url,
    // The day it falls free arrives with the room list.
    status: free > 0 ? "open" : "full",
    sizeSqm,
    address: address || null,
    stops,
    fees: feesOf(rows, tags, rentYen, now.toISOString()),
    facts: {
      ...factsOf(rows, `${tags}\n${name}`),
      ...known({ size_sqm: sizeSqm, walk_minutes: walkOf(stops) }),
    },
    minMonths: /最短1か月/.test(textOf(rows.get("契約期間"))) ? 1 : null,
    termMonths: /1年の定期借家/.test(textOf(rows.get("契約期間"))) ? 12 : null,
    photos: photosOf(page),
  };
  const said = [textOf(first(page, "h1")), words, tags].join("\n");
  return { ...nothing(), rooms: [room], statedFree: free, words: new Map([[room, said]]) };
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  return HOME_PATH.test(new URL(url).pathname) ? readFlat(page, url, now) : nothing();
}

export const crossHouse: Site = {
  id: "cross-house",
  name: "Cross House",
  hosts: ["x-house.co.jp"],
  // Its searches load their results by a later request, which robots.txt closes to some readers.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/sitemap.xml`],
  // Flats and share houses share one kind of address, and only a flat's page gives a room.
  kindOf: (url) => (HOME_PATH.test(new URL(url).pathname) ? "apartment" : null),
  fix: readPage,
};
