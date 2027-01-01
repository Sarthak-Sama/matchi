import type { WishNote } from "@tokyo/shared";
import { JaText } from "../../../components/JaText";

const SETTLED = {
  yes: { mark: "✓", words: "Yes", tone: "text-moss" },
  no: { mark: "×", words: "No", tone: "text-brick" },
};

const quoted = (wishes: readonly string[]): string => wishes.map((wish) => `“${wish}”`).join(", ");

// The person's wishes that no advert states, for one home.
export function WishNotes({ notes }: { notes: readonly WishNote[] }) {
  const open = notes.filter((note) => note.answer === "unclear").map((note) => note.wish);
  if (notes.length === 0) return null;
  return (
    <div className="space-y-1.5 text-[13px] leading-snug">
      {notes.map(({ wish, answer, quote }) => {
        if (answer === "unclear") return null;
        const { mark, words, tone } = SETTLED[answer];
        return (
          <p key={wish}>
            <span className={`font-semibold ${tone}`}>
              <span aria-hidden>{mark} </span>
              {words}
            </span>{" "}
            to “{wish}”.{" "}
            {quote && (
              <span className="text-ink-muted">
                The advert: “<JaText text={quote} />”
              </span>
            )}
          </p>
        );
      })}
      {open.length > 0 && (
        <p className="text-ink-muted">
          I can’t tell from the advert: {quoted(open)}. It’s in your question to the agent.
        </p>
      )}
    </div>
  );
}
