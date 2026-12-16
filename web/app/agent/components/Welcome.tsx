import { Glyph, TrainFace } from "./JourneyArt";
import { Rooftops } from "../../components/Scene";
import { StationStamps } from "./StationStamps";
import { linkBtn } from "./ui";

const STARTERS = [
  "I work near ",
  "My budget is about ¥",
  "I get home late and I can’t stand ",
  "I want a park nearby and ",
];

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
      <div className="mb-5 lg:hidden">
        <Rooftops />
      </div>
      <div className="flex items-center gap-2 text-sm font-semibold text-moss">
        <TrainFace className="size-11" />
        All aboard. I’m Matchi, your Tokyo guide.
      </div>
      <h2 className="display-heading mt-4 max-w-[16ch] text-[clamp(36px,4vw,61px)]">
        Where does your <em>week happen?</em>
      </h2>
      <p className="mt-4 max-w-[52ch] text-sm leading-relaxed text-ink-muted">
        Start with one stop on an ordinary Tuesday. Work, class, your favorite ramen shop. I’ll look
        for neighborhoods that fit the trip and your rent.
      </p>
      {!chatOff && (
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          {STARTERS.map((text, index) => (
            <button
              key={text}
              style={{ animationDelay: index * 45 + "ms" }}
              disabled={disabled}
              onClick={() => onStarter(text)}
              className="group flex flex-col min-h-14 items-start justify-between gap-1 rounded-2xl border border-line bg-paper-soft px-3 py-2 text-left text-[13px] sm:px-4 sm:py-3 sm:text-sm leading-relaxed transition-[border-color,background-color,translate] hover:border-ink hover:bg-sage/50 disabled:opacity-50 motion-safe:animate-[arrive_.38s_var(--ease-rail)_backwards] motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[.97] sm:min-h-20"
            >
              <div className="flex w-full items-center justify-between text-moss">
                <Glyph
                  name={index === 0 ? "case" : index === 1 ? "rent" : index === 2 ? "moon" : "calm"}
                />
                <span
                  aria-hidden="true"
                  className="text-lg text-vermilion-deep motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
                >
                  ↗
                </span>
              </div>
              <span className="font-medium">{text.trim()}…</span>
            </button>
          ))}
        </div>
      )}
      <StationStamps />
      <p className="mt-5 text-xs text-ink-muted">
        Prefer a form?{" "}
        <button className={`${linkBtn} min-h-11`} onClick={onDetails}>
          Fill in the basics
        </button>
      </p>
    </div>
  );
}
