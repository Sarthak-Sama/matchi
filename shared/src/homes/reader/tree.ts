import type { PageTree } from "../../contracts/hunt.js";

// The few parts of a browser's node the reader needs, so shared code has no DOM types.
export interface DomNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomNode>;
  getAttribute?(name: string): string | null;
}

export function pageTreeFromDom(root: DomNode): PageTree {
  return { tag: root.nodeName.toLowerCase(), cls: "", href: null, items: [] };
}
