import type { HomeCard, HomeRanked, HomesView } from "@tokyo/shared";
import { JaText } from "../../../components/JaText";
import { moneyLines, placeLine } from "../../lib/homes";
import { linkBtn } from "../ui";

/** The picks, in the conversation on a phone. */
export function HomesSummary({
  homes,
  onOpen,
  onSeeAll,
}: {
  homes: HomesView;
  onOpen: (home: HomeRanked, card: HomeCard) => void;
  onSeeAll: () => void;
}) {
  const { shortlist, total } = homes.recommendation;
  if (shortlist.length === 0) return null;
  return (
    <section aria-label="My picks" className="rounded-2xl bg-paper-soft p-4 lg:hidden">
      <ol className="tnum divide-y divide-line">
        {shortlist.map((home, i) => {
          const card = homes.cards[home.houseId];
          if (!card) return null;
          return (
            <li key={home.houseId}>
              <button
                className="flex min-h-11 w-full items-baseline gap-3 py-2 text-left"
                onClick={() => onOpen(home, card)}
              >
                <span className="w-4 text-xs text-ink-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    <JaText text={card.name} />
                  </span>
                  <span className="block truncate text-xs text-ink-muted">
                    <JaText text={placeLine(card)} />
                  </span>
                </span>
                <span className="text-sm font-semibold">
                  {moneyLines(home.stay).monthly}
                  <span className="block text-xs font-normal text-ink-muted">a month</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <button className={`${linkBtn} mt-2 min-h-11`} onClick={onSeeAll}>
        See all {total.toLocaleString("en-US")}
      </button>
    </section>
  );
}
