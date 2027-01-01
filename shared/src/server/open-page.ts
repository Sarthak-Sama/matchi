// The only code that opens someone else's site.
import { SITES } from "../homes/sites/index.js";
import { forbidsImages, pageHead, pageTreeFromHtml } from "./from-html.js";
import { AGENT, AGENT_VERSION, identityHeaders } from "./identity.js";
import { parseRobots, robotsAllow, type RobotsRules } from "./robots.js";
import type { PageTree } from "../contracts/hunt.js";

export interface Db {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

export type OpenedPage =
  | {
      ok: true;
      url: string;
      body: string;
      at: Date;
      // The page or its headers ask that its pictures are not shown.
      noImages?: boolean;
    }
  | {
      ok: false;
      why:
        | "not_allowed"
        | "robots"
        | "paused"
        | "day_limit"
        | "already_opened"
        | "refused"
        | "gone"
        | "failed";
      detail: string;
    };
type NotOpened = Extract<OpenedPage, { ok: false }>;

type RobotsState = { ok: true; rules: RobotsRules } | NotOpened;
export type RobotsCache = Map<string, { until: number; state: Promise<RobotsState> }>;

export interface OpenOptions {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  robots?: RobotsCache;
}

interface SourceRow {
  source_id: string;
  url: string;
  door: "stored" | "live" | "never";
  permission: string;
  enabled: boolean;
  paused_until: Date | string | null;
  min_gap_ms: number;
  max_pages_a_day: number;
}

const USER_AGENT = `${AGENT}/${AGENT_VERSION} (+personal testing; no contact address configured)`;
export const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_GAP_MS = 3000;
const PHOTO_GAP_MS = 1000;
const TIMEOUT_MS = 20_000;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const ROBOTS_RETRY_MS = 10 * 60 * 1000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOGIN_PATH = /\/(?:log-?in|sign-?in|sso)(?:[/.]|$)/i;

const sharedRobots: RobotsCache = new Map();

const no = (why: NotOpened["why"], detail: string): NotOpened => ({ ok: false, why, detail });

// One visit: the source as it is now, and the outside world as the caller wants it.
interface Visit {
  db: Db;
  sourceId: string;
  fetch: typeof fetch;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  robots: RobotsCache;
  // Hosts the source's own pages load pictures from.
  imageHost: string | null;
}

function startVisit(db: Db, sourceId: string, options: OpenOptions): Visit {
  return {
    db,
    sourceId,
    fetch: options.fetch ?? fetch,
    now: options.now ?? (() => new Date()),
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    robots: options.robots ?? sharedRobots,
    imageHost: null,
  };
}

async function readSource({ db, sourceId }: Visit): Promise<SourceRow | null> {
  const { rows } = await db.query(
    `SELECT source_id, url, door, permission, enabled, paused_until, min_gap_ms, max_pages_a_day
     FROM public.listing_sources WHERE source_id = $1`,
    [sourceId],
  );
  return (rows[0] as SourceRow | undefined) ?? null;
}

function whyClosed(source: SourceRow | null, now: Date): NotOpened | null {
  if (!source) return no("not_allowed", "Unknown source");
  if (!source.enabled || source.door === "never" || source.permission === "none") {
    return no("not_allowed", "This source is switched off");
  }
  if (source.paused_until && new Date(source.paused_until) > now) {
    return no("paused", `Paused until ${new Date(source.paused_until).toISOString()}`);
  }
  return null;
}

const withoutWww = (host: string): string => host.replace(/^www\./, "");
const isAddressLiteral = (host: string): boolean =>
  host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".");

function belongs(source: SourceRow, url: URL): boolean {
  const own = withoutWww(new URL(source.url).hostname);
  if (withoutWww(url.hostname) === own) return true;
  const hosts = SITES.find((site) => site.id === source.source_id)?.hosts ?? [];
  return hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

function addressProblem(source: SourceRow, url: URL, imageHost: string | null): string | null {
  if (url.username || url.password) return "The address holds a login";
  if (source.permission === "sample") {
    const isStandIn = LOCAL_HOSTS.has(url.hostname) && url.host === new URL(source.url).host;
    return isStandIn && /^https?:$/.test(url.protocol) ? null : "A sample must be on this computer";
  }
  if (url.protocol !== "https:" || url.port) return "Only plain https addresses are opened";
  if (isAddressLiteral(url.hostname)) return "Not a public site";
  if (url.hostname === imageHost || belongs(source, url)) return null;
  return `${url.hostname} does not belong to this source`;
}

// A source's own gap is about pages. Photos keep to it only when it is slower than usual.
function gapFor(source: SourceRow, atLeastMs: number): number {
  const isUsual = source.min_gap_ms === PAGE_GAP_MS && atLeastMs < PAGE_GAP_MS;
  if (isUsual) return atLeastMs;
  return source.permission === "sample"
    ? source.min_gap_ms
    : Math.max(source.min_gap_ms, atLeastMs);
}

// Holds across processes, because the next free moment lives in the database.
async function waitForTurn(visit: Visit, gapMs: number): Promise<NotOpened | null> {
  const { rows } = await visit.db.query(
    `UPDATE public.listing_sources
     SET next_request_at = greatest(now(), next_request_at) + $2 * interval '1 millisecond'
     WHERE source_id = $1 AND enabled AND door <> 'never'
     RETURNING (extract(epoch FROM next_request_at - now()) * 1000 - $2)::float8 AS wait_ms`,
    [visit.sourceId, gapMs],
  );
  const turn = rows[0] as { wait_ms: number } | undefined;
  if (!turn) return no("not_allowed", "This source is switched off");
  if (turn.wait_ms > 0) await visit.sleep(Math.ceil(turn.wait_ms));
  // It may have been switched off, or have refused someone else, while this one waited.
  return whyClosed(await readSource(visit), visit.now());
}

async function pause(visit: Visit, detail: string, retryAfter: string | null): Promise<NotOpened> {
  const asked = Number(retryAfter) * 1000 || 0;
  const forMs = Math.min(Math.max(DAY_MS, asked), 30 * DAY_MS);
  const until = new Date(visit.now().getTime() + forMs);
  await visit.db.query(
    `UPDATE public.listing_sources
     SET paused_until = greatest(coalesce(paused_until, $2::timestamptz), $2::timestamptz)
     WHERE source_id = $1`,
    [visit.sourceId, until],
  );
  console.warn(`${visit.sourceId} paused until ${until.toISOString()}: ${detail}`);
  return no("refused", detail);
}

interface Got {
  status: number;
  headers: Headers;
  bytes: Uint8Array | null;
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    // Leaving the loop closes the connection.
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function get(visit: Visit, url: URL, accept: string, maxBytes: number): Promise<Got | null> {
  // Outside the try: a key that is set and cannot be used must be heard of.
  const identity = await identityHeaders(url, visit.now());
  try {
    const response = await visit.fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "user-agent": USER_AGENT,
        accept,
        "accept-language": "ja,en;q=0.5",
        ...identity,
      },
    });
    const { status, headers } = response;
    if (status >= 300 && status < 400) {
      await response.body?.cancel();
      return { status, headers, bytes: null };
    }
    return { status, headers, bytes: await readCapped(response, maxBytes) };
  } catch {
    return null;
  }
}

const isRedirect = ({ status, headers }: Got): boolean =>
  [301, 302, 303, 307, 308].includes(status) && headers.has("location");

function nextAddress(got: Got, from: URL): URL | null {
  const location = got.headers.get("location");
  return location && URL.canParse(location, from.href) ? new URL(location, from) : null;
}

function charsetOf(headers: Headers, bytes: Uint8Array): string {
  const stated = /charset\s*=\s*["']?([\w-]+)/i;
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  return (
    stated.exec(headers.get("content-type") ?? "")?.[1] ??
    (bytes[0] === 0xef && bytes[1] === 0xbb ? "utf-8" : undefined) ??
    stated.exec(start)?.[1] ??
    /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(start)?.[1] ??
    "utf-8"
  );
}

function decode(headers: Headers, bytes: Uint8Array): string {
  try {
    return new TextDecoder(charsetOf(headers, bytes)).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

const SHORT_PAGE_CHARS = 1500;
const ALMOST_EMPTY_CHARS = 200;

// A contact form loads an invisible captcha through a script and a hidden field. A page that asks
// for one shows it, or shows next to nothing.
const shownIn = (html: string): string =>
  html.replace(
    /<(script|style|noscript)\b[\s\S]*?<\/\1>|<input[^>]+type\s*=\s*["']?hidden[^>]*>/gi,
    "",
  );

// A short page that asks for a password is a login page, unless it shows prices all the same: some
// sites carry a login box for members on every page.
function hasPassword(tree: PageTree, html: string): boolean {
  if (!/<input[^>]+type\s*=\s*["']?password/i.test(html)) return false;
  const text = textOf(tree);
  return text.length < SHORT_PAGE_CHARS && !/[¥￥]\s*\d|\d\s*円/.test(text);
}

function textOf(tree: PageTree): string {
  const parts: string[] = [];
  const visit = (node: PageTree): void => {
    for (const item of node.items) {
      if (typeof item === "string") parts.push(item);
      else visit(item);
    }
  };
  visit(tree);
  return parts.join(" ");
}

// Ordinary pages carry a captcha on their inquiry form, so the word alone counts only on a short page.
export function humanCheck(headers: Headers, html: string): string | null {
  if (headers.get("cf-mitigated") === "challenge") return "Human check";
  if (/_cf_chl_opt|cf-challenge|cf_chl_/i.test(html)) return "Human check";
  if (!/captcha|just a moment|access denied|attention required|password|ロボット/i.test(html)) {
    return null;
  }
  const { title } = pageHead(html);
  if (/just a moment|attention required/i.test(title)) return "Human check";
  if (/access denied/i.test(title)) return "Access denied";
  const tree = pageTreeFromHtml(html);
  if (hasPassword(tree, html)) return "Login page";
  const { length } = textOf(tree);
  if (length >= SHORT_PAGE_CHARS) return null;
  const words = length < ALMOST_EMPTY_CHARS ? html : shownIn(html);
  if (/captcha|ロボットではありません/i.test(words)) return "Human check";
  return /access denied/i.test(textOf(tree)) ? "Access denied" : null;
}

const REFUSALS = new Set([401, 403, 407, 429]);

function refusalIn(got: Got, body: string): string | null {
  if (REFUSALS.has(got.status)) return `The site answered ${got.status}`;
  const found = humanCheck(got.headers, body);
  if (!found) return null;
  // Enough to tell a real check from an odd page of the site's own, without keeping the page.
  const { length } = textOf(pageTreeFromHtml(body));
  return `${found} ("${pageHead(body).title.slice(0, 80)}", ${length} characters of text)`;
}

async function fetchRobots(visit: Visit, source: SourceRow, origin: string): Promise<RobotsState> {
  let url = new URL("/robots.txt", origin);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = addressProblem(source, url, visit.imageHost);
    if (problem) return no("robots", `robots.txt leads elsewhere: ${problem}`);
    const closed = await waitForTurn(visit, gapFor(source, PAGE_GAP_MS));
    if (closed) return closed;
    const got = await get(visit, url, "text/plain", MAX_PAGE_BYTES);
    if (!got) return no("failed", "robots.txt could not be reached");
    if (isRedirect(got)) {
      const next = nextAddress(got, url);
      if (!next) return no("robots", "robots.txt leads nowhere");
      url = next;
      continue;
    }
    const body = got.bytes ? decode(got.headers, got.bytes) : "";
    // A picture store answers 403 for a file it does not have, which RFC 9309 reads as no rules. The
    // owner agreed to that on Dec 27, 2026. A picture that is itself refused still ends the matter.
    const isStore = url.hostname === visit.imageHost && !belongs(source, url);
    if (isStore && got.status === 403 && humanCheck(got.headers, body) !== "Human check") {
      return { ok: true, rules: parseRobots("", AGENT) };
    }
    const refusal = refusalIn(got, body);
    if (refusal && url.hostname === visit.imageHost && got.status !== 429) {
      return no("robots", `The picture host's robots.txt: ${refusal}`);
    }
    if (refusal) return pause(visit, `robots.txt: ${refusal}`, got.headers.get("retry-after"));
    if (got.status === 404 || got.status === 410)
      return { ok: true, rules: parseRobots("", AGENT) };
    if (got.status !== 200 || !got.bytes) return no("robots", `robots.txt answered ${got.status}`);
    return { ok: true, rules: parseRobots(body, AGENT) };
  }
  return no("robots", "robots.txt redirects too often");
}

async function robotsFor(visit: Visit, source: SourceRow, origin: string): Promise<RobotsState> {
  const now = visit.now().getTime();
  const key = `${source.source_id} ${origin}`;
  const kept = visit.robots.get(key);
  if (kept && kept.until > now) return kept.state;
  const state = fetchRobots(visit, source, origin);
  const entry = { until: now + DAY_MS, state };
  visit.robots.set(key, entry);
  try {
    const result = await state;
    if (!result.ok) {
      if (result.why === "robots") entry.until = now + ROBOTS_RETRY_MS;
      else visit.robots.delete(key);
      return result;
    }
    await visit.db.query(
      "UPDATE public.listing_sources SET robots_checked_at = $2 WHERE source_id = $1",
      [source.source_id, visit.now()],
    );
    return result;
  } catch (error) {
    visit.robots.delete(key);
    throw error;
  }
}

interface Admitted {
  ok: true;
  source: SourceRow;
  gapMs: number;
}

async function admit(visit: Visit, url: URL, gapMs: number): Promise<Admitted | NotOpened> {
  const source = await readSource(visit);
  const now = visit.now();
  if (!source) return no("not_allowed", "Unknown source");
  const closed = whyClosed(source, now);
  if (closed?.why === "not_allowed") return closed;
  const problem = addressProblem(source, url, visit.imageHost);
  if (problem) return no("not_allowed", problem);
  if (closed) return closed;
  const robots = await robotsFor(visit, source, url.origin);
  if (!robots.ok) return robots;
  if (!robotsAllow(robots.rules, url.href)) {
    return no("robots", `robots.txt closes ${url.pathname}`);
  }
  return { ok: true, source, gapMs: Math.max(gapFor(source, gapMs), robots.rules.crawlDelayMs) };
}

async function pageLimits(visit: Visit, source: SourceRow, url: string): Promise<NotOpened | null> {
  const { rows } = await visit.db.query(
    `SELECT count(*)::int AS pages, coalesce(bool_or(url = $2), false) AS opened
     FROM public.source_pages WHERE source_id = $1 AND read_at > $3`,
    [visit.sourceId, url, new Date(visit.now().getTime() - DAY_MS)],
  );
  const today = rows[0] as { pages: number; opened: boolean };
  if (today.pages >= source.max_pages_a_day) {
    return no("day_limit", `${source.max_pages_a_day} pages were opened in the last day`);
  }
  if (source.door === "live" && today.opened) {
    return no("already_opened", "Opened in the last 24 hours");
  }
  return null;
}

// Written before the request, so two processes can never both open the last page of the day.
async function notePage(visit: Visit, source: SourceRow, url: string): Promise<NotOpened | null> {
  const now = visit.now();
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const noted = await visit.db.query(
    `INSERT INTO public.source_pages (source_id, url, read_at, ok) VALUES ($1, $2, $3, false)
     ON CONFLICT (source_id, url) DO UPDATE
       SET read_at = excluded.read_at, ok = false, rooms_found = NULL, rooms_free = NULL
       WHERE $5 OR public.source_pages.read_at <= $4
     RETURNING url`,
    [visit.sourceId, url, now, dayAgo, source.door !== "live"],
  );
  if (noted.rows.length === 0) return no("already_opened", "Opened in the last 24 hours");
  const { rows } = await visit.db.query(
    `SELECT count(*)::int AS pages FROM public.source_pages
     WHERE source_id = $1 AND read_at > $2`,
    [visit.sourceId, dayAgo],
  );
  if ((rows[0] as { pages: number }).pages <= source.max_pages_a_day) return null;
  await visit.db.query("DELETE FROM public.source_pages WHERE source_id = $1 AND url = $2", [
    visit.sourceId,
    url,
  ]);
  return no("day_limit", `${source.max_pages_a_day} pages were opened in the last day`);
}

const PAGE_TYPES = /^(?:text\/|application\/(?:xhtml\+xml|xml|json)|$)/i;

async function openedPage(visit: Visit, url: URL, got: Got): Promise<OpenedPage> {
  const body = got.bytes ? decode(got.headers, got.bytes) : "";
  const refusal = refusalIn(got, body);
  if (refusal) return pause(visit, refusal, got.headers.get("retry-after"));
  if (got.status === 404 || got.status === 410) {
    return no("gone", `The site answered ${got.status}`);
  }
  if (got.status !== 200) return no("failed", `The site answered ${got.status}`);
  if (!got.bytes) return no("failed", "The page is larger than 8 MB");
  if (!PAGE_TYPES.test(got.headers.get("content-type") ?? "")) {
    return no("failed", "Not a web page");
  }
  await visit.db.query(
    "UPDATE public.source_pages SET ok = true WHERE source_id = $1 AND url = $2",
    [visit.sourceId, url.href],
  );
  const noImages = forbidsImages(got.headers.get("x-robots-tag") ?? "") || pageHead(body).noImages;
  return { ok: true, url: url.href, body, at: visit.now(), noImages };
}

function parseAddress(value: string): URL | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  url.hash = "";
  return url;
}

export async function openPage(
  db: Db,
  sourceId: string,
  address: string,
  options: OpenOptions = {},
): Promise<OpenedPage> {
  const visit = startVisit(db, sourceId, options);
  let url = parseAddress(address);
  if (!url) return no("not_allowed", "Not a web address");
  const seen = new Set<string>();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (seen.has(url.href)) return no("failed", "The page redirects to itself");
    seen.add(url.href);
    const admitted = await admit(visit, url, PAGE_GAP_MS);
    if (!admitted.ok) return admitted;
    const { source, gapMs } = admitted;
    const stopped =
      (await pageLimits(visit, source, url.href)) ??
      (await waitForTurn(visit, gapMs)) ??
      (await notePage(visit, source, url.href));
    if (stopped) return stopped;
    const got = await get(visit, url, "text/html,application/xhtml+xml", MAX_PAGE_BYTES);
    if (!got) return no("failed", "No answer in 20 seconds");
    if (!isRedirect(got)) return openedPage(visit, url, got);
    const next = nextAddress(got, url);
    if (!next) return no("failed", "The page redirects nowhere");
    if (LOGIN_PATH.test(next.pathname)) return pause(visit, "Login page", null);
    next.hash = "";
    url = next;
  }
  return no("failed", "The page redirects too often");
}

async function isPictureHost(visit: Visit, url: URL): Promise<boolean> {
  const { rows } = await visit.db.query(
    `SELECT 1 FROM public.houses h
     WHERE h.source_id = $1 AND (
       EXISTS (SELECT 1 FROM public.house_photos p
               WHERE p.house_id = h.house_id AND starts_with(p.url, $2))
       OR EXISTS (SELECT 1 FROM public.rooms r
                  WHERE r.house_id = h.house_id AND starts_with(r.preview_url, $2)))
     LIMIT 1`,
    [visit.sourceId, `${url.origin}/`],
  );
  return rows.length > 0;
}

// Whether a picture on one of the source's pages may be loaded at all. The caller has just read its
// address from such a page, so its host needs no other proof.
export async function mayLoadPicture(
  db: Db,
  sourceId: string,
  address: string,
  options: OpenOptions = {},
): Promise<boolean> {
  const url = parseAddress(address);
  if (!url) return false;
  const visit = { ...startVisit(db, sourceId, options), imageHost: url.hostname };
  return (await admit(visit, url, PHOTO_GAP_MS)).ok;
}

export interface PhotoOptions extends OpenOptions {
  noImages?: boolean;
}

// Same rules, one photo a second. The bytes are for reading once and are never kept.
export async function openPhoto(
  db: Db,
  sourceId: string,
  address: string,
  options: PhotoOptions = {},
): Promise<Uint8Array | null> {
  let url = parseAddress(address);
  if (!url || options.noImages) return null;
  const visit = startVisit(db, sourceId, options);
  if (await isPictureHost(visit, url)) visit.imageHost = url.hostname;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const admitted = await admit(visit, url, PHOTO_GAP_MS);
    if (!admitted.ok || (await waitForTurn(visit, admitted.gapMs))) return null;
    const got = await get(visit, url, "image/jpeg,image/png,image/webp", MAX_PHOTO_BYTES);
    if (!got) return null;
    if (REFUSALS.has(got.status) || got.headers.get("cf-mitigated") === "challenge") {
      await pause(visit, `A photo answered ${got.status}`, got.headers.get("retry-after"));
      return null;
    }
    if (!isRedirect(got)) return photoBytes(got);
    const next = nextAddress(got, url);
    if (!next) return null;
    url = next;
  }
  return null;
}

function photoBytes({ status, headers, bytes }: Got): Uint8Array | null {
  if (status !== 200 || !/^image\//i.test(headers.get("content-type") ?? "")) return null;
  return forbidsImages(headers.get("x-robots-tag") ?? "") ? null : bytes;
}
