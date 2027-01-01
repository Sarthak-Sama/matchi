import type { PageTree } from "../../contracts/hunt.js";
import { CELL, hasYen, INLINE, isColumnName, moneyNames, normalize } from "./fields.js";

// The few parts of a browser's node the reader needs, so shared code has no DOM types.
export interface DomNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomNode>;
  getAttribute?(name: string): string | null;
}

// The names, classes, words and pictures kept here must match pageTreeFromHtml in server/from-html.ts,
// which reads the same pages in Node.
export const SKIPPED_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "svg",
  "template",
  "select",
  "nav",
  "footer",
  "noscript",
]);
const STATE_CLASSES = new Set(["active", "first", "last", "odd", "even", "new"]);
const MAX_TREE_DEPTH = 400;
// The reader goes no deeper than this. What lies below is read as part of the element there.
const MAX_BLOCK_DEPTH = 120;

export const tidyClasses = (cls: string): string =>
  cls
    .split(/\s+/)
    .filter((name) => name && !STATE_CLASSES.has(name.toLowerCase()) && !/\d{3}/.test(name))
    .slice(0, 3)
    .join(" ");

const tidyText = (text: string): string => text.replace(/\s+/g, " ").trim();

// Pages that load pictures late keep the real address in another attribute.
function imageAddress(get: (name: string) => string | null): string | null {
  const src = get("src");
  if (src && !src.startsWith("data:")) return src;
  return get("data-src") ?? get("data-original") ?? get("data-lazy");
}

const ELEMENT = 1;
const TEXT = 3;

function elementOf(node: DomNode): PageTree {
  const get = (name: string): string | null => node.getAttribute?.(name) ?? null;
  const tag = node.nodeName.toLowerCase();
  const tree: PageTree = {
    tag,
    cls: tidyClasses(get("class") ?? ""),
    href: get("href"),
    items: [],
  };
  if (tag !== "img") return tree;
  const src = imageAddress(get);
  const alt = get("alt") || get("title");
  if (src) tree.src = src;
  if (alt) tree.alt = tidyText(alt);
  return tree;
}

export function pageTreeFromDom(root: DomNode): PageTree {
  const top = elementOf(root);
  const waiting = [{ node: root, next: 0, into: top, depth: 0 }];
  while (waiting.length) {
    const at = waiting.at(-1)!;
    const child = at.node.childNodes[at.next];
    at.next += 1;
    if (!child) {
      waiting.pop();
    } else if (child.nodeType === TEXT) {
      const text = tidyText(child.textContent ?? "");
      if (text) at.into.items.push(text);
    } else if (child.nodeType === ELEMENT && !SKIPPED_TAGS.has(child.nodeName.toLowerCase())) {
      const into = elementOf(child);
      at.into.items.push(into);
      if (at.depth < MAX_TREE_DEPTH)
        waiting.push({ node: child, next: 0, into, depth: at.depth + 1 });
    }
  }
  return top;
}

// ---- The page as one text, where every element knows its own stretch ----

export interface Block {
  tag: string;
  cls: string;
  href: string | null;
  src: string | null;
  alt: string;
  parent: Block | null;
  kids: Block[];
  parts: (Block | string)[];
  start: number;
  end: number;
  // The column heading above this cell, and the unit it gives a bare number.
  name: string | null;
  unit: string;
  left: boolean;
}

export interface Doc {
  text: string;
  root: Block;
  // In reading order, without the parts left out.
  blocks: Block[];
}

const INLINE_TAGS = new Set(
  "a abbr b big bdi em font i ins label mark small span strong sub sup u data time".split(" "),
);
const OLD_PRICE_TAGS = new Set(["del", "s", "strike"]);

function blockOf(page: PageTree, parent: Block | null): Block {
  return {
    tag: page.tag.toLowerCase(),
    cls: tidyClasses(page.cls),
    href: page.href,
    src: page.src ?? null,
    alt: page.alt ?? "",
    parent,
    kids: [],
    parts: [],
    start: 0,
    end: 0,
    name: null,
    unit: "",
    left: false,
  };
}

function blocksOf(page: PageTree): Block {
  const root = blockOf(page, null);
  const waiting = [{ page, next: 0, into: root, depth: 0 }];
  while (waiting.length) {
    const at = waiting.at(-1)!;
    const item = at.page.items[at.next];
    at.next += 1;
    if (item === undefined) {
      waiting.pop();
    } else if (typeof item === "string") {
      at.into.parts.push(normalize(item));
    } else if (item.tag !== "head" && !SKIPPED_TAGS.has(item.tag.toLowerCase())) {
      const deep = at.depth >= MAX_BLOCK_DEPTH;
      const into = deep ? at.into : blockOf(item, at.into);
      if (!deep) {
        at.into.parts.push(into);
        at.into.kids.push(into);
      }
      waiting.push({ page: item, next: 0, into, depth: deep ? at.depth : at.depth + 1 });
    }
  }
  return root;
}

function inOrder(root: Block): Block[] {
  const all: Block[] = [];
  const waiting = [root];
  while (waiting.length) {
    const block = waiting.pop()!;
    if (block.left) continue;
    all.push(block);
    for (let i = block.kids.length - 1; i >= 0; i -= 1) waiting.push(block.kids[i]!);
  }
  return all;
}

// The start of an element's text; longer than the limit means "more than that".
function opening(block: Block, limit: number): string {
  let text = "";
  const waiting: (Block | string)[] = [block];
  for (let seen = 0; waiting.length && text.length <= limit && seen < limit * 4; seen += 1) {
    const part = waiting.pop()!;
    if (typeof part === "string") text += text ? part : part.trimStart();
    else {
      if (text && !text.endsWith(" ") && !INLINE_TAGS.has(part.tag)) text += " ";
      for (let i = part.parts.length - 1; i >= 0; i -= 1) waiting.push(part.parts[i]!);
    }
  }
  return waiting.length && text.length <= limit ? text.padEnd(limit + 1) : text.trim();
}

// ---- Leaving out lists of other homes ----

const OTHER_HOMES =
  /周辺の|近隣|近くの|似た|類似|関連(?:する)?(?:物件|のお?部屋)|最近(?:見た|チェック)|閲覧履歴|チェックした|こちらもおすすめ|見た人|(?:他|ほか)の(?:物件|建物|シェアハウス)|\b(?:nearby|similar|related|recently viewed|also (?:like|viewed)|other (?:homes|houses|properties|listings|buildings)|more (?:homes|houses|properties|listings))\b/iu;
const NOT_A_HEADING =
  /見る|探す|検索|一覧へ|順|この(?:建物|物件|ハウス)の|同じ建物|施設|環境|スポット|駅|\b(?:in this|station|view|search|see)\b/iu;
const HEADING = /^h[1-6]$/;

function isOtherHomes(block: Block): boolean {
  if (block.tag === "h1" || block.tag === "a" || block.tag === "li" || block.tag === "button")
    return false;
  const limit = HEADING.test(block.tag) ? 50 : 30;
  const text = opening(block, limit);
  return (
    text.length <= limit && OTHER_HOMES.test(text) && !NOT_A_HEADING.test(text) && !hasYen(text)
  );
}

const isEmpty = (part: Block | string): boolean =>
  typeof part === "string" ? !part.trim() : !part.src && !opening(part, 1).trim();

const firstPart = (block: Block): Block | string | undefined =>
  block.parts.find((part) => !isEmpty(part));

function leadingHeading(block: Block): Block | null {
  let at: Block | string | undefined = block;
  for (let level = 0; level < 5 && typeof at === "object"; level += 1) {
    if (HEADING.test(at.tag)) return at;
    at = firstPart(at);
  }
  return null;
}

const levelOf = (heading: Block): number =>
  HEADING.test(heading.tag) ? Number(heading.tag[1]) : 2;

// A new section ends the list of other homes. The headings of that list's own cards do not.
function startsSection(block: Block, siblings: readonly Block[], level: number): boolean {
  const heading = leadingHeading(block);
  if (!heading || levelOf(heading) > level || isOtherHomes(heading)) return false;
  if (heading === block) return true;
  const alike = (blocks: readonly Block[], like: Block): boolean =>
    blocks.filter((b) => b.tag === like.tag && b.cls === like.cls && leadingHeading(b)).length > 1;
  const isCard = block.cls !== "" && alike(siblings, block);
  const holdsCards = block.kids.some((kid) => kid.tag !== heading.tag && alike(block.kids, kid));
  return !isCard && !holdsCards;
}

function leaveOutOtherHomes(blocks: readonly Block[]): void {
  const gone = (block: Block): boolean => {
    for (let at: Block | null = block; at; at = at.parent) if (at.left) return true;
    return false;
  };
  for (const heading of blocks) {
    if (!isOtherHomes(heading) || gone(heading)) continue;
    const level = levelOf(heading);
    let whole = heading;
    for (let step = 0; step < 3 && whole.parent; step += 1) {
      const parent: Block = whole.parent;
      const later = parent.kids.slice(parent.kids.indexOf(whole) + 1);
      if (
        firstPart(parent) !== whole ||
        !parent.parent ||
        later.some((b) => startsSection(b, later, level))
      )
        break;
      whole = parent;
    }
    whole.left = true;
    if (opening(whole, 60).length > 60 || !whole.parent) continue;
    const later = whole.parent.kids.slice(whole.parent.kids.indexOf(whole) + 1);
    for (const next of later) {
      if (startsSection(next, later, level)) break;
      next.left = true;
    }
  }
}

// ---- Column names from a header row ----

const MAX_CELLS = 30;
const cellText = (block: Block): string => opening(block, 80);

function columnNames(block: Block): string[] | null {
  const { kids } = block;
  if (kids.length < 2 || kids.length > MAX_CELLS) return null;
  if (block.parts.some((part) => typeof part === "string" && part.trim())) return null;
  const names = kids.map((kid) => opening(kid, 30));
  // A heading names a column; a number means the cell is already a value.
  if (names.some((name) => name.length > 30 || /\d/.test(name.replace(UNIT_NOTE, "")))) return null;
  const filled = names.filter(Boolean);
  const known = filled.filter(isColumnName);
  const hasRent = names.some((name) => /rent|monthly/.test(moneyNames(name).join()));
  return hasRent && known.length >= 2 && known.length >= filled.length * 0.6 ? names : null;
}

const BARE_NUMBER = /^\d{1,3}(?:,\d{3})+$|^\d+(?:\.\d+)?$/;
const UNIT_NOTE = /[([]?\s*(万円|円|¥|ヶ月|か月|カ月|m2|平米)\s*[)\]]?\s*$/u;

function unitFor(name: string, value: string): string {
  if (!BARE_NUMBER.test(value)) return "";
  const stated = UNIT_NOTE.exec(name)?.[1];
  const isMoney = moneyNames(name).length > 0;
  if (stated && /[([]/.test(name)) return stated === "¥" ? "円" : stated;
  return isMoney && /^\d{1,3},\d{3}$|^\d{5,6}$/.test(value) ? "円" : "";
}

const SIZE_OR_LAYOUT_NAME = /間取|面積|広さ|\b(?:layout|size)\b/iu;
const SIZE_OR_LAYOUT =
  /m\s?2|平米|畳|帖|[1-9]\s?S?(?:LDK|DK|LK|K|R)|ワンルーム|studio|tatami|sq|^[\d.~\s-]+$/iu;
const MONEY_VALUE =
  /^$|円|万|¥|yen|jpy|月|month|なし|無|込|不要|実費|相談|別途|none|free|^[-ー\s/]+$|^\d/iu;

// Names fit a row when the rent column holds money and no amount lands under another kind of name.
function fits(names: readonly string[], cells: readonly string[]): boolean {
  return cells.every((cell, i) => {
    const name = names[i] ?? "";
    const kinds = moneyNames(name);
    const yen = hasYen(cell + unitFor(name, cell));
    if (kinds.includes("rent") || kinds.includes("monthly")) return yen;
    if (kinds.length) return MONEY_VALUE.test(cell);
    if (!cell || !SIZE_OR_LAYOUT_NAME.test(name)) return !yen || moneyNames(cell).length > 0;
    return !yen && SIZE_OR_LAYOUT.test(cell);
  });
}

const ONLY_MONEY = /^(?:[\d.,¥万円\s/()~-]|なし|無|jpy|yen)+$/iu;

const hasRentName = (names: readonly string[]): boolean =>
  names.some((name) => /rent|monthly/.test(moneyNames(name).join()));

function nameCells(cells: readonly Block[], names: readonly string[]): void {
  cells.forEach((cell, i) => {
    const name = names[i] ?? "";
    cell.name = name.replace(UNIT_NOTE, "").replace(/\d/g, "").trim();
    cell.unit = unitFor(name, cellText(cell));
  });
}

function nameRow(row: Block, names: readonly string[]): boolean {
  const texts = row.kids.map(cellText);
  const missing = names.length - row.kids.length;
  if (missing === 0 && fits(names, texts)) {
    nameCells(row.kids, names);
    return true;
  }
  // A cell that spans several rows is written only in the first, so later rows are short on the left.
  const right = names.slice(missing);
  const left = names.slice(0, row.kids.length);
  if (missing > 0 && missing <= 3 && hasRentName(right) && fits(right, texts)) {
    if (hasRentName(left) && fits(left, texts)) return false;
    nameCells(row.kids, right);
    return true;
  }
  const money = names.filter((name) => moneyNames(name).length > 0);
  const amounts = row.kids.filter((_, i) => hasYen(texts[i]!));
  const unnamed = amounts.every((cell) => ONLY_MONEY.test(cellText(cell)));
  const sameCount = missing !== 0 && amounts.length === money.length && amounts.length > 1;
  if (!sameCount || !unnamed) return false;
  nameCells(amounts, money);
  return true;
}

function nameRowsAfter(
  header: Block,
  names: readonly string[],
  isHeader: ReadonlySet<Block>,
): boolean {
  let named = false;
  let anchor = header;
  for (let level = 0; level < 3 && anchor.parent; level += 1) {
    const siblings = anchor.parent.kids;
    const waiting = siblings
      .slice(siblings.indexOf(anchor) + 1)
      .map((block) => ({ block, depth: 0 }))
      .reverse();
    while (waiting.length) {
      const { block, depth } = waiting.pop()!;
      if (isHeader.has(block)) return named;
      const done = block.kids.some((kid) => kid.name !== null);
      if (!done && block.kids.length > 1 && nameRow(block, names)) named = true;
      else if (!done && depth < 3)
        for (let i = block.kids.length - 1; i >= 0; i -= 1)
          waiting.push({ block: block.kids[i]!, depth: depth + 1 });
    }
    anchor = anchor.parent;
  }
  return named;
}

function nameColumns(blocks: readonly Block[]): void {
  const headers = new Map<Block, string[]>();
  for (const block of blocks) {
    const names = columnNames(block);
    if (names) headers.set(block, names);
  }
  const isHeader = new Set(headers.keys());
  for (const [header, names] of headers)
    if (nameRowsAfter(header, names, isHeader)) header.left = true;
}

// ---- Writing the text ----

function writeText(root: Block): string {
  const written: string[] = [];
  let length = 0;
  const write = (text: string): void => {
    written.push(text);
    length += text.length;
  };
  const edge = (block: Block): string => (INLINE_TAGS.has(block.tag) ? INLINE : "\n");
  const enter = (block: Block): void => {
    write(edge(block));
    block.start = length;
    const names = (block.tag === "th" || block.tag === "dt") && !hasYen(cellText(block));
    if (block.name !== null) write(`\n${CELL}${block.name}: `);
    else if (names) write(CELL);
  };
  const waiting = [{ block: root, next: 0 }];
  enter(root);
  while (waiting.length) {
    const at = waiting.at(-1)!;
    const part = at.block.parts[at.next];
    at.next += 1;
    if (part === undefined) {
      if (at.block.unit) write(at.block.unit);
      at.block.end = length;
      write(edge(at.block));
      waiting.pop();
    } else if (typeof part === "string") {
      write(part);
    } else if (!part.left) {
      enter(part);
      waiting.push({ block: part, next: 0 });
    }
  }
  return written.join("");
}

export function docOf(page: PageTree): Doc {
  const root = blocksOf(page);
  const all = inOrder(root);
  for (const block of all) if (OLD_PRICE_TAGS.has(block.tag)) block.left = true;
  leaveOutOtherHomes(all);
  nameColumns(inOrder(root));
  const text = writeText(root);
  return { text, root, blocks: inOrder(root) };
}
