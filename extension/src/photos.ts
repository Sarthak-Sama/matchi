// Which pictures on the screen are photos of which home read on this page. Reads only where they
// are: the pictures themselves are never taken from the page or its server.
import type { Shot } from "./messages";

const MIN_WIDTH = 100;
const MIN_HEIGHT = 75;
// Wider or taller than this is a banner or a column, not a photo of a room.
const MAX_SHAPE = 2.5;
const IMAGE_FILE = /\.(jpe?g|png|webp|gif|avif)$/i;

// The whole of it on screen, big enough to be a photo, with nothing lying over it.
function isShown(img: HTMLImageElement, box: DOMRect): boolean {
  if (!img.complete || img.naturalWidth === 0) return false;
  if (box.width < MIN_WIDTH || box.height < MIN_HEIGHT) return false;
  if (box.width / box.height > MAX_SHAPE || box.height / box.width > MAX_SHAPE) return false;
  if (box.left < 0 || box.top < 0) return false;
  if (box.right > window.innerWidth + 1 || box.bottom > window.innerHeight + 1) return false;
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return hit === img || (img.parentElement?.contains(hit) ?? false);
}

const isAnotherPage = (link: HTMLAnchorElement): boolean =>
  /^https?:$/.test(link.protocol) &&
  link.href.split("#")[0] !== location.href.split("#")[0] &&
  !IMAGE_FILE.test(link.pathname);

function homesIn(block: Element, urls: ReadonlySet<string>): Set<string> {
  const links = [...block.querySelectorAll<HTMLAnchorElement>("a[href]")];
  if (block instanceof HTMLAnchorElement) links.push(block);
  return new Set(links.map((link) => link.href).filter((href) => urls.has(href)));
}

// A photo belongs to the home whose block it sits in: the smallest one around it that links to
// exactly one of them. On a home's own page it belongs to that home, unless it leads elsewhere.
function ownerOf(img: Element, urls: ReadonlySet<string>, onlyHome: boolean): string | null {
  if (img.closest("header, nav, footer, aside")) return null;
  if (onlyHome) {
    const link = img.closest<HTMLAnchorElement>("a[href]");
    const leadsAway = link !== null && !urls.has(link.href) && isAnotherPage(link);
    return leadsAway ? null : ([...urls][0] ?? null);
  }
  for (let block: Element | null = img; block && block !== document.body;) {
    const found = homesIn(block, urls);
    if (found.size > 0) return found.size === 1 ? [...found][0]! : null;
    block = block.parentElement;
  }
  return null;
}

export function shotsOnScreen(
  urls: ReadonlySet<string>,
  onlyHome: boolean,
  perHome: number,
  total: number,
): Shot[] {
  const taken = new Map<string, number>();
  const shots: Shot[] = [];
  for (const img of document.images) {
    if (shots.length >= total) break;
    const box = img.getBoundingClientRect();
    if (!isShown(img, box)) continue;
    const url = ownerOf(img, urls, onlyHome);
    if (url === null || (taken.get(url) ?? 0) >= perHome) continue;
    taken.set(url, (taken.get(url) ?? 0) + 1);
    shots.push({ url, x: box.left, y: box.top, width: box.width, height: box.height });
  }
  return shots;
}
