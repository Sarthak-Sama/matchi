import Image from "next/image";
import { useEffect, useRef } from "react";

const places = [
  ["Groceries", "I’d like a grocery store within walking distance."],
  ["Parks", "I’d love to live near a park."],
  ["Quiet streets", "I want a quiet street away from traffic."],
  ["Restaurants", "I like having lots of places to eat nearby."],
  ["Late dinners", "I need places to eat after 11 pm."],
  ["Konbini", "I’d like a convenience store close to home."],
  ["Food variety", "I’d love a mix of cuisines nearby."],
  ["Pharmacies", "I’d like a pharmacy near home."],
] as const;

export function NearbyPicker({ onPick }: { onPick: (sentence: string) => void }) {
  const root = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (root.current?.open && !root.current.contains(e.target as Node)) root.current.open = false;
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  return (
    <details
      ref={root}
      className="group/places"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        title="Add a neighborhood preference"
        aria-label="Add a neighborhood preference"
        className="grid size-11 cursor-pointer list-none place-items-center rounded-full bg-sage text-moss transition-colors hover:bg-sage-deep [&::-webkit-details-marker]:hidden"
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-5 motion-safe:transition-transform group-open/places:rotate-45"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M12 4v16M4 12h16" />
        </svg>
      </summary>
      <div className="absolute bottom-full left-0 z-20 mb-3 max-h-[55dvh] w-[min(28rem,100vw-2.5rem)] overflow-y-auto rounded-2xl bg-paper-soft p-4 shadow-[0_8px_40px_#031e3538] motion-safe:animate-[arrive_.18s_var(--ease-rail)]">
        <p className="font-serif text-2xl">Around the corner</p>
        <p className="mb-3 text-sm text-ink-muted">Pick a detail to add to your message.</p>
        <div className="grid grid-cols-2 gap-2">
          {places.map(([label, sentence], i) => (
            <button
              key={label}
              type="button"
              className="group flex min-h-12 items-center gap-2 rounded-xl bg-paper pr-1 max-[350px]:text-xs text-left text-[13px] font-medium transition-colors hover:bg-sage motion-safe:active:scale-[.98]"
              onClick={() => {
                if (root.current) root.current.open = false;
                onPick(sentence);
              }}
            >
              <span className="relative size-12 max-[350px]:size-9 shrink-0 overflow-hidden rounded-xl">
                <Image
                  fill
                  unoptimized
                  alt=""
                  src={`/walk/${i + 1}.webp`}
                  className="object-cover motion-safe:transition-transform motion-safe:group-hover:scale-[1.03]"
                />
              </span>
              {label}
            </button>
          ))}
        </div>
      </div>
    </details>
  );
}
