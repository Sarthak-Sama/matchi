import type { PageTree, ReadResult, Site } from "../../contracts/hunt.js";
import { checked } from "./checks.js";
import { findRooms } from "./rooms.js";
import { docOf } from "./tree.js";

export { checkRooms } from "./checks.js";
export { pageTreeFromDom, type DomNode } from "./tree.js";

// Any listing page to rooms, checked. A site passes its own small fix, which runs before the checks.
export function read(page: PageTree, url: string, site?: Site, now: Date = new Date()): ReadResult {
  const doc = docOf(page);
  const { sources, ...found } = findRooms(doc, url, now);
  if (!site?.fix) return checked(found, doc, sources);
  const { words, ...fixed } = site.fix(page, found, url, now);
  return checked(fixed, doc, words ? new Map([...sources, ...words]) : sources);
}
