// Decides which pages may be read, and carries messages between them and the Matchi tab.
// It keeps no pages, no homes and no pictures: only the per-site switches, which tabs Matchi's
// links opened and which tabs the icon was clicked in.
import { SITES, siteFor, type Site } from "@tokyo/shared";

import { cutHomes } from "./crops";
import {
  handedPage,
  lookedIn,
  shotsIn,
  isObject,
  isWebUrl,
  onSameSite,
  siteKey,
  statusIn,
  outcomeIn,
  type HandedPage,
  type Looked,
  type Message,
  type Outcome,
  type Rank,
  type Shot,
} from "./messages";

const OPENING_MS = 2 * 60_000;
// Chrome allows two pictures of a tab a second.
const CAPTURE_GAP_MS = 600;

// The manifest is the one place that says where Matchi lives.
const MATCHI = (chrome.runtime.getManifest().content_scripts?.[0]?.matches ?? []).map(
  (match) => new URL(match).origin,
);

const originsOf = (site: Site): string[] => site.hosts.map((host) => `*://*.${host}/*`);
const switchKey = (site: string): string => `browse:${site}`;
const fromKey = (tabId: number): string => `from:${tabId}`;
const openingKey = (tabId: number, site: string): string => `opening:${tabId}:${site}`;
const photosKey = (tabId: number): string => `photos:${tabId}`;

async function ask(tabId: number, message: Message): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // The tab has none of our scripts.
    return undefined;
  }
}

async function tabIds(): Promise<number[]> {
  return (await chrome.tabs.query({})).flatMap((tab) => tab.id ?? []);
}

async function matchiTabs(except?: number): Promise<{ id: number; ranks: Rank[] | null }[]> {
  const ids = (await tabIds()).filter((id) => id !== except);
  const answers = await Promise.all(
    ids.map(async (id) => ({ id, status: statusIn(await ask(id, { type: "status" })) })),
  );
  return answers.flatMap(({ id, status }) => (status ? [{ id, ...status }] : []));
}

async function handOver(page: HandedPage): Promise<Outcome> {
  const tabs = await matchiTabs();
  if (tabs.length === 0) return { state: "no_matchi" };
  const searching = tabs.find((tab) => tab.ranks !== null);
  if (!searching) return { state: "no_search" };
  return outcomeIn(await ask(searching.id, { type: "homes", page })) ?? { state: "failed" };
}

// One at a time, so an older answer never lands after a newer one.
let refreshing = Promise.resolve();
const refreshSoon = (except?: number): void => {
  refreshing = refreshing.then(() => refresh(except)).catch(console.warn);
};

// Each labelled page is sent the ranks of the homes read on it, and no others.
async function refresh(except?: number): Promise<void> {
  const matchi = await matchiTabs(except);
  const ranks = matchi.find((tab) => tab.ranks !== null)?.ranks ?? null;
  const why = matchi.length > 0 ? "ended" : "closed";
  for (const id of await tabIds()) {
    const here = await ask(id, { type: "urls" });
    if (!isObject(here) || !Array.isArray(here.urls) || !isWebUrl(here.pageUrl)) continue;
    const pageUrl = here.pageUrl;
    const urls = new Set(here.urls.filter((url) => onSameSite(url, pageUrl)));
    const theirs = ranks?.filter((rank) => urls.has(rank.url)) ?? null;
    void ask(id, { type: "ranks", ranks: theirs, why });
  }
}

async function readTab(tabId: number, auto: boolean): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["site.js"] });
    await chrome.action.setBadgeText({ tabId, text: "" });
    await ask(tabId, { type: "read", auto });
  } catch {
    // Chrome's own pages can't be read.
  }
}

// ---- Photos, after a click on the icon ----

// Chrome lets a click picture that tab until it leaves the site, so that is what a click covers.
async function clicked(tabId: number, url: string): Promise<void> {
  await chrome.storage.session.set({ [photosKey(tabId)]: new URL(url).origin });
}

// Only the tab the person is looking at, still on the site they clicked on.
async function windowOf(tabId: number, origin: string): Promise<number | null> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || !tab.url || new URL(tab.url).origin !== origin) return null;
  return tab.windowId;
}

let captures: Promise<unknown> = Promise.resolve();

// What is on screen now, held in memory until its photos are cut out.
function pictureOf(tabId: number, origin: string): Promise<ImageBitmap | null> {
  const taken = captures.then(async () => {
    const window = await windowOf(tabId, origin);
    if (window === null) return null;
    const url = await chrome.tabs.captureVisibleTab(window, { format: "jpeg", quality: 92 });
    if ((await windowOf(tabId, origin)) !== window) return null;
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    return createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  });
  captures = taken
    .catch(() => undefined)
    .then(() => new Promise((done) => setTimeout(done, CAPTURE_GAP_MS)));
  // Chrome refuses once the click no longer covers the tab.
  return taken.catch(async () => {
    await chrome.storage.session.remove(photosKey(tabId));
    return null;
  });
}

const isSameShot = (a: Shot, b: Shot): boolean =>
  a.url === b.url &&
  [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every((d) => Math.abs(d) <= 1);

async function lookAt(tabId: number, pageUrl: string): Promise<Looked> {
  const origin = new URL(pageUrl).origin;
  const key = photosKey(tabId);
  if ((await chrome.storage.session.get(key))[key] !== origin) return { state: "none" };
  const before = shotsIn(await ask(tabId, { type: "shots" }), pageUrl);
  if (!before || before.shots.length === 0) return { state: "none" };
  const picture = await pictureOf(tabId, origin);
  if (!picture) return { state: "none" };
  // A page that moved while it was pictured would have its cuttings in the wrong places.
  const after = shotsIn(await ask(tabId, { type: "shots" }), pageUrl);
  const still = before.shots.filter((shot) => after?.shots.some((s) => isSameShot(s, shot)));
  const homes = await cutHomes(picture, before.viewportWidth, still);
  picture.close();
  if (homes.length === 0) return { state: "none" };
  const searching = (await matchiTabs()).find((tab) => tab.ranks !== null);
  if (!searching) return { state: "unavailable" };
  return lookedIn(await ask(searching.id, { type: "photos", homes }));
}

// ---- Which tabs may be read without a click ----

async function openedFromMatchi(tab: chrome.tabs.Tab, site: string): Promise<boolean> {
  const id = tab.id!;
  const known = (await chrome.storage.session.get(fromKey(id)))[fromKey(id)];
  if (known !== undefined) return known === site;
  if (tab.openerTabId === undefined) return false;
  const key = openingKey(tab.openerTabId, site);
  const at = (await chrome.storage.session.get(key))[key];
  if (typeof at !== "number" || Date.now() - at > OPENING_MS) return false;
  await chrome.storage.session.set({ [fromKey(id)]: site });
  return true;
}

// Without permission for a site its address is hidden, so the icon asks for one click. The tab is
// noted now, because the next page may be turned long after the link was clicked.
async function invite(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.openerTabId === undefined) return;
  const prefix = openingKey(tab.openerTabId, "");
  const [latest] = Object.entries(await chrome.storage.session.get(null))
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, at]) => ({ site: key.slice(prefix.length), at: Number(at) }))
    .sort((a, b) => b.at - a.at);
  if (!latest || Date.now() - latest.at > OPENING_MS) return;
  await chrome.storage.session.set({ [fromKey(tab.id)]: latest.site });
  await chrome.action.setBadgeText({ tabId: tab.id, text: "?" });
  await chrome.action.setTitle({ tabId: tab.id, title: "Click to let Matchi read this site" });
}

async function pageLoaded(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
  if (!tab.url) return invite(tab);
  if (!isWebUrl(tab.url) || MATCHI.includes(new URL(tab.url).origin)) return;
  const site = siteKey(tab.url);
  const browsing = (await chrome.storage.local.get(switchKey(site)))[switchKey(site)] === true;
  const fromMatchi = await openedFromMatchi(tab, site);
  if (!fromMatchi && !browsing) return;
  const allowed = await chrome.permissions.contains({
    origins: [`${new URL(tab.url).protocol}//${new URL(tab.url).hostname}/*`],
  });
  if (allowed) await readTab(tab.id, true);
}

chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (change.status === "complete") void pageLoaded(tab);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove([fromKey(tabId), photosKey(tabId)]);
  refreshSoon(tabId);
});

// ---- The icon ----

chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined) return;
  const site = isWebUrl(tab.url) ? siteFor(tab.url) : null;
  // Asked first: Chrome only allows the question right after a click. One site at a time.
  if (site) void chrome.permissions.request({ origins: originsOf(site) });
  if (!isWebUrl(tab.url)) void readTab(tab.id, false);
  else if (!MATCHI.includes(new URL(tab.url).origin)) {
    const tabId = tab.id;
    void clicked(tabId, tab.url).then(() => readTab(tabId, false));
  }
});

// ---- One switch per site, off at first ----

async function makeSwitches(): Promise<void> {
  const keys = SITES.map((site) => switchKey(site.id));
  const on = await chrome.storage.local.get(keys);
  await chrome.contextMenus.removeAll();
  for (const site of SITES)
    chrome.contextMenus.create({
      id: site.id,
      title: `Read ${site.name ?? site.id} pages while I browse`,
      type: "checkbox",
      checked: on[switchKey(site.id)] === true,
      contexts: ["action"],
    });
}

chrome.runtime.onInstalled.addListener(() => void makeSwitches());
chrome.runtime.onStartup.addListener(() => void makeSwitches());

async function setSwitch(site: Site, wanted: boolean, granted: Promise<boolean>): Promise<void> {
  const on = wanted && (await granted);
  await chrome.storage.local.set({ [switchKey(site.id)]: on });
  if (on !== wanted) await chrome.contextMenus.update(site.id, { checked: on });
}

chrome.contextMenus.onClicked.addListener((info) => {
  const site = SITES.find((s) => s.id === info.menuItemId);
  if (!site) return;
  const wanted = info.checked === true;
  const granted = wanted
    ? chrome.permissions.request({ origins: originsOf(site) })
    : Promise.resolve(false);
  void setSwitch(site, wanted, granted);
});

// ---- Messages from our own scripts ----

function fromMatchi(message: Record<string, unknown>, tabId: number): void {
  if (message.type === "changed") refreshSoon();
  if (message.type === "gone") refreshSoon(tabId);
  if (message.type === "opening" && isWebUrl(message.url))
    void chrome.storage.session.set({
      [openingKey(tabId, siteKey(message.url))]: Date.now(),
    });
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  const tabId = sender.tab?.id;
  if (sender.id !== chrome.runtime.id || tabId === undefined || sender.frameId !== 0) return false;
  if (!isObject(message) || !sender.url) return false;
  if (MATCHI.includes(new URL(sender.url).origin)) {
    fromMatchi(message, tabId);
    return false;
  }
  if (message.type === "changed") refreshSoon();
  if (message.type === "look") {
    void lookAt(tabId, sender.url)
      .catch((): Looked => ({ state: "unavailable" }))
      .then(reply);
    return true;
  }
  if (message.type !== "homes") return false;
  const page = handedPage(message.page, sender.url);
  if (!page) return false;
  void handOver(page).then(reply);
  return true;
});
