import Image from "next/image";
import { Glyph } from "./JourneyArt";

import { StationStamps } from "./StationStamps";
import { linkBtn } from "./ui";

const STARTERS = [
  ["I work near ", "/crossing.webp"],
  ["My budget is about ¥", "/walk/3.webp"],
  ["I get home late and I can’t stand ", "/walk/5.webp"],
  ["I want a park nearby and ", "/walk/2.webp"],
] as const;

export function Welcome({
  disabled,
  chatOff,
  onStarter,
  onDetails,
}: {
  disabled: boolean;
  chatOff: boolean;
  onStarter: (text: string) => void;
  onDetails: () => void;
}) {
  return (
    <div>
      <h2 className="display-heading text-[clamp(36px,4.2vw,64px)]">
        Where does your <em className="block">week happen?</em>
      </h2>
      <p className="mt-4 max-w-[50ch] text-[15px] leading-relaxed text-ink-muted sm:text-base">
        Tell me about a typical day. I’ll look for Tokyo neighborhoods that fit your routine and
        rent.
      </p>
      {!chatOff && (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4">
          {STARTERS.map(([text, src], index) => (
            <button
              key={text}
              style={{ animationDelay: index * 35 + "ms" }}
              disabled={disabled}
              onClick={() => onStarter(text)}
              className="group flex flex-col overflow-hidden rounded-2xl bg-paper-soft text-left shadow-[0_3px_12px_#102d4010] transition-[background-color,transform] duration-150 hover:bg-sage disabled:opacity-50 motion-safe:animate-[arrive_.28s_var(--ease-rail)_backwards] motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[.98]"
            >
              <span className="relative block h-[clamp(68px,12dvh,132px)] w-full overflow-hidden">
                <Image
                  src={src}
                  alt=""
                  unoptimized
                  fill
                  className="object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.03] [[data-theme=night]_&]:brightness-75"
                />
              </span>
              <span className="flex w-full flex-1 items-center justify-between gap-1 p-3 text-sm font-semibold leading-snug sm:px-4 sm:text-base">
                {text.trim()}…
                <Glyph
                  name="next"
                  className="size-4 shrink-0 -rotate-45 text-vermilion-deep motion-safe:transition-transform motion-safe:group-hover:rotate-0 max-[360px]:hidden"
                />
              </span>
            </button>
          ))}
        </div>
      )}
      <StationStamps />
      <p className="mt-3 text-sm text-ink-muted">
        Prefer a form?{" "}
        <button className={`${linkBtn} min-h-11`} onClick={onDetails}>
          Fill in the basics
        </button>
      </p>
    </div>
  );
}
