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
  sizeOf,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A paged list names every house, and a house's page shows only the rooms that are free or will
// be. It gives the ward but not the block.

const HOST = "https://r-share-house.com";
const LIST_PATH = /^\/property-all(?:\/page\/(\d+))?\/?$/;
const HOUSE_PATH = /^\/property_information\/[^/]+\/?$/;
const WARD_ADDRESS = /^東京都[^市]+?区/;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

// "山手線-目白駅" names the line first, and the dash would stay on the station.
const stationsOf = (block: PageTree | undefined) =>
  stopsIn(
    linesOf(block)
      .map((line) =>
        line
          .replace(/^.*(?:(?:線|ライナー|エクスプレス)\s*[-‐ー－]?|(?:JR|京急)\s*[-‐ー－])\s*/, "")
          .replace(/駅\s*[-‐ー－]\s*徒歩/, "駅 徒歩"),
      )
      .join("\n"),
  );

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

// "5.3~5.9万円", "6.8万円~" or "5.5万円".
function rangeOf(text: string): Pick<HouseCard, "rentFromYen" | "rentToYen"> {
  const [, low, high] = /^([\d.]+)(?:万円?)?(?:[~〜](?:([\d.]+)万)?)?/.exec(text) ?? [];
  const yen = (man: string | undefined): number | null =>
    man && text.includes("万") ? Math.round(Number(man) * 10_000) : null;
  return { rentFromYen: yen(low), rentToYen: yen(high) };
}

function readList(page: PageTree): Fixed {
  const found = { ...nothing(), words: new Map() as Words };
  for (const link of select(page, "a")) {
    const name = normalize(textOf(first(link, "span.property_name")));
    const address = textOf(first(link, "p.area_name")).trim();
    if (!link.href || !name || !WARD_ADDRESS.test(address)) continue;
    const stops = stationsOf(first(link, "p.route"));
    const house = cardOf(name, link.href, rangeOf(textOf(first(link, "span.fee"))), stops);
    if (textOf(first(link, "p.vacant")).includes("満室")) house.status = "full";
    found.houses.push(house);
    found.words.set(house, textOf(link));
  }
  return found;
}

const labelOf = (row: PageTree): string =>
  textOf(first(row, "p.fixed")) || textOf(first(row, "p.fixed2"));

// Each "<p class=fixed>label</p><p class=item>what it says</p>".
function detailsOf(page: PageTree): Map<string, string> {
  return new Map(
    select(page, "div.title-detail").map((row) => [labelOf(row), textOf(first(row, "p.item"))]),
  );
}

// "50歳未満" stops a year short of "50歳まで".
function oldestIn(text: string): number | null {
  const limit = /(\d{2})歳(未満|まで|以下)/.exec(text);
  return limit ? Number(limit[1]) - (limit[2] === "未満" ? 1 : 0) : null;
}

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  details: Map<string, string>;
  facts: FactValues;
}

function houseOf(page: PageTree): House | null {
  const name = normalize(textOf(first(page, "div.detail_name")));
  const address = textOf(first(page, "div.detail_Simple_address")).trim();
  if (!name || !WARD_ADDRESS.test(address)) return null;
  const stops = stationsOf(first(page, "div.detail_access"));
  const details = detailsOf(page);
  const rules = details.get("入居条件") ?? "";
  return {
    name,
    address,
    stops,
    details,
    facts: {
      ...factsIn(`${details.get("個室") ?? ""}\n${rules}`),
      // "50歳未満の女性" names who may move in.
      ...(rules.includes("女性") && !rules.includes("男") ? { women_only: true } : {}),
      ...known({ max_age: oldestIn(rules), walk_minutes: walkOf(stops) }),
    },
  };
}

// The owner's questions page says the monthly fee holds power, water, gas and internet.
function feesOf(
  details: Map<string, string>,
  common: string,
  rentYen: number,
  at: string,
): ReadRoom["fees"] {
  const deposit = details.get("保証金");
  const contract = details.get("事務契約手数料") ?? details.get("契約事務手数料");
  const cleaning = details.get("償却") ?? "";
  return {
    ...(common
      ? {
          common: feeIn(common, rentYen, at),
          utilities: { state: "zero", from: "listing", at },
        }
      : {}),
    ...(deposit ? { deposit: feeIn(deposit, rentYen, at) } : {}),
    ...(contract ? { contract: feeIn(contract, rentYen, at) } : {}),
    // Kept from the deposit. Where some rooms have another figure, which rooms is not certain.
    ...(cleaning && !cleaning.includes("※") ? { cleaning: feeIn(cleaning, rentYen, at) } : {}),
  };
}

function stateOf(block: PageTree, now: Date): Pick<ReadRoom, "status" | "availableFrom"> {
  const situation = textOf(first(block, "span.situation"));
  // It writes "2027-01-10".
  const dated = moveIn(textOf(first(block, "span.timing")).replaceAll("-", "/"), now);
  if (dated.status) return dated;
  if (situation === "空室") return { status: "open", availableFrom: tokyoDay(now) };
  return { status: situation.includes("予定") ? "soon" : null, availableFrom: null };
}

// "広さ 7.4 m2(4.6畳)"
function roomOf(house: House, block: PageTree, label: string, now: Date): ReadRoom | null {
  const rows = new Map(
    select(block, "div.vacancy_information4").map((row) => [
      labelOf(row),
      textOf(first(row, "p.item")),
    ]),
  );
  const rentYen = yenIn(rows.get("賃料") ?? "");
  if (!rentYen) return null;
  const size = textOf(first(block, "p.section-head"));
  const picture = first(block, "img")?.src;
  const only = rows.get("条件") ?? "";
  const term = /最短\s*(\d+)\s*[ヶケかカヵ箇]月/.exec(house.details.get("契約期間") ?? "")?.[1];
  return {
    ...noRoom(rentYen),
    ...stateOf(block, now),
    label,
    sizeSqm: sizeOf(size),
    tatami: Number(/([\d.]+)畳/.exec(size)?.[1]) || null,
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    minMonths: term ? Number(term) : null,
    fees: feesOf(house.details, rows.get("共益費") ?? "", rentYen, now.toISOString()),
    facts: {
      ...house.facts,
      ...factsIn(only),
      ...(only.includes("男女") ? { women_only: false } : {}),
      free_internet: true,
    },
    photos: picture ? [{ url: picture, label: "" }] : null,
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page);
  if (!house) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = cardOf(house.name, url, { rentFromYen: null, rentToYen: null }, house.stops);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  const terms = [...house.details.values()].join("\n");
  for (const block of select(page, "div.vacancy_information-box")) {
    const label = textOf(first(block, "div.vacancy_information1")).replace(/号室$/, "");
    if (!label) continue;
    const room = roomOf(house, block, label, now);
    if (!room) {
      found.rejected.push({ why: "a room with no rent", text: textOf(block) });
      continue;
    }
    found.rooms.push({ ...room, url });
    found.words.set(found.rooms.at(-1)!, `${textOf(block)}\n${terms}`);
  }
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  const path = new URL(url).pathname;
  if (LIST_PATH.test(path)) return readList(page);
  return HOUSE_PATH.test(path) ? readHouse(page, url, now) : nothing();
}

export const rShare: Site = {
  id: "r-share",
  name: "R-Share",
  hosts: ["r-share-house.com"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/property-all/`],
  nextPage: (url) => {
    const at = LIST_PATH.exec(new URL(url).pathname);
    return at ? `${HOST}/property-all/page/${Number(at[1] ?? 1) + 1}/` : null;
  },
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
