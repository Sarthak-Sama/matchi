import { LAYOUTS, LAYOUT_IDS } from "@tokyo/shared";
import { yen } from "../lib/format";
import type { Profile } from "../lib/types";
import { Glyph } from "./JourneyArt";

export function SearchTicket({ profile, onDetails }: { profile: Profile; onDetails: () => void }) {
  const [anchor, ...others] = profile.anchors;
  const layout = LAYOUT_IDS.find((id) => id === profile.layout);
  const homeLayouts = profile.home?.layouts?.join(" / ");
  const facts = [
    ["Destination", anchor ? anchor.label + (others.length ? ` +${others.length}` : "") : null],
    ["Rent / mo", profile.budget ? yen(profile.budget.value) : null],
    ["Layout", homeLayouts ?? (layout ? LAYOUTS[layout].label : profile.layout)],
  ] as const;
  return (
    <button
      onClick={onDetails}
      aria-label="Edit your search ticket"
      className="group relative flex w-full items-stretch overflow-hidden rounded-2xl [[data-theme=night]_&]:bg-sage bg-harbor text-left text-cream motion-safe:transition-transform motion-safe:active:scale-[.99]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 sm:px-5">
        <svg
          aria-hidden
          viewBox="0 0 50 40"
          className="hidden w-12 shrink-0 sm:block"
          fill="none"
          strokeWidth="3"
          stroke="#ffad77"
        >
          <path d="M6 30h10L34 10h10" />
          <circle cx="6" cy="30" r="4" fill="#031e35" />
          <circle cx="44" cy="10" r="4" fill="#031e35" />
          <circle cx="25" cy="20" r="3" fill="#fff3da" />
        </svg>
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1.4fr)_minmax(4rem,1fr)_minmax(3.4rem,.8fr)] gap-2">
          {facts.map(([title, value]) => (
            <span key={title} className="min-w-0">
              <span className="block text-[11px] text-[#bdced8]">{title}</span>
              <span
                key={value}
                className={`block truncate text-sm font-semibold motion-safe:animate-[arrive_.25s_var(--ease-rail)] ${value ? "" : "text-[#ffad77]"}`}
              >
                {value || "Open"}
              </span>
            </span>
          ))}
        </div>
      </div>
      <span className="relative grid w-12 shrink-0 place-items-center border-l border-dashed border-cream/50 text-[#ffad77] group-hover:bg-cream/10 before:absolute before:-top-1.5 before:-left-1.5 before:size-3 before:rounded-full before:bg-paper after:absolute after:-bottom-1.5 after:-left-1.5 after:size-3 after:rounded-full after:bg-paper">
        <Glyph name="edit" />
      </span>
    </button>
  );
}
