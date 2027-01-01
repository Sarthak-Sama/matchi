import type { HomeCard, HomeWaiting } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { yen } from "../../lib/format";
import { placeLine } from "../../lib/homes";
import { WatchButton } from "./WatchButton";

const WHY_WAIT: Record<HomeWaiting["reason"], string> = {
  full: "It’s full now.",
  more_rooms_needed: "It doesn’t have enough free rooms for all of you yet.",
};

// A guess about a room nobody has seen is never certain.
const beats = (p: number): string => (p > 0.95 ? "over 95%" : `${Math.round(p * 100)}%`);

function WaitingHome({ home, card }: { home: HomeWaiting; card: HomeCard }) {
  const [low, high] = home.rangeYen;
  const range = low === high ? "" : ` (${yen(low)} to ${yen(high)})`;
  return (
    <li className="py-3 text-[13.5px] leading-relaxed">
      <h4 className="text-base font-semibold">
        <JaText text={card.name} />
      </h4>
      <p className="text-ink-muted">
        <JaText text={placeLine(card)} />
      </p>
      <p className="tnum mt-1">
        {WHY_WAIT[home.reason]} Usually {yen(home.usualYen)} a month{range}.
      </p>
      <p className="tnum">
        {home.pBeatsTop !== null &&
          `If a room opens, it’s ${beats(home.pBeatsTop)} likely to suit you better than the best home I found today.`}
        {home.pOpens30Days !== null &&
          ` About ${Math.round(home.pOpens30Days * 100)}% likely to open within 30 days.`}
      </p>
      <a
        href={card.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1 font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
      >
        Open on {card.sourceName}
        <ExternalLinkIcon className="size-3" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
      <WatchButton card={card} />
    </li>
  );
}

export function WaitingList({
  waiting,
  cards,
}: {
  waiting: readonly HomeWaiting[];
  cards: Record<string, HomeCard>;
}) {
  const known = waiting.flatMap((home) => {
    const card = cards[home.houseId];
    return card ? [{ home, card }] : [];
  });
  if (known.length === 0) return null;
  return (
    <section aria-label="Worth waiting for" className="mt-8">
      <h3 className="text-xl font-semibold tracking-tight">Worth waiting for</h3>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {known.map(({ home, card }) => (
          <WaitingHome key={home.houseId} home={home} card={card} />
        ))}
      </ul>
    </section>
  );
}
