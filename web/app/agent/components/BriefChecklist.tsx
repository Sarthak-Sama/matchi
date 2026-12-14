import { Rooftops } from "../../components/Scene";
import type { Profile } from "../lib/types";
import { linkBtn } from "./ui";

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
      <Rooftops train />
      <p className="mt-6 font-serif text-2xl">Let’s build your shortlist.</p>
      <ul className="my-5 space-y-4 text-sm text-ink-muted">
        {items.map(({ done, label }, index) => (
          <li key={label} className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className={`grid size-8 place-items-center rounded-full border font-mono text-xs transition-colors ${done ? "bg-moss text-paper" : "border-line-strong text-vermilion-deep"}`}
            >
              {done ? "✓" : "0" + (index + 1)}
            </span>
            <span className="sr-only">{done ? "Complete" : "Still needed"}</span>
            {label}
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-ink-muted">
        Share these details in chat or enter them below.
      </p>
      <button className={`${linkBtn} mt-3 min-h-11`} onClick={onDetails}>
        Fill in the basics
      </button>
    </div>
  );
}
