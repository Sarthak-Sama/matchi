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
    <div className="mt-12 border-t border-line pt-6">
      <p className="font-serif text-2xl">A little about your week first.</p>
      <ul className="my-5 space-y-4 text-sm text-ink-muted">
        {items.map(({ done, label }) => (
          <li key={label} className="flex gap-3">
            <span aria-hidden="true">{done ? "✓" : "□"}</span>
            {label}
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-ink-muted">
        Your shortlist appears here once I know these.
      </p>
      <button className={`${linkBtn} mt-3 min-h-11`} onClick={onDetails}>
        Fill in the basics
      </button>
    </div>
  );
}
