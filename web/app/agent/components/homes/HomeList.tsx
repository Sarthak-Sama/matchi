"use client";
import { useEffect, useRef } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { HomeCard, HomeRanked, Wish } from "@tokyo/shared";
import { HOMES_PER_PAGE, SORT_LABELS, lowerFirst, plural } from "../../lib/homes";
import type { HomeListState } from "../../lib/useHomes";
import { btn, linkBtn } from "../ui";
import type { HomeContext } from "./HomeCard";
import { HomeRow } from "./HomeRow";
import { ListControls } from "./ListControls";

export const REORDER = { duration: 0.25, ease: [0.22, 0.61, 0.36, 1] } as const;

function heading(list: HomeListState, hasPicks: boolean): string {
  if (list.plain) {
    const more = hasPicks ? "more " : "";
    return list.total === 1
      ? `1 ${more}home fits`
      : `${list.total.toLocaleString("en-US")} ${more}homes fit`;
  }
  if (list.pending) return "Sorting…";
  const sorted = list.sort === "best" ? "" : `, by ${lowerFirst(SORT_LABELS[list.sort])}`;
  const noun =
    list.kind === "houses" ? "house" : list.kind === "share_houses" ? "share house" : "home";
  return `${plural(list.total, noun)}${sorted}`;
}

function MoreButton({
  list,
  disabled,
  onUpdateOrder,
}: {
  list: HomeListState;
  disabled: boolean;
  onUpdateOrder: () => void;
}) {
  const left = list.total - list.rows.length;
  if (list.error)
    return (
      <div role="alert" className="mt-4 border-l-2 border-brick pl-3 text-sm">
        <p>I couldn’t load more homes. {list.error}</p>
        <button className={`${btn} mt-2`} onClick={list.retry}>
          Try again
        </button>
      </div>
    );
  if (list.loading)
    return <div role="status" aria-label="Loading more homes" className="skeleton mt-3 h-24" />;
  if (left <= 0) return null;
  if (list.blocked)
    return (
      <p className="mt-4 text-sm">
        Order changed.{" "}
        <button
          className="min-h-11 font-semibold underline underline-offset-4"
          disabled={disabled}
          onClick={onUpdateOrder}
        >
          Update list
        </button>{" "}
        to see more.
      </p>
    );
  return (
    <button className={`${btn} mt-4 w-full`} onClick={list.showMore}>
      Show {Math.min(HOMES_PER_PAGE, left)} more
    </button>
  );
}

// Keyboard focus moves to the first home that was not there before.
function useFocusOnNewRows(count: number, order: string) {
  const listRef = useRef<HTMLUListElement>(null);
  const before = useRef({ count, order });
  useEffect(() => {
    const old = before.current;
    before.current = { count, order };
    if (old.order !== order || old.count % HOMES_PER_PAGE !== 0 || count <= old.count) return;
    if (old.count === 0) return;
    listRef.current?.children[old.count]?.querySelector("button")?.focus({ preventScroll: true });
  }, [count, order]);
  return listRef;
}

export function HomeList({
  list,
  picks,
  wishes,
  context,
  activeId,
  onActive,
  onOpen,
  onUpdateOrder,
}: {
  list: HomeListState;
  // How many picks stand above the list.
  picks: number;
  wishes: readonly Wish[];
  context: HomeContext;
  activeId: string | null;
  onActive: (houseId: string | null) => void;
  onOpen: (home: HomeRanked, card: HomeCard) => void;
  onUpdateOrder: () => void;
}) {
  const reduced = useReducedMotion();
  const listRef = useFocusOnNewRows(
    list.rows.length,
    `${list.sort}/${list.only.join(",")}/${list.kind ?? ""}`,
  );
  if (list.plain && list.total <= 0) return null;
  return (
    <section aria-label="Every other home that fits" className="mt-8">
      <h3 className="tnum text-xl font-semibold tracking-tight" aria-live="polite">
        {heading(list, picks > 0)}
      </h3>
      <div className="mt-3">
        <ListControls list={list} wishes={wishes} />
      </div>
      {!list.pending && list.rows.length === 0 && list.only.length === 0 && (
        <p className="mt-4 text-sm">
          No {list.kind === "share_houses" ? "share houses" : "houses"} fit what you’ve told me.
        </p>
      )}
      {!list.pending && list.rows.length === 0 && list.only.length > 0 && (
        <div className="mt-4 text-sm">
          <p>None of the homes that fit has all of that stated.</p>
          <button className={`${linkBtn} min-h-11`} onClick={list.clearOnly}>
            Clear the filters
          </button>
        </div>
      )}
      <LayoutGroup>
        <ul
          ref={listRef}
          aria-busy={list.pending}
          className={`mt-4 divide-y divide-line border-y border-line empty:hidden ${list.pending ? "opacity-60" : ""}`}
        >
          {list.rows.map((home, i) => {
            const card = list.cards[home.houseId];
            if (!card) return null;
            return (
              <motion.li
                key={home.houseId}
                data-home={home.houseId}
                layout={reduced ? false : "position"}
                transition={REORDER}
                onMouseEnter={() => onActive(home.houseId)}
                onMouseLeave={() => onActive(null)}
                onFocus={() => onActive(home.houseId)}
                onBlur={() => onActive(null)}
                className={`scroll-mt-72 ${activeId === home.houseId ? "bg-sage shadow-[inset_3px_0_0_var(--color-vermilion)]" : ""}`}
              >
                <HomeRow
                  home={home}
                  place={(list.plain ? picks : 0) + i + 1}
                  card={card}
                  context={context}
                  onOpen={() => onOpen(home, card)}
                />
              </motion.li>
            );
          })}
        </ul>
      </LayoutGroup>
      <MoreButton list={list} disabled={context.disabled} onUpdateOrder={onUpdateOrder} />
    </section>
  );
}
