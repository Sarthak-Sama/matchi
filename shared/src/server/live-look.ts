import type {
  HouseCard,
  LookStop,
  PageTree,
  ReadResult,
  ReadRoom,
  Site,
} from "../contracts/hunt.js";
import type { RoomStatus } from "../contracts/homes.js";
import { read as readPage } from "../homes/reader/index.js";
import { SITES } from "../homes/sites/index.js";
import { pageHead, pageTreeFromHtml } from "./from-html.js";
import { placeHouses } from "./geocode.js";
import { pageKey } from "./home-drafts.js";
import {
  DAY_MS,
  mayLoadPicture,
  openPage,
  type Db,
  type OpenedPage,
  type OpenOptions,
} from "./open-page.js";
import { closeRooms, saveRead, type SaveInput } from "./save-homes.js";
import { tieTwins } from "./tie-twins.js";
import { inTransaction } from "./transaction.js";

type NotOpened = Extract<OpenedPage, { ok: false }>;
type OpenFacts = Extract<OpenedPage, { ok: true }>;

export type ReadPage = (page: PageTree, url: string, site?: Site) => ReadResult;

export interface ReadOptions extends OpenOptions {
  // For stand-ins. The general reader otherwise.
  read?: ReadPage;
}

export interface LookProgress {
  sourceId: string;
  pagesRead: number;
  pagesLeft: number;
  rooms: number;
  free: number;
}

export interface PageSeen {
  url: string;
  // Null when the page was opened earlier in the day, so its rooms are already stored.
  read: ReadResult | null;
  found: number;
}

export interface LookOptions extends ReadOptions {
  onProgress?: (progress: LookProgress) => void;
  // The moment to stop, in epoch milliseconds.
  untilMs?: number;
  // Asked before each page. False ends the look, because nobody waits for it any more.
  keepGoing?: () => Promise<boolean>;
  maxPages?: number;
  // How long a page already read counts as read. A live source's pages always count for a day.
  freshMs?: number;
  page?: SaveInput["page"];
  // The pages to read next, now that this one is known.
  follow?: (seen: PageSeen) => string[];
}

export interface LookResult extends LookProgress {
  houseIds: string[];
  cards: HouseCard[];
  rejected: number;
  // Null when everything asked for was read.
  stopped: LookStop | null;
  // Why the last page that could not be opened was not, though the look went on.
  problem: NotOpened["why"] | null;
  detail: string | null;
}

const MAX_LOOK_PAGES = 90;
const FAILURES_IN_A_ROW = 3;
const ENDS_THE_LOOK = new Set<NotOpened["why"]>(["refused", "paused", "day_limit", "not_allowed"]);
const NOTHING: ReadResult = { rooms: [], houses: [], statedFree: null, rejected: [] };

const siteOf = (sourceId: string): Site | undefined => SITES.find((site) => site.id === sourceId);

async function pagesAlreadyRead(
  db: Db,
  sourceId: string,
  since: Date,
): Promise<Map<string, number>> {
  const { rows } = await db.query(
    `SELECT url, coalesce(rooms_found, 0) AS found FROM public.source_pages
     WHERE source_id = $1 AND read_at > $2 AND ok`,
    [sourceId, since],
  );
  return new Map((rows as { url: string; found: number }[]).map((row) => [row.url, row.found]));
}

async function msUntilTurn(db: Db, sourceId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT greatest(0, extract(epoch FROM next_request_at - now()) * 1000)::float8 AS ms
     FROM public.listing_sources WHERE source_id = $1`,
    [sourceId],
  );
  return (rows[0] as { ms: number } | undefined)?.ms ?? 0;
}

const absolute = (address: string, base: string): string | null =>
  URL.canParse(address, base) ? new URL(address, base).href : null;

// Leaves out pictures the site closes to programs, so they are never read nor shown.
async function withAllowedPictures(
  db: Db,
  sourceId: string,
  opened: OpenFacts,
  read: ReadResult,
  options: OpenOptions,
): Promise<ReadResult> {
  const answers = new Map<string, boolean>();
  const allowed = async (address: string | null): Promise<boolean> => {
    const url = address && absolute(address, opened.url);
    if (!url || opened.noImages) return false;
    if (!answers.has(url)) answers.set(url, await mayLoadPicture(db, sourceId, url, options));
    return answers.get(url)!;
  };
  const rooms: ReadRoom[] = [];
  for (const room of read.rooms) {
    const photos: { url: string; label: string }[] = [];
    for (const photo of room.photos ?? []) if (await allowed(photo.url)) photos.push(photo);
    rooms.push({
      ...room,
      photos,
      planUrl: (await allowed(room.planUrl)) ? room.planUrl : null,
      previewUrl: (await allowed(room.previewUrl)) ? room.previewUrl : null,
    });
  }
  return { ...read, rooms };
}

function readOpened(opened: OpenFacts, sourceId: string, options: ReadOptions): ReadResult {
  const read = options.read ?? readPage;
  return read(pageTreeFromHtml(opened.body), opened.url, siteOf(sourceId));
}

async function closeHome(db: Db, sourceId: string, url: string, now: Date): Promise<void> {
  const { rows } = await db.query(
    `SELECT r.room_id FROM public.rooms r JOIN public.houses h USING (house_id)
     WHERE h.source_id = $1 AND h.source_key = $2`,
    [sourceId, pageKey(url)],
  );
  const ids = (rows as { room_id: string }[]).map((row) => row.room_id);
  await inTransaction(db, (client) => closeRooms(client, ids, now));
}

export async function liveLook(
  db: Db,
  sourceId: string,
  urls: readonly string[],
  options: LookOptions = {},
): Promise<LookResult> {
  const { maxPages = MAX_LOOK_PAGES, untilMs = Infinity, freshMs = DAY_MS } = options;
  const now = options.now ?? (() => new Date());
  const result: LookResult = {
    sourceId,
    pagesRead: 0,
    pagesLeft: 0,
    rooms: 0,
    free: 0,
    houseIds: [],
    cards: [],
    rejected: 0,
    stopped: null,
    problem: null,
    detail: null,
  };
  const already = await pagesAlreadyRead(db, sourceId, new Date(now().getTime() - freshMs));
  const queue = urls.map((url) => new URL(url).href);
  const seen = new Set<string>();
  const stop = (why: LookResult["stopped"], detail: string | null = null) => {
    result.stopped = why;
    result.detail = detail;
  };
  const follow = (page: PageSeen) => {
    queue.unshift(...(options.follow?.(page) ?? []).map((url) => new URL(url).href));
  };

  let failures = 0;
  while (queue.length > 0) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    const found = already.get(url);
    if (found !== undefined) {
      follow({ url, read: null, found });
      continue;
    }
    if (result.pagesRead >= maxPages) stop("page_limit");
    else if (now().getTime() + (await msUntilTurn(db, sourceId)) >= untilMs) stop("time");
    else if (options.keepGoing && !(await options.keepGoing())) stop("not_wanted");
    if (result.stopped) {
      queue.unshift(url);
      break;
    }
    const opened = await openPage(db, sourceId, url, options);
    if (!opened.ok) {
      result.problem = opened.why;
      if (opened.why === "failed") failures++;
      if (opened.why === "gone") await closeHome(db, sourceId, url, now());
      if (ENDS_THE_LOOK.has(opened.why) || failures >= FAILURES_IN_A_ROW) {
        stop(opened.why, opened.detail);
        queue.unshift(url);
        break;
      }
      continue;
    }
    failures = 0;
    // A home's address that now leads to another page says nothing about that home.
    const isElsewhere = options.page === "home" && pageKey(opened.url) !== pageKey(url);
    const read = isElsewhere ? NOTHING : readOpened(opened, sourceId, options);
    const pictured = await withAllowedPictures(db, sourceId, opened, read, options);
    const saved = await saveRead(db, {
      sourceId,
      url: opened.url,
      read: pictured,
      now: opened.at,
      page: options.page,
    });
    await placeHouses(db, saved.houseIds);
    await tieTwins(db, saved.houseIds);
    result.pagesRead++;
    result.rooms += saved.roomIds.length;
    result.free += saved.free;
    result.houseIds.push(...saved.houseIds);
    for (const card of read.houses) {
      result.cards.push({ ...card, url: absolute(card.url, opened.url) ?? card.url });
    }
    result.rejected += read.rejected.length;
    follow({ url, read, found: read.rooms.length + read.houses.length });
    result.pagesLeft = queue.filter((next) => !seen.has(next) && !already.has(next)).length;
    options.onProgress?.(result);
  }
  result.pagesLeft = queue.filter((next) => !already.has(next)).length;
  return result;
}

interface StoredHome {
  room_id: string;
  room_key: string;
  status: RoomStatus;
  size_sqm: number | null;
  rent_yen: number | null;
  floor: number | null;
  room_type: string;
  preview_url: string | null;
  checked_at: Date | null;
  check_result: "open" | "closed" | "failed" | null;
  house_id: string;
  house_key: string;
  house_url: string;
  source_id: string;
  check_max_age_minutes: number;
  // When someone last said it was gone or priced otherwise.
  doubted_at: Date | null;
}

async function storedHome(db: Db, roomId: string): Promise<StoredHome> {
  const { rows } = await db.query(
    `SELECT r.room_id, r.source_key AS room_key, r.status, r.size_sqm, r.rent_yen, r.floor,
       r.room_type, r.preview_url, r.checked_at, r.check_result, h.house_id,
       h.source_key AS house_key, h.url AS house_url, h.source_id, s.check_max_age_minutes,
       (SELECT max(c.at) FROM public.availability_checks c
        WHERE c.room_id = r.room_id AND c.method = 'member' AND c.result <> 'open') AS doubted_at
     FROM public.rooms r JOIN public.houses h USING (house_id)
     JOIN public.listing_sources s USING (source_id) WHERE r.room_id = $1`,
    [roomId],
  );
  const home = rows[0] as StoredHome | undefined;
  if (!home) throw new Error(`Unknown room ${roomId}`);
  return home;
}

const hasOwnPage = (home: StoredHome): boolean => home.room_key.startsWith("/");
const ownPage = (home: StoredHome): string =>
  hasOwnPage(home) ? new URL(home.room_key, home.house_url).href : home.house_url;

// More than this is another room, not a new price.
const MOST_RENT_CHANGE = 0.3;

// Which of the page's rooms is the stored one. Null when that is not certain: a wrong match would
// save another room's price.
function findOnPage(home: StoredHome, url: string, read: ReadResult): ReadRoom | null {
  const linked = read.rooms.filter((room) => {
    const address = room.url && absolute(room.url, url);
    return address && pageKey(address) === pageKey(ownPage(home));
  });
  if (linked.length === 1) return linked[0]!;
  const unlinked = read.rooms.filter(
    (room) => !room.url || pageKey(new URL(room.url, url).href) === pageKey(url),
  );
  const matches = (linked.length > 0 ? linked : unlinked).filter(
    (room) =>
      (home.rent_yen === null ||
        Math.abs(room.rentYen - home.rent_yen) <= MOST_RENT_CHANGE * home.rent_yen) &&
      (home.size_sqm === null ||
        room.sizeSqm === null ||
        Math.abs(room.sizeSqm - home.size_sqm) < 0.1) &&
      (home.floor === null || (room.floor ?? null) === null || room.floor === home.floor),
  );
  return matches.length === 1 ? matches[0]! : null;
}

export interface CloserLook {
  roomId: string;
  // Null when its own page was read and saved.
  problem: NotOpened["why"] | "not_found_on_page" | null;
  status: RoomStatus;
  at: Date | null;
  photos: { photoId: string; url: string }[];
  planUrl: string | null;
  previewUrl: string | null;
}

async function seenSoFar(
  db: Db,
  home: StoredHome,
): Promise<Pick<CloserLook, "photos" | "planUrl" | "previewUrl" | "status">> {
  const { rows } = await db.query(
    `SELECT photo_id AS "photoId", url, room_type FROM public.house_photos
     WHERE house_id = $1 AND (room_id IS NULL OR room_id = $2) ORDER BY photo_id`,
    [home.house_id, home.room_id],
  );
  const all = rows as { photoId: string; url: string; room_type: string | null }[];
  const latest = await storedHome(db, home.room_id);
  return {
    photos: all
      .filter((photo) => photo.room_type !== "floor_plan")
      .map(({ photoId, url }) => ({ photoId, url })),
    planUrl: all.find((photo) => photo.room_type === "floor_plan")?.url ?? null,
    previewUrl: latest.preview_url,
    status: latest.status,
  };
}

async function saveOwnPage(
  db: Db,
  home: StoredHome,
  opened: OpenFacts,
  options: ReadOptions,
): Promise<CloserLook["problem"]> {
  if (pageKey(opened.url) !== pageKey(ownPage(home))) return "not_found_on_page";
  const read = readOpened(opened, home.source_id, options);
  // A flat's advert, or a room with a page of its own, is one room. A house page shows them all.
  const isOneRoom = hasOwnPage(home) || home.room_key === "1";
  // The home's own page says it is taken.
  if (isOneRoom && read.rooms.length === 0 && read.statedFree === 0) return "gone";
  const room = isOneRoom ? findOnPage(home, opened.url, read) : null;
  if (isOneRoom ? !room : read.rooms.length === 0 && read.statedFree !== 0) {
    return "not_found_on_page";
  }
  const rooms = room ? [room] : read.rooms;
  const only = rooms.length === 1 ? rooms[0]! : null;
  if (only) {
    rooms[0] = { ...only, previewUrl: only.previewUrl ?? pageHead(opened.body).previewUrl };
  }
  const chosen = { ...read, rooms };
  const saved = await saveRead(db, {
    sourceId: home.source_id,
    url: opened.url,
    read: await withAllowedPictures(db, home.source_id, opened, chosen, options),
    now: opened.at,
    home: {
      houseKey: home.house_key,
      houseUrl: home.house_url,
      ...(room ? { roomKey: home.room_key } : {}),
    },
  });
  await placeHouses(db, saved.houseIds);
  await tieTwins(db, saved.houseIds);
  return room || saved.roomIds.includes(home.room_id) ? null : "not_found_on_page";
}

// Opens a home's own page for what its list left out: fees, facts, pictures, the plan.
export async function lookCloser(
  db: Db,
  roomId: string,
  options: ReadOptions = {},
): Promise<CloserLook> {
  const home = await storedHome(db, roomId);
  const opened = await openPage(db, home.source_id, ownPage(home), options);
  const at = opened.ok ? opened.at : null;
  let problem: CloserLook["problem"];
  if (opened.ok) problem = await saveOwnPage(db, home, opened, options);
  else problem = opened.why;
  if (problem === "gone") {
    const now = (options.now ?? (() => new Date()))();
    await inTransaction(db, (client) => closeRooms(client, [roomId], now));
  }
  return { roomId, problem, at, ...(await seenSoFar(db, home)) };
}

export interface RoomCheck {
  roomId: string;
  result: "open" | "closed" | "failed";
  at: Date;
  // False when an earlier answer was still fresh, or the page may not be opened again today.
  opened: boolean;
}

const NOT_LOOKED = new Set<NonNullable<CloserLook["problem"]>>([
  "not_allowed",
  "robots",
  "paused",
  "day_limit",
  "already_opened",
  "refused",
]);

export async function checkRoom(
  db: Db,
  roomId: string,
  options: ReadOptions = {},
): Promise<RoomCheck> {
  const home = await storedHome(db, roomId);
  const now = (options.now ?? (() => new Date()))();
  const checkedAt = home.checked_at;
  const maxAgeMs = home.check_max_age_minutes * 60_000;
  const isDoubted = home.doubted_at !== null && (!checkedAt || home.doubted_at > checkedAt);
  if (checkedAt && home.check_result && home.check_result !== "failed" && !isDoubted) {
    if (now.getTime() - checkedAt.getTime() < maxAgeMs) {
      return { roomId, result: home.check_result, at: checkedAt, opened: false };
    }
  }
  const look = await lookCloser(db, roomId, options);
  if (look.problem === "already_opened" && checkedAt && home.check_result) {
    return { roomId, result: home.check_result, at: checkedAt, opened: false };
  }
  const result = checkResult(look);
  // Not being allowed to look says nothing about the room, so the last answer stands.
  if (look.problem !== null && NOT_LOOKED.has(look.problem)) {
    return { roomId, result: "failed", at: now, opened: false };
  }
  if (result === "failed") {
    await db.query(
      `UPDATE public.rooms SET checked_at = $2, check_result = 'failed', updated_at = now()
       WHERE room_id = $1`,
      [roomId, now],
    );
  }
  await db.query(
    `INSERT INTO public.availability_checks (room_id, method, result, at)
     VALUES ($1, 'page', $2, $3)`,
    [roomId, result, now],
  );
  return { roomId, result, at: now, opened: look.at !== null };
}

function checkResult({ problem, status }: CloserLook): RoomCheck["result"] {
  if (problem === "gone" || (problem === "not_found_on_page" && status === "closed")) {
    return "closed";
  }
  return problem === null && status !== "unknown" ? status : "failed";
}
