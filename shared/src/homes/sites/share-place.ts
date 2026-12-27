import type { Fees } from "../../contracts/fees.js";
import type { HouseCard, PageTree, ReadResult, ReadRoom, Site } from "../../contracts/hunt.js";
import { normalize, stopsIn } from "../reader/fields.js";
import {
  feeIn,
  first,
  known,
  linesOf,
  noRoom,
  select,
  sizeOf,
  textOf,
  walkOf,
  yenIn,
} from "./tree-find.js";

// A house's page lists its free rooms with rent and fee, above the terms every room shares. A room's
// own page adds a note on the move-in date but leaves out stations and part of the money, so it is
// not read, and the date stays unknown.

const HOST = "https://rooms.rebita.co.jp";
// Flats under "path-" are the same company's ordinary rentals.
const HOUSE_PATH = /^\/property\/sp-[a-z0-9-]+\/?$/;
const WARD_ADDRESS = /^東京都[^市]+?区/;

type Words = Map<ReadRoom | HouseCard, string>;
type Fixed = ReadResult & { words?: Words };

const nothing = (): Fixed => ({ rooms: [], houses: [], statedFree: null, rejected: [] });

// Each "<span label>所在地</span><span value>…</span>".
function detailsOf(page: PageTree): Map<string, PageTree> {
  return new Map(
    select(page, "div.property-detail__propdetail-row").flatMap((row) => {
      const value = first(row, "span.property-detail__propdetail-value");
      const label = textOf(first(row, "span.property-detail__propdetail-label"));
      return value ? [[label, value] as const] : [];
    }),
  );
}

interface House {
  name: string;
  address: string;
  stops: NonNullable<ReadRoom["stops"]>;
  details: Map<string, PageTree>;
}

function houseOf(page: PageTree): House | null {
  const details = detailsOf(page);
  const name = normalize(textOf(details.get("物件名")));
  const address = textOf(details.get("所在地"));
  if (!name || !WARD_ADDRESS.test(address)) return null;
  const stops = stopsIn(linesOf(details.get("アクセス")).join("\n"));
  return { name, address, stops, details };
}

// "50,000円(退去時償却金:40,000円)" is a deposit, and the part of it that is kept.
function feesOf({ details }: House, common: string, rentYen: number, at: string): Fees {
  const [deposit = "", kept = ""] = textOf(details.get("敷金・保証金")).split("償却金");
  const key = textOf(details.get("礼金")).replace("賃料の", "");
  const renewal = textOf(details.get("再契約事務手数料"));
  // "貸主": the owner lets the room itself, so there is no agent to pay.
  const isDirect = textOf(details.get("取引態様")) === "貸主";
  return {
    ...(common ? { common: feeIn(common, rentYen, at) } : {}),
    ...(deposit ? { deposit: feeIn(deposit, rentYen, at) } : {}),
    ...(kept ? { cleaning: feeIn(kept, rentYen, at) } : {}),
    ...(key ? { key_money: feeIn(key, rentYen, at) } : {}),
    ...(renewal ? { renewal: feeIn(renewal, rentYen, at) } : {}),
    ...(isDirect ? { agency: { state: "zero", from: "listing", at } } : {}),
  } as Fees;
}

// "女性専用エリア: なし" is a house with no floor kept for women.
const isMixed = ({ details }: House): boolean =>
  textOf(details.get("女性専用エリア")).startsWith("なし");

function roomOf(house: House, card: PageTree, now: Date): ReadRoom | null {
  const part = (name: string): string => textOf(first(card, `p.property-detail__room-${name}`));
  const rentYen = yenIn(part("rent"));
  const label = part("number").replace(/号室$/, "");
  if (!rentYen || !label) return null;
  const picture = first(card, "img")?.src;
  return {
    ...noRoom(rentYen),
    status: "open",
    label,
    sizeSqm: sizeOf(part("specs")),
    address: house.address,
    buildingName: house.name,
    stops: house.stops,
    fees: feesOf(house, part("fee").replace("+共益費等", ""), rentYen, now.toISOString()),
    facts: {
      ...(isMixed(house) ? { women_only: false } : {}),
      ...known({ walk_minutes: walkOf(house.stops) }),
    },
    photos: picture ? [{ url: picture, label: "" }] : null,
  };
}

function cardOf(house: House, url: string): HouseCard {
  const [low = "", high = ""] = textOf(house.details.get("賃料")).split("~");
  return {
    name: house.name,
    url,
    rentFromYen: yenIn(low),
    rentToYen: yenIn(high),
    stops: house.stops,
    facts: known({ walk_minutes: walkOf(house.stops) }),
    homeKind: "share_house",
  };
}

function readHouse(page: PageTree, url: string, now: Date): Fixed {
  const house = houseOf(page);
  if (!house) return nothing();
  const found = { ...nothing(), words: new Map() as Words };
  const own = cardOf(house, url);
  found.houses.push(own);
  found.words.set(own, textOf(page));
  const terms = [...house.details.values()].map((value) => textOf(value)).join("\n");
  for (const card of select(page, "a.property-detail__room-card")) {
    const room = roomOf(house, card, now);
    if (!room) {
      found.rejected.push({ why: "a room with no rent", text: textOf(card) });
      continue;
    }
    found.rooms.push({ ...room, url });
    found.words.set(found.rooms.at(-1)!, `${textOf(card)}\n${terms}`);
  }
  const hasList = first(page, "div.property-detail__vacancy") !== undefined;
  if (hasList) found.statedFree = select(page, "a.property-detail__room-card").length;
  return found;
}

function readPage(page: PageTree, _read: ReadResult, url: string, now: Date): Fixed {
  return HOUSE_PATH.test(new URL(url).pathname) ? readHouse(page, url, now) : nothing();
}

export const sharePlace: Site = {
  id: "share-place",
  name: "Share Place",
  hosts: ["rooms.rebita.co.jp"],
  // Its search has no filter that states one of our facts.
  codes: {},
  // Every home is stored, so a search opens nothing.
  addresses: () => [],
  fullList: () => [`${HOST}/property-sitemap.xml`],
  kindOf: (url) => (HOUSE_PATH.test(new URL(url).pathname) ? "share_house" : null),
  fix: readPage,
};
