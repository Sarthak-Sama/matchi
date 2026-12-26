import type { PageTree } from "../contracts/hunt.js";

export function pageTreeFromHtml(html: string): PageTree {
  void html;
  return { tag: "html", cls: "", href: null, items: [] };
}
