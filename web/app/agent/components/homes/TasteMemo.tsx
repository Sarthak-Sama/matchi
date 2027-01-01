"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TasteView } from "@tokyo/shared";
import { plural } from "../../lib/homes";
import type { LoggedEvidence } from "../../lib/types";
import { isUpload, spokenWord, type HomeActions } from "../../lib/useHomes";
import { Glyph } from "../JourneyArt";
import { linkBtn } from "../ui";
import { StyleGrid } from "./StyleGrid";

const SURE = 0.95;

type Sign = 1 | -1;
interface Word {
  word: string;
  sign: Sign;
  // Null for a word they said themselves.
  sureness: number | null;
}

function sourceLine({ stated, learning }: TasteView, photos: number): string {
  if (stated.length === 0 && photos === 0)
    return "I don’t know your style yet. Tell me in a few words, such as “bright, warm wood”.";
  const sources = [
    ...(stated.length > 0 ? ["your words"] : []),
    ...(photos > 0 ? [`${plural(photos, "photo")} you picked or added`] : []),
  ];
  return `From ${sources.join(" and ")}.${learning ? " I’m still learning your style." : ""}`;
}

function ChipButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-11 place-items-center rounded-full text-ink-muted hover:text-vermilion-deep disabled:opacity-50"
    >
      {children}
    </button>
  );
}

const Swap = () => (
  <svg
    aria-hidden
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />
  </svg>
);

function Chip({
  word: { word, sign, sureness },
  disabled,
  onSet,
}: {
  word: Word;
  disabled: boolean;
  onSet: HomeActions["setWord"];
}) {
  const flipped = sign === 1 ? -1 : 1;
  const isGuess = sureness !== null;
  return (
    <li
      className={`flex items-center rounded-full border bg-paper-soft pl-4 text-sm ${isGuess ? "border-dashed border-ink-muted" : "border-line-strong"}`}
    >
      <span>
        {word}
        {isGuess && (
          <span className="text-xs text-ink-muted"> {sureness >= SURE ? "my guess" : "maybe"}</span>
        )}
      </span>
      <span className="flex">
        {isGuess && (
          <ChipButton
            label={`Keep “${spokenWord(word, sign)}”`}
            disabled={disabled}
            onClick={() => void onSet(word, sign)}
          >
            <Glyph name="check" className="size-4" />
          </ChipButton>
        )}
        <ChipButton
          label={`Change to “${spokenWord(word, flipped)}”`}
          disabled={disabled}
          onClick={() => void onSet(word, flipped)}
        >
          <Swap />
        </ChipButton>
        {!isGuess && (
          <ChipButton
            label={`Remove “${spokenWord(word, sign)}”`}
            disabled={disabled}
            onClick={() => void onSet(word, 0)}
          >
            ×
          </ChipButton>
        )}
      </span>
    </li>
  );
}

// What the ranking believes about the look they want, in words they can correct.
export function TasteMemo({
  sessionId,
  taste,
  evidence,
  disabled,
  actions,
}: {
  sessionId: string;
  taste: TasteView;
  evidence: readonly LoggedEvidence[];
  disabled: boolean;
  actions: HomeActions;
}) {
  const { stated, leaning } = taste;
  const { tasteChange, setWord, undoTaste, pictures } = actions;
  const [isLooking, setIsLooking] = useState(false);
  const section = useRef<HTMLElement>(null);
  const words: Word[] = [...stated.map((one) => ({ ...one, sureness: null })), ...leaning];
  const sides = [
    { title: "Leaning towards", words: words.filter(({ sign }) => sign === 1) },
    { title: "Away from", words: words.filter(({ sign }) => sign === -1) },
  ].filter((side) => side.words.length > 0);
  const liked = evidence.reduce(
    (sum, item) => sum + (item.type === "pick_style" ? item.chosen.length : 0),
    0,
  );
  const added = evidence.filter(isUpload);

  const seen = useRef({ tasteChange, count: added.length });
  // The button just pressed is often gone afterwards. The keyboard must not lose its place.
  useEffect(() => {
    const { current } = seen;
    if (current.tasteChange === tasteChange && current.count === added.length) return;
    seen.current = { tasteChange, count: added.length };
    if (document.activeElement === document.body) section.current?.focus({ preventScroll: true });
  }, [tasteChange, added.length]);

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label="What I think you like"
      className="outline-none"
    >
      <h3 className="text-sm font-semibold">What I think you like</h3>
      {sides.map((side) => (
        <div key={side.title} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h4 className="text-[13px] text-ink-muted max-sm:w-full sm:w-28">{side.title}</h4>
          <ul className="flex min-w-0 flex-wrap gap-2">
            {side.words.map((word) => (
              <Chip key={word.word} word={word} disabled={disabled} onSet={setWord} />
            ))}
          </ul>
        </div>
      ))}
      {/* One line either way, so that a change moves nothing below it. */}
      <p role="status" className="mt-1 flex min-h-11 flex-wrap items-center text-[13px]">
        {tasteChange ? (
          <>
            {tasteChange.text}
            <button
              type="button"
              className="min-h-11 px-2 font-semibold underline underline-offset-4"
              disabled={disabled}
              onClick={() => void undoTaste()}
            >
              Undo
            </button>
          </>
        ) : (
          <span className="text-ink-muted">{sourceLine(taste, liked)}</span>
        )}
      </p>
      {added.length > 0 && (
        <ul className="text-[13px] text-ink-muted">
          {added.map(({ id }, i) => (
            <li key={id} className="flex items-center gap-1">
              A photo you added
              <button
                type="button"
                className="min-h-11 px-2 underline underline-offset-4 hover:text-ink"
                aria-label={
                  added.length > 1
                    ? `Remove photo ${i + 1} you added`
                    : "Remove the photo you added"
                }
                disabled={disabled}
                onClick={() => void pictures.remove(id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {isLooking ? (
        <StyleGrid
          sessionId={sessionId}
          disabled={disabled}
          homes={actions}
          onSave={(_, save) => void save().then((isSaved) => isSaved && setIsLooking(false))}
          leave={{ label: "Close the photos", onLeave: () => setIsLooking(false) }}
        />
      ) : (
        <button
          type="button"
          className={`${linkBtn} min-h-11`}
          disabled={disabled}
          onClick={() => setIsLooking(true)}
        >
          Pick from photos
        </button>
      )}
    </section>
  );
}
