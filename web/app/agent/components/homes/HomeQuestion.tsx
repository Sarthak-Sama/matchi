"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FACTS, type HomeKind, type HomeQuestion as Question, type Wish } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { describeEvidence, makeNameOf } from "../../lib/evidence";
import { yen } from "../../lib/format";
import { commutes, lowerFirst, moneyLines, placeLine, plural } from "../../lib/homes";
import type { AgentStateView, Evidence, Profile } from "../../lib/types";
import type { HomeActions } from "../../lib/useHomes";
import { answerTile, btnPrimary, linkBtn } from "../ui";
import { PhotoPair } from "./PhotoPair";
import { StyleGrid } from "./StyleGrid";

type HomeWants = NonNullable<Profile["home"]>;
type Asked<K extends Question["kind"]> = Extract<Question, { kind: K }>;

export interface HomeAnswers {
  disabled: boolean;
  onSaveWants: (wants: Partial<HomeWants>, receipt: string) => void;
  onAddEvidence: (evidence: Evidence, receipt: string) => void;
  onAnswer: (receipt: string, command: () => Promise<boolean>) => void;
  onResolveConflict: (keepId: string, dropId: string) => void;
  onDetails: () => void;
}

const WORDS: { text: string; word: string; sign: 1 | -1 }[] = [
  { text: "modern", word: "modern", sign: 1 },
  { text: "bright", word: "bright", sign: 1 },
  { text: "warm wood", word: "warm wood", sign: 1 },
  { text: "minimal", word: "minimal", sign: 1 },
  { text: "cosy", word: "cosy", sign: 1 },
  { text: "traditional", word: "traditional", sign: 1 },
  { text: "retro", word: "retro", sign: 1 },
  { text: "not dated", word: "dated", sign: -1 },
];

function typedWords(text: string) {
  return text
    .split(/[,、]|\band\b/i)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) =>
      part.startsWith("not ")
        ? { word: part.slice(4).trim(), sign: -1 as const }
        : { word: part, sign: 1 as const },
    );
}

// Words first. Photos are for somebody who can't say it.
function StyleQuestion({
  sessionId,
  view,
  answers,
  homes,
  onSkip,
}: {
  sessionId: string;
  view: AgentStateView;
  answers: HomeAnswers;
  homes: HomeActions;
  onSkip: () => void;
}) {
  const [isLooking, setIsLooking] = useState(false);
  const prompt = useRef<HTMLParagraphElement>(null);
  const wasLooking = useRef(false);
  // Words and photos take each other's place, with the button that swapped them.
  useEffect(() => {
    if (wasLooking.current !== isLooking) prompt.current?.focus({ preventScroll: true });
    wasLooking.current = isLooking;
  }, [isLooking]);
  if (isLooking)
    return (
      <>
        <p ref={prompt} tabIndex={-1} className="outline-none">
          Which of these feel right?
        </p>
        <StyleGrid
          sessionId={sessionId}
          disabled={answers.disabled}
          homes={homes}
          onSave={(receipt, save) =>
            answers.onAnswer(receipt, async () => {
              const isSaved = await save();
              if (isSaved) setIsLooking(false);
              return isSaved;
            })
          }
          leave={{ label: "None of these, I’ll use words", onLeave: () => setIsLooking(false) }}
        />
      </>
    );
  const hasPicked = view.evidence.some((item) => item.type === "pick_style");
  return (
    <>
      <p ref={prompt} tabIndex={-1} className="outline-none">
        {hasPicked
          ? "Your photos count now. Is there a word for that feeling?"
          : "How should it feel? A few words is enough."}
      </p>
      <StyleWordsAnswer {...answers} homes={homes} />
      <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-ink-muted">
        {hasPicked ? (
          <button type="button" className={`${linkBtn} min-h-11`} onClick={onSkip}>
            Skip this
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`${linkBtn} min-h-11`}
              disabled={answers.disabled}
              onClick={() => setIsLooking(true)}
            >
              Hard to say? Pick from photos
            </button>
            <span>It takes a few more taps.</span>
          </>
        )}
      </div>
    </>
  );
}

function StyleWordsAnswer({ disabled, onAnswer, homes }: HomeAnswers & { homes: HomeActions }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const chosen = WORDS.filter(({ text }) => picked.includes(text));
  const words = [...chosen, ...typedWords(typed)].filter(
    ({ word }, i, all) => all.findIndex((other) => other.word === word) === i,
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    if (words.length === 0) return;
    const said = words.map(({ word, sign }) => (sign === 1 ? word : `not ${word}`)).join(", ");
    onAnswer(`It should feel ${said}`, () =>
      homes.addWords(words.map(({ word, sign }) => ({ word, sign }))),
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div role="group" aria-label="Suggestions" className="flex flex-wrap gap-2">
        {WORDS.map(({ text }) => (
          <button
            key={text}
            type="button"
            className="choice"
            disabled={disabled}
            aria-pressed={picked.includes(text)}
            onClick={() =>
              setPicked((old) =>
                old.includes(text) ? old.filter((t) => t !== text) : [...old, text],
              )
            }
          >
            {picked.includes(text) && <span aria-hidden>✓ </span>}
            {text}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          aria-label="Your own words, separated by commas"
          placeholder="Or your own words"
          value={typed}
          maxLength={60}
          onChange={(e) => setTyped(e.target.value)}
          className="field-control min-h-11 min-w-0 flex-1 px-3 text-base"
        />
        <button className={btnPrimary} disabled={disabled || words.length === 0}>
          Set
        </button>
      </div>
    </form>
  );
}

function Tiles({
  options,
  disabled,
  columns = "grid-cols-2",
}: {
  options: { label: string; detail?: string; onClick: () => void }[];
  disabled: boolean;
  columns?: string;
}) {
  return (
    <div className={`grid gap-2 ${columns}`}>
      {options.map(({ label, detail, onClick }, i) => (
        <button
          key={i}
          className={`${answerTile} flex-col text-center`}
          disabled={disabled}
          onClick={onClick}
        >
          <span className="text-base">{label}</span>
          {detail && <span className="text-xs font-normal text-ink-muted">{detail}</span>}
        </button>
      ))}
    </div>
  );
}

const HOME_KINDS: { label: string; types: HomeKind[] }[] = [
  { label: "Share house", types: ["share_house"] },
  { label: "Apartment", types: ["apartment"] },
  { label: "House", types: ["house"] },
  { label: "Any of them", types: ["share_house", "apartment", "house"] },
];
const STAYS = [3, 6, 12, 24];
const BEDROOMS = [1, 2, 3, 4];

type FactQuestion = Exclude<Asked<"home_fact">["missing"], "style_words" | "budget">;

const FACT_PROMPTS: Record<FactQuestion, string> = {
  where: "Where do you need to be, or where would you like to live?",
  home_type: "What kind of home are you after?",
  bedrooms: "How many bedrooms do you need?",
  stay_months: "How long do you plan to stay?",
};

function HomeFactAnswer({
  missing,
  profile,
  answers,
}: {
  missing: FactQuestion;
  profile: Profile;
  answers: HomeAnswers;
}) {
  const { disabled, onSaveWants, onDetails } = answers;
  if (missing === "where")
    return (
      <button className={btnPrimary} onClick={onDetails}>
        Choose a place
      </button>
    );
  if (missing === "home_type")
    return (
      <Tiles
        disabled={disabled}
        options={HOME_KINDS.map(({ label, types }) => ({
          label,
          onClick: () => onSaveWants({ types }, `Kind of home: ${lowerFirst(label)}`),
        }))}
      />
    );
  if (missing === "stay_months")
    return (
      <Tiles
        disabled={disabled}
        columns="grid-cols-4"
        options={STAYS.map((stayMonths) => ({
          label: String(stayMonths),
          detail: "months",
          onClick: () => onSaveWants({ stayMonths }, `Staying ${stayMonths} months`),
        }))}
      />
    );
  const party = profile.home?.party ?? { people: 1, moneyIs: "total", maxGapDays: 45 };
  return (
    <Tiles
      disabled={disabled}
      columns="grid-cols-4"
      options={BEDROOMS.map((bedrooms) => ({
        label: String(bedrooms),
        detail: bedrooms === 1 ? "bedroom" : "bedrooms",
        onClick: () => onSaveWants({ party: { ...party, bedrooms } }, plural(bedrooms, "bedroom")),
      }))}
    />
  );
}

function NarrowQuestion({
  q,
  profile,
  total,
  answers,
}: {
  q: Asked<"narrow">;
  profile: Profile;
  total: number;
  answers: HomeAnswers;
}) {
  const label = lowerFirst(FACTS[q.fact].label);
  const others = (profile.home?.wishes ?? []).filter((wish) => wish.fact !== q.fact);
  const save = (strength: Wish["strength"], receipt: string) =>
    answers.onSaveWants({ wishes: [...others, { fact: q.fact, strength }] }, receipt);
  return (
    <>
      <p>
        {plural(total, "home")} fit. Would you give up “{label}”?
      </p>
      <Tiles
        disabled={answers.disabled}
        options={[
          {
            label: "Yes, if the rest is right",
            detail: `Keep all ${total.toLocaleString("en-US")}`,
            onClick: () => save("want", `Nice to have: ${label}`),
          },
          {
            label: "No, I need it",
            detail: `Leaves ${plural(q.left, "home")}`,
            onClick: () => save("must", `Must have: ${label}`),
          },
        ]}
      />
    </>
  );
}

// The two homes of a question, as far as the page holds them.
function pairOf(q: Asked<"home_pair">, view: AgentStateView) {
  const shown = view.homes;
  const known = [...(shown?.recommendation.shortlist ?? []), ...(shown?.rows ?? [])];
  return [q.a, q.b].flatMap((id) => {
    const home = known.find((row) => row.houseId === id);
    const card = shown?.cards[id];
    return home && card ? [{ home, card }] : [];
  });
}

function HomePairQuestion({
  q,
  view,
  homes,
  answers,
  onSkip,
}: {
  q: Asked<"home_pair">;
  view: AgentStateView;
  homes: HomeActions;
  answers: HomeAnswers;
  onSkip: () => void;
}) {
  const pair = pairOf(q, view);
  return (
    <>
      <p>Which would you rather live in?</p>
      <div className="grid grid-cols-2 gap-2">
        {pair.map(({ home, card }, i) => (
          <div key={home.houseId} className="flex min-w-0 flex-col">
            <button
              className={`${answerTile} grow flex-col items-start justify-start text-left wrap-anywhere`}
              disabled={answers.disabled}
              onClick={() =>
                answers.onAnswer(`You picked ${card.name} over ${pair[1 - i]!.card.name}`, () =>
                  homes.prefer(home.houseId, pair[1 - i]!.home.houseId),
                )
              }
            >
              <span className="text-base">{card.name}</span>
              <span className="tnum text-[13px] font-medium">
                {moneyLines(home.stay).monthly} {moneyLines(home.stay).per}
              </span>
              <span className="text-[13px] font-normal text-ink-muted">{placeLine(card)}</span>
              {commutes(home.minutesByAnchor, view.profile.anchors).map((trip) => (
                <span key={trip.id} className="tnum text-[13px] font-normal text-ink-muted">
                  {trip.label} {trip.minutes === null ? "not known" : `${trip.minutes} min`}
                </span>
              ))}
            </button>
            {card.sourceUrl && (
              <a
                href={card.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 px-1 text-[13px] font-semibold text-moss underline decoration-line-strong underline-offset-[3px] hover:text-vermilion-deep"
              >
                Open on {card.sourceName}
                <ExternalLinkIcon className="size-3" />
                <span className="sr-only">({card.name}, opens in a new tab)</span>
              </a>
            )}
          </div>
        ))}
      </div>
      <button className={`${linkBtn} min-h-11`} onClick={onSkip}>
        Can’t choose
      </button>
    </>
  );
}

function StylePairQuestion({
  q,
  view,
  homes,
  answers,
  onSkip,
}: {
  q: Asked<"style_pair">;
  view: AgentStateView;
  homes: HomeActions;
  answers: HomeAnswers;
  onSkip: () => void;
}) {
  const { stylePair, cards = {} } = view.homes ?? {};
  if (!stylePair) return null;
  return (
    <>
      <p>Going by the look alone, which would you rather live in?</p>
      <PhotoPair
        key={`${stylePair.a.id} ${stylePair.b.id}`}
        pair={stylePair}
        names={[q.a, q.b].map(({ houseId }) => cards[houseId ?? ""]?.name)}
        disabled={answers.disabled}
        onSkip={onSkip}
        onChoose={(chosen, over) =>
          answers.onAnswer("You picked a photo", () => homes.pickStyle([chosen.id], [over.id]))
        }
      />
    </>
  );
}

function TradeQuestion({ q, answers }: { q: Asked<"time_tradeoff">; answers: HomeAnswers }) {
  const answer = (accept: boolean) => {
    const evidence: Evidence = {
      type: "time_tradeoff",
      yen: q.yen,
      minutes: q.minutes,
      accept,
      strength: "normal",
    };
    const quote = describeEvidence(evidence, makeNameOf([]));
    answers.onAddEvidence({ ...evidence, quote }, quote);
  };
  return (
    <>
      <p>
        Would you pay {yen(q.yen)} more a month to save {q.minutes} minutes each way?
      </p>
      <Tiles
        disabled={answers.disabled}
        options={[
          { label: "Yes", detail: `Save ${q.minutes} min each way`, onClick: () => answer(true) },
          { label: "No", detail: `Keep ${yen(q.yen)} a month`, onClick: () => answer(false) },
        ]}
      />
    </>
  );
}

function ConflictQuestion({
  q,
  view,
  answers,
}: {
  q: Asked<"clarify_conflict">;
  view: AgentStateView;
  answers: HomeAnswers;
}) {
  const said = (id: string) => {
    const item = view.evidence.find((e) => e.id === id);
    if (!item) return id;
    const home = item.type === "choose_home" ? item.chosen : null;
    const name = home && view.homes?.cards[home.house]?.name;
    if (name) return `Would ask about ${name}`;
    return item.quote ?? describeEvidence(item, makeNameOf([]));
  };
  return (
    <>
      <p>Those two don’t quite fit together. Which did you mean?</p>
      <Tiles
        disabled={answers.disabled}
        columns=""
        options={[
          [q.conflictsWith, q.itemId, "What you said first"],
          [q.itemId, q.conflictsWith, "What you said last"],
        ].map(([keep, drop, detail]) => ({
          label: `Keep “${said(keep!)}”`,
          detail,
          onClick: () => answers.onResolveConflict(keep!, drop!),
        }))}
      />
    </>
  );
}

// What an answer is worth changes with every other answer, which doesn't make it a new question.
export function questionId(q: Question): string {
  return q.kind === "style_pair" ? JSON.stringify([q.a, q.b]) : JSON.stringify(q);
}

// Whether there is anything to put on screen, so no empty turn is left behind.
export function canAsk(q: Question, view: AgentStateView): boolean {
  if (q.kind === "home_pair") return pairOf(q, view).length === 2;
  if (q.kind === "style_pair") return !!view.homes?.stylePair;
  return true;
}

export function HomeQuestion({
  q,
  sessionId,
  view,
  homes,
  answers,
  budgetAnswer,
  onSkip,
}: {
  q: Question;
  sessionId: string;
  view: AgentStateView;
  homes: HomeActions;
  answers: HomeAnswers;
  budgetAnswer: ReactNode;
  onSkip: () => void;
}) {
  switch (q.kind) {
    case "home_fact": {
      if (q.missing === "style_words")
        return (
          <StyleQuestion
            sessionId={sessionId}
            view={view}
            answers={answers}
            homes={homes}
            onSkip={onSkip}
          />
        );
      if (q.missing === "budget")
        return (
          <>
            <p>
              {view.profile.home?.party?.moneyIs === "each"
                ? "What’s the monthly limit for each of you?"
                : "What’s your monthly limit?"}
            </p>
            {budgetAnswer}
          </>
        );
      return (
        <>
          <p>{FACT_PROMPTS[q.missing]}</p>
          <HomeFactAnswer missing={q.missing} profile={view.profile} answers={answers} />
        </>
      );
    }
    case "narrow":
      return (
        <NarrowQuestion
          q={q}
          profile={view.profile}
          total={view.homes?.recommendation.total ?? 0}
          answers={answers}
        />
      );
    case "style_grid":
      return (
        <>
          <p>Which of these feel right?</p>
          <StyleGrid
            sessionId={sessionId}
            disabled={answers.disabled}
            homes={homes}
            onSave={answers.onAnswer}
          />
        </>
      );
    case "style_pair":
      return (
        <StylePairQuestion q={q} view={view} homes={homes} answers={answers} onSkip={onSkip} />
      );
    case "home_pair":
      return <HomePairQuestion q={q} view={view} homes={homes} answers={answers} onSkip={onSkip} />;
    case "time_tradeoff":
      return <TradeQuestion q={q} answers={answers} />;
    case "clarify_conflict":
      return <ConflictQuestion q={q} view={view} answers={answers} />;
  }
}
