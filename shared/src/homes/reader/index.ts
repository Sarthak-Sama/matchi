import type { PageTree, ReadResult, Site } from "../../contracts/hunt.js";

export { pageTreeFromDom, type DomNode } from "./tree.js";

// Any listing page to rooms, checked. A site passes its own small fix, which runs before the checks.
export function read(page: PageTree, url: string, site?: Site): ReadResult {
  void [page, url, site];
  return { rooms: [], houses: [], statedFree: null, rejected: [] };
}
