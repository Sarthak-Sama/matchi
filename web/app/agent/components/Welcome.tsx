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
      <p className="label-utility text-vermilion-deep">Meet your Matchi</p>
      <h2 className="mt-3 max-w-[15ch] font-serif text-4xl leading-[1.05] tracking-editorial sm:text-[44px]">
        Where does your week happen?
      </h2>
      <p className="mt-4 max-w-[52ch] text-sm leading-relaxed text-ink-muted">
        Tell me where you go, what you can spend and what you can’t stand. I’ll find the parts of
        Tokyo that fit, and show you the trade-offs.
      </p>
      {!chatOff && (
        <div className="mt-7 grid gap-2">
          {STARTERS.map((text) => (
            <button
              key={text}
              disabled={disabled}
              onClick={() => onStarter(text)}
              className="flex min-h-14 items-center justify-between gap-4 border border-line bg-paper-soft px-4 py-3 text-left text-[13px] leading-relaxed hover:border-ink disabled:opacity-50"
            >
              <span>{text.trim()}…</span>
              <span aria-hidden="true" className="text-vermilion-deep">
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
