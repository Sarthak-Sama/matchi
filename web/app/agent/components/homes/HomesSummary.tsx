import type { HomeCard, HomeRanked, HomesView } from "@tokyo/shared";
import { JaText } from "../../../components/JaText";
import { moneyLines, placeLine } from "../../lib/homes";
import type { Profile } from "../../lib/types";
import type { HomeActions } from "../../lib/useHomes";
import { linkBtn } from "../ui";
import { LookStatus } from "./Doors";
import { HomeTags, OverBudget } from "./HomeCard";
import { OrderChanged } from "./HomesNotice";

/** The picks, in the conversation on a phone, where the list itself is closed most of the time. */
export function HomesSummary({
  homes,
  profile,
  actions,
  orderChanged,
  disabled,
  onOpen,
  onSeeAll,
}: {
  homes: HomesView;
  profile: Profile;
  actions: HomeActions;
  orderChanged: boolean;
  disabled: boolean;
  onOpen: (home: HomeRanked, card: HomeCard) => void;
  onSeeAll: () => void;
}) {
  const { shortlist, total } = homes.recommendation;
  const { look, newHomes, fitting, readMore } = actions.updates;
  if (shortlist.length === 0 && !orderChanged) return null;
  return (
    <section aria-label="My picks" className="space-y-3 rounded-2xl bg-paper-soft p-4 lg:hidden">
      <LookStatus look={look} fitting={fitting} onReadMore={readMore} />
      {orderChanged && (
        <OrderChanged
          newHomes={newHomes}
          disabled={disabled}
          onUpdate={() => void actions.updateOrder()}
        />
      )}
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
                  {card.status === "just_closed" && (
                    <span className="mt-1 block">
                      <HomeTags card={card} opensOn={null} />
                    </span>
                  )}
                </span>
                <span className="tnum shrink-0 text-right text-sm font-semibold">
                  {moneyLines(home.stay).monthly}
                  <span className="block text-xs font-normal text-ink-muted">
                    {moneyLines(home.stay).per}
                  </span>
                  <OverBudget home={home} context={{ profile }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <button className={`${linkBtn} min-h-11`} onClick={onSeeAll}>
        See all {total.toLocaleString("en-US")}
      </button>
    </section>
  );
}
