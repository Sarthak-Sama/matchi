import type { HomeCard, HomeRanked } from "@tokyo/shared";
import { JaText } from "../../../components/JaText";
import {
  advertsLine,
  moneyLines,
  placeLine,
  plural,
  rowGateLine,
  rowMark,
  shortReason,
  verdictOn,
} from "../../lib/homes";
import { Commutes, HomeTags, OverBudget, type HomeContext } from "./HomeCard";
import { RowPhoto } from "./HomePhotos";

export function HomeRow({
  home,
  place,
  card,
  context,
  onOpen,
}: {
  home: HomeRanked;
  // Counted down this list, after the picks above it.
  place: number;
  card: HomeCard;
  context: HomeContext;
  onOpen: () => void;
}) {
  const money = moneyLines(home.stay);
  const verdict = verdictOn(context.evidence, home.houseId);
  const reason = rowGateLine(home, card, context.now) ?? shortReason(home, context.learning);
  const adverts = advertsLine(home);
  return (
    <button
      type="button"
      data-testid="home-row"
      onClick={onOpen}
      className="flex w-full gap-3 px-2 py-3 text-left"
    >
      <RowPhoto card={card} />
      <span className="min-w-0 flex-1 text-[13px] leading-snug">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 text-[15px] font-semibold wrap-anywhere">
            <span className="tnum mr-1.5 font-mono text-xs font-medium text-ink-muted">
              <span className="sr-only">Number </span>
              {place}
            </span>
            <JaText text={card.name} />
          </span>
          <span className="tnum shrink-0 text-right text-[15px] font-bold">
            {money.monthly}
            <span className="text-xs font-normal text-ink-muted"> {money.per}</span>
            <OverBudget home={home} context={context} />
          </span>
        </span>
        <span className="mt-0.5 flex items-baseline justify-between gap-3 text-ink-muted">
          <span className="min-w-0">
            <JaText text={placeLine(card)} />
            {context.anchors.length > 0 && (
              <span className="mt-0.5 block">
                <Commutes minutes={home.minutesByAnchor} anchors={context.anchors} />
              </span>
            )}
          </span>
          <span className="tnum shrink-0 text-right">
            {money.moveIn ? `${money.moveIn} to move in` : "Move-in cost not stated"}
            {money.moveInUnknown > 0 && (
              <span className="block text-brick">+ {money.moveInUnknown} unknown</span>
            )}
          </span>
        </span>
        {reason && <span className="mt-1 block">{reason}</span>}
        {adverts && <span className="mt-1 block text-ink-muted">{adverts}</span>}
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <HomeTags card={card} opensOn={home.opensOn} />
          <span className="rounded-md bg-sage px-1.5 py-0.5 text-moss">{rowMark(home, card)}</span>
          {home.similar > 0 && (
            <span className="text-ink-muted">
              {plural(home.similar, "similar home")} in this building
            </span>
          )}
          {verdict && (
            <span className="font-semibold">
              {verdict.type === "choose_home" ? "You’d ask about this" : "Not for you"}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
