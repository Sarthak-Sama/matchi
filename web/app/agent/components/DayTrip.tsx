import { areaName } from "../lib/evidence";
import type { ShortlistItem } from "../lib/types";
import { Glyph } from "./JourneyArt";

export function DayTrip({
  area,
  disabled,
  onDraft,
}: {
  area: ShortlistItem;
  disabled: boolean;
  onDraft: (text: string) => void;
}) {
  const name = areaName(area);
  const prompts = [
    {
      time: "08:00",
      label: "Morning rush",
      icon: "case",
      text: `If I lived in ${name}, what would my weekday commute look like? What do you know about crowding?`,
    },
    {
      time: "18:30",
      label: "Dinner nearby",
      icon: "dinner",
      text: `Imagine I'm walking home hungry in ${name}. How easy is it to eat out or pick up groceries compared with my other matches?`,
    },
    {
      time: "23:45",
      label: "Last train",
      icon: "moon",
      text: `I’m out late. What do you know about getting back to ${name} at night, and what should I check myself?`,
    },
  ] as const;
  return (
    <section aria-label={`A day in ${name}`}>
      <h3 className="text-xl font-semibold tracking-tight">A day in {name}</h3>
      <p className="mt-1 text-sm text-ink-muted">
        {disabled
          ? "Finish your message to try a different question."
          : "Pick a moment. You can edit the question before sending."}
      </p>
      <div className="relative mt-4 grid grid-cols-3 gap-2 before:absolute before:inset-x-[16%] before:top-5 before:h-1 before:bg-moss">
        {prompts.map(({ time, label, icon, text }) => (
          <button
            key={time}
            disabled={disabled}
            className="group relative flex min-h-11 flex-col items-center gap-1 rounded-xl text-sm font-medium disabled:opacity-60"
            onClick={() => onDraft(text)}
          >
            <span className="mb-1 grid size-11 place-items-center rounded-full border-[3px] border-moss bg-paper-soft text-moss transition-[background-color,color,transform] group-enabled:group-hover:bg-moss group-enabled:group-hover:text-paper motion-safe:group-active:scale-95">
              <Glyph name={icon} />
            </span>
            <span className="font-mono text-xs text-vermilion-deep">{time}</span>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
