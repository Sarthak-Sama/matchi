import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";

import type { PageTree } from "../contracts/hunt.js";

const SKIPPED = new Set([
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
const MAX_CLASSES = 3;
// Far deeper than any real page, and shallow enough that walking the tree cannot overflow.
const MAX_DEPTH = 400;

export function tidyClasses(value: string): string {
  return value
    .split(/\s+/)
    .filter((name) => name && !STATE_CLASSES.has(name.toLowerCase()) && !/\d{3}/.test(name))
    .slice(0, MAX_CLASSES)
    .join(" ");
}

function attribute(node: Html.Element, name: string): string | null {
  return node.attrs.find((attr) => attr.name === name)?.value ?? null;
}

const isElement = (node: Html.Node): node is Html.Element => "tagName" in node;
const tidyText = (text: string): string => text.replace(/\s+/g, " ").trim();

// A picture that loads late keeps its real address in another attribute.
function imageAddress(node: Html.Element): string | undefined {
  const src = attribute(node, "src");
  if (src && !src.startsWith("data:")) return src;
  return (
    attribute(node, "data-src") ??
    attribute(node, "data-original") ??
    attribute(node, "data-lazy") ??
    undefined
  );
}

function toTree(node: Html.Element, depth: number): PageTree {
  const tree: PageTree = {
    tag: node.tagName,
    cls: tidyClasses(attribute(node, "class") ?? ""),
    href: attribute(node, "href"),
    items: [],
  };
  if (node.tagName === "img") {
    const src = imageAddress(node);
    const alt = attribute(node, "alt") || attribute(node, "title");
    if (src) tree.src = src;
    if (alt) tree.alt = tidyText(alt);
  }
  if (depth >= MAX_DEPTH) return tree;
  for (const child of node.childNodes) {
    if (isElement(child)) {
      if (!SKIPPED.has(child.tagName)) tree.items.push(toTree(child, depth + 1));
    } else if (child.nodeName === "#text") {
      const text = tidyText((child as Html.TextNode).value);
      if (text) tree.items.push(text);
    }
  }
  return tree;
}

export function pageTreeFromHtml(html: string): PageTree {
  const root = parse(html).childNodes.find(isElement);
  if (!root) return { tag: "html", cls: "", href: null, items: [] };
  return toTree(root, 0);
}

export interface PageHead {
  title: string;
  previewUrl: string | null;
  // The page asks search tools not to show its pictures.
  noImages: boolean;
}

export const forbidsImages = (rules: string): boolean =>
  /noimageindex|max-image-preview\s*:\s*none/i.test(rules);

export function pageHead(html: string): PageHead {
  const head: PageHead = { title: "", previewUrl: null, noImages: false };
  const visit = (node: Html.Node, depth: number): void => {
    if (isElement(node)) {
      if (SKIPPED.has(node.tagName) || depth > MAX_DEPTH) return;
      if (node.tagName === "title" && !head.title) {
        head.title = tidyText(node.childNodes.map((c) => ("value" in c ? c.value : "")).join(""));
      }
      if (node.tagName === "meta") readMeta(node, head);
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child, depth + 1);
  };
  visit(parse(html), 0);
  return head;
}

function readMeta(node: Html.Element, head: PageHead): void {
  const name = (attribute(node, "name") ?? attribute(node, "property") ?? "").toLowerCase();
  const content = attribute(node, "content") ?? "";
  if (name === "og:image" && content) head.previewUrl ??= content;
  if ((name === "robots" || name === "matchibot") && forbidsImages(content)) head.noImages = true;
}
