import type { ShortlistItem } from "./types";

export interface ShortlistRow {
  item: ShortlistItem;
  /** Position in the shortlist; -1 for a pinned area that has since left it. */
  rank: number;
}

export function deriveShortlistRows({
  shortlist,
  pinned,
  hiddenIds,
  compared,
}: {
  shortlist: readonly ShortlistItem[];
  pinned: readonly ShortlistItem[];
  hiddenIds: readonly string[];
  compared: readonly string[];
}) {
  // A pinned area shows its live card while it is still on the shortlist, else its snapshot.
  const pinnedRows: ShortlistRow[] = pinned.map((snapshot) => {
    const rank = shortlist.findIndex((s) => s.localityId === snapshot.localityId);
    return { item: shortlist[rank] ?? snapshot, rank };
  });
  const pinnedIds = new Set(pinned.map((p) => p.localityId));
  const rest: ShortlistRow[] = shortlist
    .map((item, rank) => ({ item, rank }))
    .filter(({ item }) => !hiddenIds.includes(item.localityId) && !pinnedIds.has(item.localityId));
  const hiddenOnList = hiddenIds.filter((id) => shortlist.some((s) => s.localityId === id));
  const comparing = [...shortlist, ...pinned].filter(
    (s, i, all) =>
      compared.includes(s.localityId) && all.findIndex((o) => o.localityId === s.localityId) === i,
  );
  return { pinnedRows, pinnedIds, rest, hiddenOnList, comparing };
}
