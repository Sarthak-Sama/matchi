import { Glyph } from "./JourneyArt";
import type { QuickChoice } from "../lib/reply";
import { JaText } from "../../components/JaText";

const CARD =
  "group relative min-w-0 rounded-2xl border p-4 text-left motion-safe:enabled:hover:-translate-y-0.5 motion-safe:enabled:active:scale-[.97] transition-[transform,border-color,background-color] motion-reduce:transition-none enabled:hover:border-moss enabled:hover:bg-sage/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vermilion-deep disabled:cursor-default";
const CARD_CHOSEN = "border-moss bg-sage/50";
const CARD_IDLE = "border-line bg-paper-soft";
const BADGE = "flex size-7 rounded-full shrink-0 items-center justify-center border text-[13px]";
const BADGE_CHOSEN = "border-moss bg-moss text-paper-soft";
const BADGE_IDLE =
  "border-line text-moss group-enabled:group-hover:border-moss group-enabled:group-hover:bg-moss group-enabled:group-hover:text-paper-soft";

function ChoiceCard({
  card,
  chosen,
  disabled,
  onChoose,
}: {
  card: QuickChoice;
  chosen: boolean;
  disabled: boolean;
  onChoose?: (message: string) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={chosen}
      onClick={() => onChoose?.(card.message)}
      className={`${CARD} ${chosen ? CARD_CHOSEN : CARD_IDLE}`}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block font-semibold tracking-tight text-[20px] leading-[1.2] text-ink">
            <JaText text={card.title ?? card.label} />
          </span>
          {card.sublabel && (
            <span className="mt-1 block text-xs leading-snug text-ink-muted">
              <JaText text={card.sublabel} />
            </span>
          )}
        </span>
        <span aria-hidden className={`${BADGE} ${chosen ? BADGE_CHOSEN : BADGE_IDLE}`}>
          <Glyph name={chosen ? "check" : "next"} className="size-4" />
        </span>
      </span>
      <span className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-dashed border-line-strong pt-2.5">
        {card.metrics.map((metric) => (
          <span key={metric.label} className="min-w-0">
            <span className="block text-xs leading-snug text-ink-muted">{metric.label}</span>
            <span className="tnum mt-0.5 block text-[14px] leading-snug font-medium text-ink">
              {metric.value}
            </span>
          </span>
        ))}
      </span>
      {chosen && <span className="mt-2 block text-xs font-medium text-moss">Your choice</span>}
    </button>
  );
}

export function ChoiceCards({
  cards,
  selected,
  inactive,
  disabled,
  onChoose,
}: {
  cards: QuickChoice[];
  selected?: string;
  inactive?: boolean;
  disabled?: boolean;
  onChoose?: (message: string) => void;
}) {
  return (
    <section aria-label="Choose an area" className="border-t border-line pt-3">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-serif text-[19px] leading-tight text-ink">Which feels like you?</h3>
        <span className="text-xs text-ink-muted">
          {inactive ? "Earlier options" : "Choose one to continue"}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 @min-[360px]:grid-cols-2">
        {cards.map((card) => (
          <ChoiceCard
            key={card.message}
            card={card}
            chosen={selected === card.message}
            disabled={!!disabled || !!inactive || !onChoose}
            onChoose={onChoose}
          />
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-muted">
        Rent is modelled from the housing survey, not a listing; travel times are one way.
        {!inactive && " Or tell me what you’d change below."}
      </p>
    </section>
  );
}
