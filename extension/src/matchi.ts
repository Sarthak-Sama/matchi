// Runs on Matchi's own page only: the one way between the extension and Matchi.
import {
  homeCropsIn,
  isObject,
  isWebUrl,
  lookedIn,
  outcomeIn,
  ranksIn,
  type Message,
  type Rank,
} from "./messages";

const ADD_TIMEOUT_MS = 40_000;

// The manifest is the one place that says where Matchi lives.
const ORIGINS = (chrome.runtime.getManifest().content_scripts?.[0]?.matches ?? []).map(
  (match) => new URL(match).origin,
);

// Null until the page says it has a home search.
let ranks: Rank[] | null = null;
// What Matchi's page was handed and has not answered, by a number only that hand-over knows.
const waiting = new Map<string, (answer: unknown) => void>();

const tell = (message: object): void =>
  window.postMessage({ from: "matchi-extension", ...message }, location.origin);

const send = (message: Message): void => {
  // After the extension is reloaded this old copy can no longer reach it.
  if (chrome.runtime?.id) void chrome.runtime.sendMessage(message);
};

function fromPage(event: MessageEvent): void {
  if (event.source !== window || event.origin !== location.origin) return;
  const data: unknown = event.data;
  if (!isObject(data) || data.from !== "matchi-web") return;
  if (data.type === "hello") tell({ type: "here" });
  if (data.type === "search") {
    ranks = data.ranks === null ? null : ranksIn(data.ranks);
    send({ type: "changed" });
  }
  if (typeof data.id !== "string") return;
  if (data.type === "added") {
    const outcome = outcomeIn(data);
    if (outcome) waiting.get(data.id)?.(outcome);
  }
  if (data.type === "looked") waiting.get(data.id)?.(lookedIn(data));
}

function handOver(
  message: { type: string; [part: string]: unknown },
  late: object,
  reply: (answer: unknown) => void,
): void {
  const id = crypto.randomUUID();
  const done = (answer: unknown): void => {
    clearTimeout(timer);
    waiting.delete(id);
    reply(answer);
  };
  const timer = setTimeout(() => done(late), ADD_TIMEOUT_MS);
  waiting.set(id, done);
  tell({ ...message, id });
}

function fromExtension(
  message: Message,
  _sender: chrome.runtime.MessageSender,
  reply: (response: unknown) => void,
): boolean {
  if (message.type === "status") reply({ ranks });
  if (message.type === "homes") {
    handOver({ type: "homes", page: message.page }, { state: "failed" }, reply);
  } else if (message.type === "photos") {
    const homes = homeCropsIn(message.homes);
    handOver({ type: "photos", homes }, { state: "unavailable" }, reply);
  } else return false;
  // The reply comes once Matchi has done it.
  return true;
}

// Which links the person opens from Matchi, so the tab they open in may be read.
function opening(event: MouseEvent): void {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[href][target="_blank"]');
  if (link && isWebUrl(link.href)) send({ type: "opening", url: link.href });
}

if (ORIGINS.includes(location.origin)) {
  window.addEventListener("message", fromPage);
  chrome.runtime.onMessage.addListener(fromExtension);
  document.addEventListener("click", opening, true);
  document.addEventListener("auxclick", opening, true);
  window.addEventListener("pagehide", () => send({ type: "gone" }));
  window.addEventListener("pageshow", () => send({ type: "changed" }));
  tell({ type: "here" });
}
