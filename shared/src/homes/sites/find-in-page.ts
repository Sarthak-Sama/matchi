import type { PageTree, StationStop } from "../../contracts/hunt.js";

// Finding things in a page whose layout a site's own reader knows.

const matches = (node: PageTree, selector: string): boolean => {
  const [tag, ...classes] = selector.split(".");
  const own = node.cls.split(" ");
  return (!tag || node.tag === tag) && classes.every((cls) => own.includes(cls));
};

export const children = (node: PageTree): PageTree[] =>
  node.items.filter((item): item is PageTree => typeof item !== "string");

// Every element like "tr.row", "h1" or ".price", in reading order.
export function select(node: PageTree, selector: string): PageTree[] {
  return children(node).flatMap((child) => [
    ...(matches(child, selector) ? [child] : []),
    ...select(child, selector),
  ]);
}

const pieces = (node: PageTree): string[] =>
  node.items.flatMap((item) => (typeof item === "string" ? [item] : pieces(item)));

export const textOf = (node: PageTree | undefined): string =>
  node ? pieces(node).join(" ").replace(/\s+/g, " ").trim() : "";

export const textsOf = (node: PageTree, selector: string): string[] =>
  select(node, selector).map(textOf).filter(Boolean);

// A station listed once for each line through it keeps only its shortest walk.
export function oncePerStation(stops: readonly StationStop[]): StationStop[] {
  const walks = new Map<string, number>();
  for (const { station, walkMinutes } of stops)
    walks.set(station, Math.min(walkMinutes!, walks.get(station) ?? Infinity));
  return [...walks].map(([station, walkMinutes]) => ({ station, walkMinutes }));
}
