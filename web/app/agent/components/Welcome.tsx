import { Rooftops } from "../../components/Scene";
import { linkBtn } from "./ui";

// Starters fill the draft for the person to finish; they carry no invented specifics.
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
      <p className="route-label hidden lg:inline-flex">Matchi Agent</p>
      <h2 className="display-heading mt-4 max-w-[16ch] text-[clamp(36px,4vw,61px)]">
        Where does your <em>week happen?</em>
      </h2>
      <p className="mt-4 max-w-[52ch] text-sm leading-relaxed text-ink-muted">
        Tell me where you go, how much you can spend and what you want nearby. I’ll build a
        shortlist and explain the trade-offs.
      </p>
      {!chatOff && (
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          {STARTERS.map((text, index) => (
            <button
              key={text}
              style={{ animationDelay: index * 45 + "ms" }}
              disabled={disabled}
              onClick={() => onStarter(text)}
              className="group flex min-h-14 items-center justify-between gap-1 rounded-2xl border border-line bg-paper-soft px-3 py-2 text-left text-[13px] sm:px-4 sm:py-3 sm:text-sm leading-relaxed transition-[border-color,background-color,translate] hover:border-ink hover:bg-sage/50 disabled:opacity-50 motion-safe:animate-[arrive_.38s_var(--ease-rail)_backwards] motion-safe:hover:-translate-y-0.5 sm:min-h-20"
            >
              <span>{text.trim()}…</span>
              <span
                aria-hidden="true"
                className="text-lg text-vermilion-deep motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
              >
                ↗
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="mt-5 text-xs text-ink-muted">
        Prefer a form?{" "}
        <button className={`${linkBtn} min-h-11`} onClick={onDetails}>
          Fill in the basics
        </button>
      </p>
    </div>
  );
}
