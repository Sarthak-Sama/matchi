// Put into a listing page only when the person asked for it to be read. It reads the page as it
// stands, and never opens, clicks or fetches anything.
import { pageTreeFromDom, read, SCREEN_CROPS, siteFor, type ReadRoom } from "@tokyo/shared";

import {
  isObject,
  lookedIn,
  MAX_SHOTS,
  onSameSite,
  outcomeIn,
  ranksIn,
  type HandedPage,
  type Looked,
  type Message,
  type Outcome,
  type Rank,
} from "./messages";
import { shotsOnScreen } from "./photos";

const MAX_ROOMS = 200;
const AUTO_GAP_MS = 2000;
const MONEY = /[¥￥]\s?\d[\d,]{3,}|\d[\d,.]*\s?万?円|\d[\d,]{3,}\s?yen\b|\bJPY\s?\d/i;
const HOME_WORDS =
  /賃料|家賃|管理費|共益費|敷金|礼金|間取|徒歩|帖|㎡|m²|ワンルーム|\b\d[SLDK]*[RKL]\b|\bdeposit\b|\bkey money\b|\bmin(ute)?s?\.? walk\b/i;

const CSS = `
  :host { all: initial; display: inline-block; vertical-align: middle; margin: 2px 6px; }
  :host([data-notice]) { display: block; margin: 8px; }
  span {
    display: inline-block; padding: 2px 8px; border-radius: 6px;
    border: 1px solid #fff2d9; background: #102d40; color: #fff2d9;
    font: 600 12px/1.5 system-ui, sans-serif; white-space: nowrap; user-select: none;
  }
  :host([data-notice]) span { padding: 8px 12px; font-weight: 500; white-space: normal; }
  @media (prefers-color-scheme: dark) {
    span { border-color: #102d40; background: #fff3da; color: #031e35; }
  }
`;

// Links of the homes read here: the only ones this page is ever told the rank of.
const urls = new Set<string>();
let onlyHome = false;
let badges: HTMLElement[] = [];
let notice: HTMLElement | null = null;
let ranksGone = false;
let sent = "";
let sentAt = 0;
let labelled = false;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

function label(text: string): HTMLElement {
  const host = document.createElement("matchi-label");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CSS;
  const words = document.createElement("span");
  words.textContent = text;
  root.append(style, words);
  return host;
}

// Above the page's own content, in the flow, so it covers none of the site's controls.
function say(text: string): void {
  notice?.remove();
  ranksGone = false;
  notice = label(text);
  notice.dataset.notice = "";
  notice.setAttribute("role", "status");
  document.documentElement.insertBefore(notice, document.body);
}

function clearBadges(): void {
  for (const badge of badges) badge.remove();
  badges = [];
}

function linkFor(url: string): HTMLElement | null {
  const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(
    (a) => a.href === url && a.getClientRects().length > 0,
  );
  return links.find((a) => a.innerText.trim()) ?? links[0] ?? null;
}

// Beside a text link; inside one that wraps a whole card, so the site's grid keeps its shape.
function place(badge: HTMLElement, url: string): boolean {
  const link = linkFor(url);
  if (link) {
    const wraps = link.childElementCount > 0 && getComputedStyle(link).display !== "inline";
    if (wraps) link.append(badge);
    else link.after(badge);
    return true;
  }
  // The page of one home has no link to itself.
  const heading = onlyHome && url === location.href.split("#")[0] && document.querySelector("h1");
  if (heading) heading.append(badge);
  return Boolean(heading);
}

function show(ranks: readonly Rank[]): number {
  clearBadges();
  const best = new Map<string, number>();
  for (const { url, rank } of ranks)
    if (urls.has(url)) best.set(url, Math.min(rank, best.get(url) ?? rank));
  for (const [url, rank] of best) {
    const badge = label(`Matchi: #${rank} for you`);
    if (place(badge, url)) badges.push(badge);
  }
  return badges.length;
}

const NOT_ADDED = {
  no_matchi: "Matchi isn’t open, so nothing was sent. Open Matchi, then click the Matchi icon.",
  no_search:
    "Matchi isn’t looking for a home right now, so nothing was sent. Start a search there, then click the Matchi icon.",
  failed: "Matchi couldn’t add these homes. Click the Matchi icon to try again.",
};

const PHOTOS_SENT = "Only those cuttings were sent, and none was kept.";

function aboutPhotos(looked: Looked): string | null {
  if (looked.state === "unavailable") return "Matchi can’t look at photos right now.";
  if (looked.state !== "looked" || looked.count === 0) return null;
  return `It looked at ${plural(looked.count, "photo")} on your screen. ${PHOTOS_SENT}`;
}

async function report(outcome: Outcome, unclear: number): Promise<void> {
  if (outcome.state !== "added") return say(NOT_ADDED[outcome.state]);
  labelled = true;
  const shown = show(outcome.ranks);
  const left = unclear + outcome.unclear;
  const parts = [`Matchi read ${plural(outcome.count, "home")} from this page.`];
  if (left > 0) parts.push(`${left} ${left === 1 ? "was" : "were"} unclear, so it was left out.`);
  if (shown === 0) parts.push("None shown here is in your first twenty.");
  say(parts.join(" "));
  // Asked once the labels are in place, so they move nothing while the screen is pictured.
  const message: Message = { type: "look" };
  const photos = aboutPhotos(lookedIn(await chrome.runtime.sendMessage(message)));
  if (photos) say([...parts, photos].join(" "));
}

function readRooms(): { rooms: ReadRoom[]; unclear: number } | null {
  const words = document.body.innerText.normalize("NFKC");
  if (!MONEY.test(words) || !HOME_WORDS.test(words)) return null;
  // Our own labels would change the shape the reader looks for.
  clearBadges();
  const site = siteFor(location.href) ?? undefined;
  const found = read(pageTreeFromDom(document.body), document.baseURI, site);
  const rooms = found.rooms
    .slice(0, MAX_ROOMS)
    .map((room) => ({ ...room, url: onSameSite(room.url, location.href) ? room.url : null }));
  return { rooms, unclear: found.rejected.length };
}

async function readAndSend(auto: boolean): Promise<void> {
  const found = readRooms();
  // A page that isn't a listing sends nothing. Only a click earns an explanation.
  if (!found)
    return auto
      ? undefined
      : say("That doesn’t look like a listing page, so Matchi didn’t read it.");
  if (found.rooms.length === 0)
    return auto ? undefined : say("Matchi couldn’t find any homes on this page.");
  const signature = JSON.stringify(found.rooms.map((r) => [r.url, r.label, r.rentYen]));
  const soon = Date.now() - sentAt < AUTO_GAP_MS;
  if (auto && (soon || signature === sent)) return refresh();
  sent = signature;
  sentAt = Date.now();
  urls.clear();
  for (const room of found.rooms) urls.add(room.url ?? location.href.split("#")[0]!);
  onlyHome = found.rooms.length === 1;
  const page: HandedPage = { ...found, sourceUrl: location.href, seenAt: new Date().toISOString() };
  const message: Message = { type: "homes", page };
  const outcome = outcomeIn(await chrome.runtime.sendMessage(message)) ?? { state: "failed" };
  if (outcome.state !== "added") sent = "";
  await report(outcome, found.unclear);
}

// The labels taken off for a second read go back on.
function refresh(): void {
  const message: Message = { type: "changed" };
  void chrome.runtime.sendMessage(message);
}

function onMessage(
  message: unknown,
  _sender: chrome.runtime.MessageSender,
  reply: (response: unknown) => void,
): void {
  if (!isObject(message)) return;
  if (message.type === "read") void readAndSend(message.auto === true);
  if (message.type === "urls") reply({ pageUrl: location.href, urls: [...urls] });
  if (message.type === "shots")
    reply({
      viewportWidth: window.innerWidth,
      shots: shotsOnScreen(urls, onlyHome, SCREEN_CROPS.perHome, MAX_SHOTS),
    });
  if (message.type !== "ranks" || !labelled) return;
  if (message.ranks !== null) {
    show(ranksIn(message.ranks));
    if (ranksGone) notice?.remove();
  } else {
    clearBadges();
    say(
      message.why === "closed"
        ? "No Matchi tab is open, so its ranks are gone."
        : "Your home search in Matchi has ended, so its ranks are gone.",
    );
    ranksGone = true;
  }
}

declare global {
  var matchiListening: boolean | undefined;
}

// The script is put in again for every read; it listens once.
if (!globalThis.matchiListening) {
  globalThis.matchiListening = true;
  chrome.runtime.onMessage.addListener(onMessage);
}
