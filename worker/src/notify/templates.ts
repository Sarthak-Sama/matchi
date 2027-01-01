import { FEE_KEYS, type FeeKey, type Fees } from "@tokyo/shared";

export interface Message {
  title: string;
  body: string;
  // A second message with the same tag takes the first one's place on the screen.
  tag: string;
  // Where a tap leads, on Matchi's own site.
  path: string;
}

export interface Opened {
  id: string;
  name: string | null;
  monthlyYen: number | null;
  sessionId: string;
  houseId: string;
}

// The conversation, open at the message to ask about this home.
export const askPath = ({ sessionId, houseId }: { sessionId: string; houseId: string }): string =>
  `/agent?s=${sessionId}&ask=${houseId}`;

// These words show on a locked screen, so they hold the home's name and price and nothing about the
// person or what they asked for.
export function openedMessage({ id, name, monthlyYen, ...where }: Opened): Message {
  const price = monthlyYen === null ? "" : `¥${monthlyYen.toLocaleString("en-US")} a month. `;
  return {
    title: name === null ? "A home has come up" : `A room has come up at ${name}`,
    body: `${price}Open Matchi to see it.`,
    tag: `matchi-${id}`,
    path: askPath(where),
  };
}

export interface OpenedHome {
  kind: "house" | "top3";
  name: string | null;
  monthlyYen: number | null;
  url: string;
  fees: Fees;
  availableFrom: string | null;
  lastSeenAt: Date;
  reportedGone: boolean;
  sourceName: string;
  sourceKind: "owner" | "agent" | "portal" | "sample";
  siteUrl: string | null;
  unsubscribeUrl: string;
  now: Date;
}

const FEE_NAMES: Record<FeeKey, string> = {
  common: "common charges",
  utilities: "utilities",
  deposit: "deposit",
  key_money: "key money",
  agency: "agency fee",
  guarantor: "guarantor fee",
  cleaning: "cleaning fee",
  contract: "contract fee",
  renewal: "renewal fee",
};
const NAME_LIMIT = 80;

// A name comes from somebody's listing: one line of it, and not too much.
const oneLine = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim()
    .slice(0, NAME_LIMIT);

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

const webAddress = (url: string): string | null =>
  /^https?:\/\//i.test(url) && URL.canParse(url) ? new URL(url).href : null;

const tokyo = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", ...options });
const DAY = tokyo({ day: "numeric", month: "long", year: "numeric" });
const MOMENT = tokyo({ day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

function priceLines({ monthlyYen, fees }: OpenedHome): string[] {
  const price =
    monthlyYen === null
      ? "The advert doesn't state the rent."
      : `¥${monthlyYen.toLocaleString("en-US")} a month: the rent, with any common charges and utilities the advert states.`;
  const missing = FEE_KEYS.filter(
    (key) => fees[key]?.state !== "zero" && fees[key]?.state !== "known",
  );
  if (missing.length === 0) return [price];
  const names = missing.map((key) => FEE_NAMES[key]).join(", ");
  return [price, `Not stated in the advert: ${names}. It may cost more.`];
}

// What is made up or unsure about this home, said as plainly as the rest.
function doubts({ sourceKind, sourceName, reportedGone }: OpenedHome): string[] {
  const lines: string[] = [];
  if (sourceKind === "sample") {
    lines.push("This is a sample home, invented to try Matchi out. It is not real.");
  }
  if (sourceKind === "agent" || sourceKind === "portal") {
    lines.push(`${oneLine(sourceName)} is not the owner. Ask whether the room is still free.`);
  }
  if (reportedGone) lines.push("Someone has reported it gone. Check before you count on it.");
  return lines;
}

type Line = string | { label: string; url: string };

export function openedMail(home: OpenedHome): { subject: string; text: string; html: string } {
  const name = home.name === null ? "" : oneLine(home.name);
  const from =
    home.availableFrom !== null && Date.parse(home.availableFrom) > home.now.getTime()
      ? DAY.format(new Date(home.availableFrom))
      : null;
  const what = name === "" ? "A home has come up" : `A room has come up at ${name}`;
  const sample = home.sourceKind === "sample" ? "Sample: " : "";
  const advert = webAddress(home.url);
  const lines: Line[] = [
    from === null ? `${what}.` : `${what}. It is not free yet: the advert says from ${from}.`,
    home.kind === "house"
      ? "You asked Matchi to watch this home."
      : "It would be one of your top 3 homes.",
    ...doubts(home),
    ...priceLines(home),
    `From ${oneLine(home.sourceName)}, last seen there on ${MOMENT.format(home.lastSeenAt)}, Japan time. It may be taken by now.`,
    ...(advert === null ? [] : [{ label: "See the advert", url: advert }]),
    ...(home.siteUrl === null ? [] : [{ label: "Open it in Matchi", url: home.siteUrl }]),
    "You get this because you turned on email alerts in Matchi.",
    { label: "Stop these emails", url: home.unsubscribeUrl },
  ];
  const asText = (line: Line): string =>
    typeof line === "string" ? line : `${line.label}: ${line.url}`;
  const asHtml = (line: Line): string =>
    typeof line === "string"
      ? `<p>${escapeHtml(line)}</p>`
      : `<p><a href="${escapeHtml(line.url)}">${escapeHtml(line.label)}</a></p>`;
  return {
    subject: `${sample}${what}`,
    text: `${lines.map(asText).join("\n\n")}\n`,
    html: `<!doctype html>\n<html lang="en"><body>\n${lines.map(asHtml).join("\n")}\n</body></html>\n`,
  };
}
