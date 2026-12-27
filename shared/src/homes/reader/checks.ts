import type { HouseCard, ReadResult, ReadRoom } from "../../contracts/hunt.js";
import { figuresIn, normalize, plain } from "./fields.js";
import type { Block, Doc } from "./tree.js";

const RENT_YEN = { min: 10_000, max: 3_000_000 };
const ROOM_SQM = { min: 3.5, max: 400 };
const SHARE_ROOM_SQM = { min: 3.5, max: 35 };
const MAX_FEE_SHARE = 0.6;
const MAX_ONCE_RENTS = 12;
const MAX_FAILED_SHARE = 0.1;
const SHARE_HOUSE = /シェアハウス|シェア住居|share\s?-?house/iu;

const knownYen = (
  room: ReadRoom,
  key: "common" | "utilities" | "deposit" | "key_money",
): number => {
  const fee = room.fees?.[key];
  return fee?.state === "known" ? fee.yen : 0;
};

function figuresOf(row: ReadRoom | HouseCard): number[] {
  if (!("rentYen" in row))
    return [row.rentFromYen, row.rentToYen].filter((yen): yen is number => yen !== null);
  const fees = Object.values(row.fees ?? {}).flatMap((fee) =>
    fee.state === "known" ? [fee.yen] : [],
  );
  return [row.rentYen, ...fees, ...(row.statedTotalYen === null ? [] : [row.statedTotalYen])];
}

// Each figure is written in the row's own words, or is the rent times a number of months that is.
// What is paid once may instead be written in the page's terms for every room.
function allWritten(row: ReadRoom | HouseCard, text: string): boolean {
  const { yen, months } = figuresIn(text);
  const terms = figuresIn(("rentYen" in row && row.pageTerms) || "");
  const inMonths = new Set<number>();
  if ("rentYen" in row && yen.has(row.rentYen)) {
    for (const count of [...months, ...terms.months]) inMonths.add(Math.round(count * row.rentYen));
    // Only what is paid once may be stated in months of rent.
    for (const figure of [
      row.rentYen,
      row.statedTotalYen,
      knownYen(row, "common"),
      knownYen(row, "utilities"),
    ])
      if (figure && !yen.has(figure)) return false;
  }
  return figuresOf(row).every(
    (figure) => yen.has(figure) || inMonths.has(figure) || terms.yen.has(figure),
  );
}

const tight = (text: string): string => normalize(plain(text)).replace(/\s/g, "");

// Terms that are not on the page vouch for nothing.
function onPage(doc: Doc, read: ReadResult): ReadResult {
  const words = tight(doc.text);
  const rooms = read.rooms.map((room) =>
    room.pageTerms && !words.includes(tight(room.pageTerms))
      ? { ...room, pageTerms: undefined }
      : room,
  );
  return { ...read, rooms };
}

const within = (value: number, { min, max }: { min: number; max: number }): boolean =>
  value >= min && value <= max;

function whyBadRoom(room: ReadRoom, isShareHouse: boolean): string | null {
  const { rentYen, sizeSqm, statedTotalYen } = room;
  if (!Number.isInteger(rentYen) || !within(rentYen, RENT_YEN))
    return "the rent is not a likely rent";
  const common = knownYen(room, "common");
  const utilities = knownYen(room, "utilities");
  if (statedTotalYen !== null) {
    const sums = [rentYen + common, rentYen + common + utilities];
    if (!sums.includes(statedTotalYen)) return "rent and fee don't add up to the stated total";
  } else if (common + utilities >= rentYen * MAX_FEE_SHARE) {
    // A share house's fee can hold the bills too, so a total that adds up is proof enough.
    return "the monthly fee is too large for the rent";
  }
  const once = Math.max(knownYen(room, "deposit"), knownYen(room, "key_money"));
  if (once > rentYen * MAX_ONCE_RENTS) return "a deposit too large for the rent";
  if (sizeSqm !== null && !within(sizeSqm, isShareHouse ? SHARE_ROOM_SQM : ROOM_SQM))
    return "the size is not a likely room size";
  return null;
}

function whyBadHouse({ rentFromYen, rentToYen }: HouseCard): string | null {
  const likely = [rentFromYen, rentToYen].every((yen) => yen === null || within(yen, RENT_YEN));
  if (!likely) return "the rent is not a likely rent";
  return rentFromYen !== null && rentToYen !== null && rentFromYen > rentToYen
    ? "the rent range runs backwards"
    : null;
}

// The checks that need no page, for rows that come from somewhere else, such as a browser.
export function checkRooms(rooms: readonly ReadRoom[]): Pick<ReadResult, "rooms" | "rejected"> {
  const rejected: ReadResult["rejected"] = [];
  const passed = rooms.filter((room) => {
    const why = whyBadRoom(room, SHARE_HOUSE.test(room.buildingName ?? ""));
    if (why) rejected.push({ why, text: nameOf(room) });
    return why === null;
  });
  return { rooms: passed, rejected };
}

const nameOf = (room: ReadRoom): string =>
  plain(`${room.buildingName ?? ""} ${room.label ?? ""} ¥${room.rentYen}`).slice(0, 200);

type Row = ReadRoom | HouseCard;
const isRoom = (row: Row): row is ReadRoom => "rentYen" in row;

// Where a site's own fix made or changed a row, its words are the smallest element that holds its
// figures and its label.
function placeOf(doc: Doc, row: Row): Block | null {
  const label = isRoom(row) ? row.label : row.name;
  let found: Block | null = null;
  const holds = (block: Block): boolean => {
    const text = doc.text.slice(block.start, block.end);
    return allWritten(row, text) && (!label || tight(text).includes(tight(label)));
  };
  const waiting = holds(doc.root) ? [doc.root] : [];
  while (waiting.length) {
    found = waiting.pop()!;
    const inner = found.kids.find((kid) => !kid.left && holds(kid));
    if (inner) waiting.push(inner);
  }
  return found;
}

function wordsFor(
  doc: Doc,
  rows: readonly Row[],
  sources: ReadonlyMap<Row, string>,
): Map<Row, string | null> {
  const places = new Map<Row, Block | null>();
  for (const row of rows) if (!sources.has(row)) places.set(row, placeOf(doc, row));
  const words = new Map<Row, string | null>();
  for (const row of rows) {
    const known = sources.get(row);
    const place = places.get(row);
    // A place that also holds a different row's place mixes two rooms.
    const mixes =
      place &&
      [...places].some(
        ([other, at]) =>
          at !== null &&
          figuresOf(other).join() !== figuresOf(row).join() &&
          at.start >= place.start &&
          at.end <= place.end,
      );
    words.set(row, known ?? (place && !mixes ? doc.text.slice(place.start, place.end) : null));
  }
  return words;
}

export function checked(
  found: ReadResult,
  doc: Doc,
  sources: ReadonlyMap<Row, string>,
): ReadResult {
  const read = onPage(doc, found);
  const rejected = [...read.rejected];
  const rows: Row[] = [...read.rooms, ...read.houses];
  const words = wordsFor(doc, rows, sources);
  const sharePage = doc.blocks.some(
    (b) => b.tag === "h1" && SHARE_HOUSE.test(doc.text.slice(b.start, b.end)),
  );
  const describe = (row: Row): string => {
    const name = isRoom(row) ? nameOf(row) : row.name;
    return plain(words.get(row) ?? name).slice(0, 200);
  };
  const why = (row: Row): string | null => {
    const text = words.get(row);
    if (!text || !allWritten(row, text)) return "a figure that is not in the row's own words";
    if (!isRoom(row)) return whyBadHouse(row);
    const named = `${text} ${row.buildingName ?? ""}`;
    return whyBadRoom(row, sharePage || SHARE_HOUSE.test(named));
  };
  const passes = (row: Row): boolean => {
    const reason = why(row);
    if (reason) rejected.push({ why: reason, text: describe(row) });
    return reason === null;
  };
  const rooms = read.rooms.filter(passes);
  const houses = read.houses.filter(passes);
  const { statedFree } = read;

  const nothing = (reason: string): ReadResult => ({
    rooms: [],
    houses: [],
    statedFree,
    rejected: [
      ...rejected,
      ...[...rooms, ...houses].map((row) => ({ why: reason, text: describe(row) })),
    ],
  });
  const total = rooms.length + houses.length + rejected.length;
  if (rejected.length > total * MAX_FAILED_SHARE)
    return nothing("too many rows on this page failed");
  // Fewer rooms than stated is a longer list; more means some of them are not rooms of this page.
  const free = read.rooms.filter((room) => room.status === "open" || room.status === null).length;
  if (statedFree !== null && free > statedFree)
    return nothing("more rooms than the page says are free");
  return { rooms, houses, statedFree, rejected };
}
