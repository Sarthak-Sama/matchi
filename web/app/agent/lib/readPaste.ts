import { pageTreeFromDom, read, siteFor, type ReadResult, type ReadRoom } from "@tokyo/shared";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROOMS = 200;

export type PasteResult =
  | {
      state: "read";
      // With rooms, the body of POST …/homes/added.
      via: "paste";
      sourceUrl: string | null;
      seenAt: string;
      rooms: ReadRoom[];
      // A site's id, when its links are one Matchi knows.
      site: string | null;
      unclear: ReadResult["rejected"];
    }
  | { state: "nothing" }
  // Another kind of page, perhaps a private one: nothing from it is sent anywhere.
  | { state: "wrong_page" }
  | { state: "too_big" };

const MONEY = /[¥￥]\s?\d[\d,]{3,}|\d[\d,.]*\s?万?円|\d[\d,]{3,}\s?yen\b|\bJPY\s?\d/i;
const HOME_WORDS =
  /賃料|家賃|管理費|共益費|敷金|礼金|間取|徒歩|帖|㎡|m²|ワンルーム|\b\d[SLDK]*[RKL]\b|\bdeposit\b|\bkey money\b|\bmin(ute)?s?\.? walk\b/i;

// Parsed apart from our own page: no script runs and no picture loads.
function parse(html: string): Document | null {
  if (new Blob([html]).size > MAX_BYTES) return null;
  return new DOMParser().parseFromString(html, "text/html");
}

function isListing(page: Document): boolean {
  const text = (page.body.textContent ?? "").normalize("NFKC");
  return MONEY.test(text) && HOME_WORDS.test(text);
}

export function looksLikeListing(html: string): boolean {
  const page = parse(html);
  return page !== null && isListing(page);
}

// A copied page has no address of its own, so its links say which site it was.
function sourceOf(page: Document): { sourceUrl: string | null; knownUrl: string | null } {
  const links = [...page.querySelectorAll("a[href]")]
    .map((a) => a.getAttribute("href") ?? "")
    .filter((href) => /^https?:\/\//i.test(href) && URL.canParse(href));
  const known = links.filter((href) => siteFor(href) !== null);
  const counts = new Map<string, number>();
  for (const href of known.length > 0 ? known : links) {
    const origin = `${new URL(href).origin}/`;
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  const [most] = [...counts].sort(([, a], [, b]) => b - a);
  const sourceUrl = most?.[0] ?? null;
  return { sourceUrl, knownUrl: known.length > 0 ? sourceUrl : null };
}

// `pageUrl` is the page's own address, when whatever sent it knows it.
export function readPaste(html: string, pageUrl?: string): PasteResult {
  const page = parse(html);
  if (page === null) return { state: "too_big" };
  if (!isListing(page)) return { state: "wrong_page" };
  const { sourceUrl, knownUrl } = pageUrl
    ? { sourceUrl: pageUrl, knownUrl: pageUrl }
    : sourceOf(page);
  const site = knownUrl === null ? null : siteFor(knownUrl);
  const result = read(pageTreeFromDom(page.body), sourceUrl ?? "", site ?? undefined);
  if (result.rooms.length === 0 && result.rejected.length === 0) return { state: "nothing" };
  return {
    state: "read",
    via: "paste",
    sourceUrl,
    seenAt: new Date().toISOString(),
    rooms: result.rooms.slice(0, MAX_ROOMS),
    site: site?.id ?? null,
    unclear: result.rejected,
  };
}
