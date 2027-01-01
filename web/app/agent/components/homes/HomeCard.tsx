"use client";
import { useEffect, useId, useRef, useState } from "react";
import { FACTS, type HomeCard as Card, type HomeRanked, type RejectReason } from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { sentenceCase } from "../../../../lib/format";
import { REJECT_LABELS } from "../../lib/evidence";
import {
  advertsLine,
  commutes,
  confirmedLine,
  gateLine,
  kindLine,
  moneyLines,
  nearLine,
  placeLine,
  reasonsFor,
  shortDate,
  unknownFeeLine,
  verdictOn,
  wishLabel,
} from "../../lib/homes";
import type { HomeReport } from "../../lib/client";
import { overBudget } from "../../lib/brief";
import type { Anchor, LoggedEvidence, Profile } from "../../lib/types";
import { yen } from "../../lib/format";
import type { HomeActions } from "../../lib/useHomes";
import { btn, linkBtn } from "../ui";
import { StaySum } from "./FeeTable";
import { HomePhoto } from "./HomePhotos";
import { WatchButton } from "./WatchButton";

export interface HomeContext {
  now: number;
  profile: Profile;
  anchors: readonly Anchor[];
  evidence: readonly LoggedEvidence[];
  learning: boolean;
  disabled: boolean;
  actions: HomeActions;
  nameOf: (houseId: string) => string | undefined;
}

const ONE_SEX = ["women_only", "men_only"] as const;

export function HomeTags({ card, opensOn }: { card: Card; opensOn: string | null }) {
  const tag = "rounded-md border px-1.5 py-0.5 text-xs font-semibold";
  return (
    <>
      {card.sample && (
        <span className={`${tag} border-line-strong text-ink-muted`}>Sample home</span>
      )}
      {card.status === "just_closed" && (
        <span className={`${tag} border-brick text-brick`}>Just closed</span>
      )}
      {card.status !== "just_closed" && opensOn && (
        <span className={`${tag} border-moss text-moss`}>Opens {shortDate(opensOn)}</span>
      )}
      {ONE_SEX.filter((rule) => card.facts[rule] === true).map((rule) => (
        <span key={rule} className={`${tag} border-brick text-brick`}>
          {FACTS[rule].label}
        </span>
      ))}
    </>
  );
}

// Rooms already asked about, so nobody is asked twice.
const askedAbout = new Set<string>();

// True once the person is back from the page they opened, whichever window it opened in.
export function useCameBack(roomId: string) {
  const trip = useRef<"none" | "leaving" | "away">("none");
  const [isBack, setIsBack] = useState(false);
  useEffect(() => {
    const onMove = () => {
      const isHere = !document.hidden && document.hasFocus();
      if (trip.current === "leaving" && !isHere) trip.current = "away";
      if (trip.current !== "away" || !isHere) return;
      trip.current = "none";
      if (askedAbout.has(roomId)) return;
      askedAbout.add(roomId);
      setIsBack(true);
    };
    document.addEventListener("visibilitychange", onMove);
    window.addEventListener("focus", onMove);
    window.addEventListener("blur", onMove);
    return () => {
      document.removeEventListener("visibilitychange", onMove);
      window.removeEventListener("focus", onMove);
      window.removeEventListener("blur", onMove);
    };
  }, [roomId]);
  const leave = () => {
    trip.current = "leaving";
  };
  return { isBack, leave };
}

const ANSWERS: { what: HomeReport; label: string; thanks: string }[] = [
  { what: "there", label: "Still there", thanks: "Thanks. Noted." },
  {
    what: "gone",
    label: "Gone",
    thanks: "Thanks. It stays out of the picks until its page says it’s free.",
  },
  {
    what: "price",
    label: "Different price",
    thanks: "Thanks. I’ll read its price again when I can open its page.",
  },
];

function WasItStillThere({
  card,
  disabled,
  onReport,
}: {
  card: Card;
  disabled: boolean;
  onReport: HomeActions["report"];
}) {
  const [thanks, setThanks] = useState<string | null>(null);
  if (thanks)
    return (
      <p role="status" className="mt-1 text-[13px]">
        {thanks}
      </p>
    );
  return (
    <div role="group" aria-label={`Was ${card.name} still there?`} className="mt-2">
      <p role="status" className="text-sm font-semibold">
        Was it still there?
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {ANSWERS.map((answer) => (
          <button
            key={answer.what}
            className={btn}
            disabled={disabled}
            onClick={() =>
              void onReport(card, answer.what).then((isSaved) => {
                if (isSaved) setThanks(answer.thanks);
              })
            }
          >
            {answer.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SourceText({ card, now, onLeave }: { card: Card; now: number; onLeave: () => void }) {
  return (
    <p className="text-[13px] leading-relaxed">
      {confirmedLine(card, now)}.{" "}
      {card.checking && <span className="font-semibold">Checking it’s still open… </span>}
      {/* A screenshot or a pasted page without links has nowhere to open. */}
      {card.sourceUrl && (
        <a
          href={card.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onLeave}
          className="inline-flex items-center gap-1 py-1 font-semibold whitespace-nowrap text-moss underline decoration-line-strong underline-offset-[3px] hover:text-vermilion-deep"
        >
          Open on {card.sourceName}
          <ExternalLinkIcon className="size-3" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
    </p>
  );
}

export function SourceLine({
  card,
  context,
  visit,
}: {
  card: Card;
  context: HomeContext;
  visit: ReturnType<typeof useCameBack>;
}) {
  const { isBack, leave } = visit;
  return (
    <div>
      <SourceText card={card} now={context.now} onLeave={leave} />
      {isBack && !card.sample && (
        <WasItStillThere
          card={card}
          disabled={context.disabled}
          onReport={context.actions.report}
        />
      )}
    </div>
  );
}

export function OverBudget({
  home,
  context: { profile },
}: {
  home: HomeRanked;
  context: Pick<HomeContext, "profile">;
}) {
  const over = overBudget(home.stay, profile);
  if (over === 0) return null;
  return <span className="block text-xs font-normal text-brick">{yen(over)} over your budget</span>;
}

export function HomeMoney({ home, context }: { home: HomeRanked; context: HomeContext }) {
  const money = moneyLines(home.stay);
  const rooms = home.roomIds.length;
  return (
    <div>
      {money.each && (
        <p className="mb-1 text-xs text-ink-muted">
          {money.each}
          {rooms > 1 && `, for ${rooms} rooms in this house`}
        </p>
      )}
      <dl className="tnum grid grid-cols-2 border-y border-line">
        <div className="py-3 pr-3">
          <dt className="sr-only">Monthly cost</dt>
          <dd>
            <span className="block text-xl font-bold tracking-tight">{money.monthly}</span>
            <span className="text-xs text-ink-muted">{money.per}</span>
            <OverBudget home={home} context={context} />
            {money.monthlyGap && (
              <span className="block text-xs text-brick">{money.monthlyGap}</span>
            )}
          </dd>
        </div>
        <div className="border-l border-line py-3 pl-3">
          <dt className="sr-only">Cost to move in</dt>
          <dd>
            <span className="block text-xl font-bold tracking-tight">
              {money.moveIn ?? "Not stated"}
            </span>
            <span className="text-xs text-ink-muted">
              to move in
              {money.moveInUnknown > 0 && (
                <span className="font-semibold text-brick" title={money.moveInGap}>
                  {" "}
                  + {money.moveInUnknown} unknown
                </span>
              )}
            </span>
          </dd>
        </div>
      </dl>
      <StaySum stay={home.stay} />
    </div>
  );
}

export function Commutes({
  minutes,
  anchors,
}: {
  minutes: Record<string, number | null>;
  anchors: readonly Anchor[];
}) {
  return commutes(minutes, anchors).map((trip) => (
    <span key={trip.id} className="tnum mr-3 inline-block">
      <JaText text={trip.label} />{" "}
      <b className="font-semibold">
        {trip.minutes === null ? "time not known" : `${trip.minutes} min`}
      </b>
    </span>
  ));
}

export function HomeReasons({ home, context }: { home: HomeRanked; context: HomeContext }) {
  const { strongest, compromise } = reasonsFor(home, context.learning, context.nameOf);
  return (
    <ul className="space-y-1.5 text-[13.5px] leading-snug">
      {strongest && (
        <li className="grid grid-cols-[1.1rem_1fr]">
          <span aria-hidden className="font-mono font-semibold text-moss">
            +
          </span>
          <span>
            <span className="sr-only">Strongest reason: </span>
            {strongest}
          </span>
        </li>
      )}
      {compromise && (
        <li className="grid grid-cols-[1.1rem_1fr]">
          <span aria-hidden className="font-mono font-semibold text-vermilion-deep">
            −
          </span>
          <span>
            <span className="sr-only">Compromise: </span>
            {compromise}
          </span>
        </li>
      )}
    </ul>
  );
}

const WISH_STATES = new Map([
  [true, { mark: "✓", words: "Yes" }],
  [false, { mark: "×", words: "No" }],
  [null, { mark: "?", words: "Not stated" }],
]);

export function WhyThisOne({ home }: { home: HomeRanked }) {
  const unknown = unknownFeeLine(home.stay.unknown);
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      <p>{nearLine(home)}</p>
      {home.wishes.length > 0 && (
        <dl className="divide-y divide-line border-y border-line">
          {home.wishes.map((wish) => {
            const state = WISH_STATES.get(wish.met)!;
            return (
              <div key={wish.fact} className="flex justify-between gap-4 py-1.5">
                <dt>{wishLabel(wish)}</dt>
                <dd className={wish.met ? "font-semibold text-moss" : "text-ink-muted"}>
                  <span aria-hidden>{state.mark} </span>
                  {state.words}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {unknown && <p className="text-ink-muted">{unknown}.</p>}
      {home.regretYen >= 100 && (
        <p className="text-ink-muted">
          If I’ve misread you, picking this could cost about {yen(home.regretYen)} a month.
        </p>
      )}
    </div>
  );
}

const REASONS = Object.keys(REJECT_LABELS) as RejectReason[];

export function HomeActionsBar({
  home,
  card,
  context,
}: {
  home: HomeRanked;
  card: Card;
  context: HomeContext;
}) {
  const [asking, setAsking] = useState(false);
  const { actions, disabled, evidence } = context;
  const verdict = verdictOn(evidence, home.houseId);
  if (verdict)
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>
          {verdict.type === "choose_home" ? (
            <>
              <span aria-hidden>✓ </span>Noted. You’d ask about this one.
            </>
          ) : (
            <>
              Not for you{verdict.reason ? `: ${REJECT_LABELS[verdict.reason]}` : ""}. I’ve taken
              that in.
            </>
          )}
        </p>
        <button
          className={`${linkBtn} min-h-11 px-1`}
          disabled={disabled}
          aria-label={`Undo your answer about ${card.name}`}
          onClick={() => void actions.undoVerdict(home.houseId)}
        >
          Undo
        </button>
      </div>
    );
  if (asking)
    return (
      <div role="group" aria-label={`Why is ${card.name} not for you?`}>
        <p className="mb-2 text-sm">What put you off? You don’t have to say.</p>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((reason, i) => (
            <button
              key={reason}
              autoFocus={i === 0}
              className={btn}
              disabled={disabled}
              onClick={() => void actions.reject(home.houseId, reason)}
            >
              {sentenceCase(REJECT_LABELS[reason])}
            </button>
          ))}
          <button
            className={`${linkBtn} min-h-11 px-1`}
            disabled={disabled}
            onClick={() => void actions.reject(home.houseId)}
          >
            Just not for me
          </button>
          <button className={`${linkBtn} min-h-11 px-1`} onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {card.status !== "just_closed" && (
        <button
          className={`${btn} border-moss text-moss`}
          disabled={disabled}
          onClick={() => void actions.choose(home.houseId)}
        >
          I’d ask about this
        </button>
      )}
      <button className={btn} disabled={disabled} onClick={() => setAsking(true)}>
        Not for me
      </button>
    </div>
  );
}

function CardTitle({ home, card, place }: { home: HomeRanked; card: Card; place: number }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${place === 1 ? "bg-moss text-paper" : "bg-sage text-moss"}`}
      >
        <span className="sr-only">Pick </span>
        {place}
      </span>
      <div className="min-w-0">
        <h4 className="text-[1.3rem] leading-tight font-semibold tracking-tight wrap-anywhere">
          <JaText text={card.name} />
        </h4>
        {card.nameJa && card.nameJa !== card.name && (
          <p lang="ja" className="mt-0.5 text-sm text-ink-muted">
            {card.nameJa}
          </p>
        )}
        <p className="mt-1 text-[13px] text-ink-muted">
          <JaText text={placeLine(card)} />
        </p>
        <p className="text-[13px] text-ink-muted">{kindLine(card)}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
          <HomeTags card={card} opensOn={home.opensOn} />
        </div>
      </div>
    </div>
  );
}

function OtherAdverts({ home }: { home: HomeRanked }) {
  const line = advertsLine(home);
  if (!line) return null;
  return (
    <details className="text-[13px]">
      <summary className="min-h-11 cursor-pointer content-center">{line}</summary>
      <ul className="tnum divide-y divide-line border-y border-line">
        {home.alsoAt.map((advert) => (
          <li key={advert.roomId} className="flex justify-between gap-4 py-1.5">
            <span>{advert.by}</span>
            <span>{yen(advert.stayYen)} a month over your stay</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function HomeCard({
  home,
  card,
  place,
  context,
  next,
  onOpen,
}: {
  home: HomeRanked;
  card: Card;
  place: number;
  context: HomeContext;
  next: { name: string; onOpen: () => void } | null;
  onOpen: () => void;
}) {
  const [why, setWhy] = useState(false);
  const visit = useCameBack(card.roomId);
  const whyId = useId();
  const gate = gateLine(home);
  return (
    <article aria-label={`Pick ${place}: ${card.name}`} className="space-y-3">
      <HomePhoto card={card} onLeave={visit.leave} />
      <CardTitle home={home} card={card} place={place} />
      {card.status === "just_closed" && next && (
        <p className="border-l-2 border-brick pl-3 text-sm">
          The next home that fits is{" "}
          <button className="py-1 font-semibold underline underline-offset-4" onClick={next.onOpen}>
            {next.name}
          </button>
          .
        </p>
      )}
      <HomeMoney home={home} context={context} />
      <HomeReasons home={home} context={context} />
      {context.anchors.length > 0 && (
        <p className="text-[13px] text-ink-muted">
          <Commutes minutes={home.minutesByAnchor} anchors={context.anchors} />
        </p>
      )}
      {gate && <p className="text-[13px] font-semibold">{gate}.</p>}
      <SourceLine card={card} context={context} visit={visit} />
      <OtherAdverts home={home} />
      <div className="border-t border-line pt-3">
        <HomeActionsBar home={home} card={card} context={context} />
        <div className="mt-2 empty:hidden">
          <WatchButton card={card} />
        </div>
        <div className="mt-1 flex items-center justify-between gap-4">
          <button
            className={`${linkBtn} min-h-11`}
            aria-expanded={why}
            aria-controls={whyId}
            onClick={() => setWhy(!why)}
          >
            Why this one?
          </button>
          <button
            className={`${linkBtn} min-h-11`}
            aria-label={`Details for ${card.name}`}
            onClick={onOpen}
          >
            Details ›
          </button>
        </div>
        <div id={whyId} hidden={!why}>
          <WhyThisOne home={home} />
        </div>
      </div>
    </article>
  );
}
