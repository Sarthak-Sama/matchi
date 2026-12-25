import { Rooftops } from "../../components/Scene";
import type { Profile } from "../lib/types";
import { btnPrimary } from "./ui";

export function BriefChecklist({
  profile,
  onDetails,
}: {
  profile: Profile | undefined;
  onDetails: () => void;
}) {
  const items = [
    { done: !!profile?.anchors.length, label: "Where you need to be" },
    { done: !!(profile?.budget || profile?.commuteCap), label: "A budget or commute limit" },
    { done: !!profile?.layout, label: "Your layout" },
  ];
  return (
    <div className="mt-6">
      <div className="[&>div]:aspect-[1.75]">
        <Rooftops />
      </div>
      <p className="mt-6 font-serif text-2xl">What I’ll need from you</p>
      <ul className="my-4 divide-y divide-line text-sm text-ink-muted">
        {items.map(({ done, label }, index) => (
          <li key={label} className="flex items-center gap-3 py-3">
            <span
              aria-hidden="true"
              className={`grid size-8 place-items-center rounded-full border font-mono text-xs transition-colors ${done ? "bg-moss text-paper" : "bg-paper-soft border-line text-vermilion-deep"}`}
            >
              {done ? "✓" : "0" + (index + 1)}
            </span>
            <span className="sr-only">{done ? "Complete" : "Still needed"}</span>
            {label}
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-ink-muted">
        Tell me in chat, one detail at a time. You can change any answer later.
      </p>
      <button className={`${btnPrimary} mt-4 px-5`} onClick={onDetails}>
        Fill in the basics
      </button>
    </div>
  );
}
