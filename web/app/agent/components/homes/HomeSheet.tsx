"use client";
import { useMemo, useState } from "react";
import {
  FACTS,
  type FactGroup,
  type FactKey,
  type HomeCard,
  type HomeDetail,
  type HomeRanked,
} from "@tokyo/shared";
import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { yen } from "../../lib/format";
import { gateLine, kindLine, placeLine, questionFor, shortDate } from "../../lib/homes";
import type { AgentStateView } from "../../lib/types";
import { useHomeDetail, type HomeActions } from "../../lib/useHomes";
import { btn } from "../ui";
import { Sheet } from "../Sheet";
import { FeeTable } from "./FeeTable";
import {
  Commutes,
  HomeActionsBar,
  HomeMoney,
  HomeReasons,
  HomeTags,
  SourceLine,
  WhyThisOne,
} from "./HomeCard";
import { HomePhoto, HomePhotos } from "./HomePhotos";
import { homeContext } from "./HomesPane";

export interface OpenHome {
  home: HomeRanked;
  card: HomeCard;
}

const HEADING = "text-xl font-semibold tracking-tight";

const FACT_SECTIONS: { title: string; groups: readonly FactGroup[] }[] = [
  { title: "House rules and contract", groups: ["allowed", "rule", "contract"] },
  { title: "Home and building", groups: ["bath_kitchen", "room", "building"] },
];

function factWords(value: boolean | number): string {
  if (typeof value === "number") return String(value);
  return value ? "Yes" : "No";
}

function FactList({ card }: { card: HomeCard }) {
  const facts = Object.entries(card.facts) as [FactKey, boolean | number][];
  return FACT_SECTIONS.map(({ title, groups }) => {
    const stated = facts.filter(([key]) => groups.includes(FACTS[key].group));
    return (
      <section key={title}>
        <h3 className={HEADING}>{title}</h3>
        {stated.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">The advert doesn’t state any.</p>
        ) : (
          <dl className="tnum mt-2 divide-y divide-line border-y border-line text-sm">
            {stated.map(([key, value]) => (
              <div key={key} className="flex justify-between gap-4 py-2">
                <dt>{FACTS[key].label}</dt>
                <dd className="font-semibold">{factWords(value)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    );
  });
}

function Rooms({ rooms }: { rooms: HomeDetail["rooms"] }) {
  if (rooms.length < 2) return null;
  return (
    <section>
      <h3 className={HEADING}>Rooms in this house</h3>
      <ul className="tnum mt-2 divide-y divide-line border-y border-line text-sm">
        {rooms.map((room, i) => (
          <li key={room.roomId} className="flex justify-between gap-4 py-2">
            <span>
              {room.label ?? `Room ${i + 1}`}
              {room.opensOn && (
                <span className="text-ink-muted"> · opens {shortDate(room.opensOn)}</span>
              )}
            </span>
            <span className={room.rentYen === null ? "text-brick" : "font-semibold"}>
              {room.rentYen === null ? "Rent not stated" : `${yen(room.rentYen)} rent`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const HISTORY_WORDS: Record<string, string> = {
  open: "Free",
  closed: "Not free",
  unknown: "Couldn’t tell",
};

function History({ history }: { history: HomeDetail["history"] }) {
  if (history.length === 0) return null;
  return (
    <ol className="tnum mt-2 divide-y divide-line border-y border-line text-sm">
      {history.map((entry) => (
        <li key={entry.at} className="flex justify-between gap-4 py-2">
          <span>{shortDate(entry.at)}</span>
          <span>
            {HISTORY_WORDS[entry.status] ?? entry.status}
            {entry.rentYen !== null && `, ${yen(entry.rentYen)} rent`}
          </span>
        </li>
      ))}
    </ol>
  );
}

function QuestionToAsk({ home, card }: OpenHome) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const question = useMemo(() => questionFor(home, card), [home, card]);
  const labels = {
    idle: "Copy the Japanese",
    copied: "Copied",
    failed: "Select and copy it above",
  };
  async function copy() {
    try {
      await navigator.clipboard.writeText(question.ja);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <section>
      <h3 className={HEADING}>What to ask</h3>
      <p className="mt-1 text-sm text-ink-muted">
        This covers what the advert leaves out. Matchi doesn’t send it.
      </p>
      <p
        lang="ja"
        className="mt-3 rounded-xl border border-line bg-paper-soft p-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere"
      >
        {question.ja}
      </p>
      <button className={`${btn} mt-3`} aria-live="polite" onClick={() => void copy()}>
        {labels[state]}
      </button>
      <details className="mt-1 text-sm">
        <summary className="min-h-11 cursor-pointer content-center text-ink-muted">
          Read it in English
        </summary>
        <p className="leading-relaxed whitespace-pre-line wrap-anywhere">{question.en}</p>
      </details>
    </section>
  );
}

function DetailError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="border-l-2 border-brick pl-3 text-sm">
      <p>I couldn’t load the photos and fees. {message}</p>
      <button className={`${btn} mt-2`} onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function SheetBody({
  open,
  view,
  sessionId,
  disabled,
  actions,
}: {
  open: OpenHome;
  view: AgentStateView;
  sessionId: string | null;
  disabled: boolean;
  actions: HomeActions;
}) {
  const { detail, error, retry } = useHomeDetail(sessionId, open.home.houseId);
  // The page hears about a home that closed before this sheet does.
  const latest = view.homes?.cards[open.home.houseId];
  const loaded = detail?.card ?? open.card;
  const isLatest = latest?.roomId === loaded.roomId;
  const card = isLatest
    ? { ...loaded, status: latest.status, checking: latest.checking, confirmed: latest.confirmed }
    : loaded;
  const home = detail?.ranked ?? open.home;
  const cards = { ...view.homes?.cards, [card.houseId]: card };
  const context = homeContext(view, cards, disabled, actions, Date.now());
  const minutes = detail?.minutesByAnchor ?? home.minutesByAnchor;
  const gate = gateLine(home);
  return (
    <div className="space-y-7">
      <header>
        {card.nameJa && card.nameJa !== card.name && (
          <p lang="ja" className="text-ink-muted">
            {card.nameJa}
          </p>
        )}
        <p className="text-sm">
          <JaText text={placeLine(card)} />
        </p>
        <p className="text-sm text-ink-muted">{kindLine(card)}</p>
        <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
          <HomeTags card={card} opensOn={home.opensOn} />
        </div>
      </header>
      {detail ? <HomePhotos card={card} photos={detail.photos} /> : <HomePhoto card={card} />}
      <div className="space-y-3">
        <HomeMoney home={home} />
        <HomeReasons home={home} context={context} />
        {gate && <p className="text-sm font-semibold">{gate}.</p>}
      </div>
      {error && <DetailError message={error} onRetry={retry} />}
      {detail && <FeeTable fees={detail.fees} />}
      {!detail && !error && (
        <div role="status" aria-label="Loading the fees" className="skeleton h-80" />
      )}
      {context.anchors.length > 0 && (
        <section>
          <h3 className={HEADING}>Getting there</h3>
          <p className="mt-2 flex flex-col gap-1 text-sm">
            <Commutes minutes={minutes} anchors={context.anchors} />
          </p>
        </section>
      )}
      <section>
        <h3 className={HEADING}>Why this one?</h3>
        <div className="mt-2">
          <WhyThisOne home={home} />
        </div>
      </section>
      <FactList card={card} />
      {detail && <Rooms rooms={detail.rooms} />}
      <QuestionToAsk home={home} card={card} />
      <section>
        <h3 className={HEADING}>Source and history</h3>
        <div className="mt-2">
          <SourceLine card={card} context={context} />
        </div>
        {card.operator && <p className="text-sm text-ink-muted">Run by {card.operator}.</p>}
        {detail?.planUrl && (
          <a
            href={detail.planUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
          >
            Floor plan
            <ExternalLinkIcon className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
        {detail && <History history={detail.history} />}
      </section>
      <div className="border-t border-line pt-4">
        <HomeActionsBar home={home} card={card} context={context} />
      </div>
    </div>
  );
}

export function HomeSheet({
  open,
  view,
  sessionId,
  disabled,
  actions,
  onClose,
}: {
  open: OpenHome | null;
  view: AgentStateView | null;
  sessionId: string | null;
  disabled: boolean;
  actions: HomeActions;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!open && !!view} onClose={onClose} title={open?.card.name ?? "Home details"}>
      {open && view && (
        <SheetBody
          open={open}
          view={view}
          sessionId={sessionId}
          disabled={disabled}
          actions={actions}
        />
      )}
    </Sheet>
  );
}
