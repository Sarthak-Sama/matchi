import { areaName } from "../lib/evidence";
import type { ShortlistItem } from "../lib/types";
import Image from "next/image";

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
      src: "/crossing.webp",
      text: `If I lived in ${name}, what would my weekday commute look like? What do you know about crowding?`,
    },
    {
      time: "18:30",
      label: "Dinner nearby",
      src: "/walk/4.webp",
      text: `Imagine I'm walking home hungry in ${name}. How easy is it to eat out or pick up groceries compared with my other matches?`,
    },
    {
      time: "23:45",
      label: "Last train",
      src: "/lane-night.webp",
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
      <div className="relative mt-4 grid grid-cols-3 gap-2">
        {prompts.map(({ time, label, src, text }) => (
          <button
            key={time}
            disabled={disabled}
            className="group relative flex min-w-0 flex-col items-start gap-1 overflow-hidden rounded-xl bg-paper-soft pb-3 text-left text-sm font-semibold transition-[background-color,transform] duration-150 enabled:hover:bg-sage motion-safe:enabled:hover:-translate-y-0.5 motion-safe:enabled:active:scale-[.97] disabled:opacity-60"
            onClick={() => onDraft(text)}
          >
            <span className="relative mb-1 h-[clamp(64px,11dvh,112px)] w-full overflow-hidden">
              <Image
                src={src}
                fill
                unoptimized
                alt=""
                className="object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-enabled:group-hover:scale-[1.03]"
              />
            </span>
            <span className="px-2 font-mono text-xs text-vermilion-deep sm:px-3">{time}</span>
            <span className="px-2 sm:px-3">{label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
