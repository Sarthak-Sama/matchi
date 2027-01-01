"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { HomeCard as Card, HomeRanked, HomesView } from "@tokyo/shared";
import { clockTime, filterableWishes, plural } from "../../lib/homes";
import { scrollInPane } from "../../lib/scroll";
import type { AgentStateView, LoggedEvidence } from "../../lib/types";
import {
  useHomeList,
  useHomeOrderNews,
  type HomeActions,
  type HomeKindTab,
} from "../../lib/useHomes";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { Tabs } from "../Tabs";
import { linkBtn } from "../ui";
import { LookStatus } from "./Doors";
import { HomeCard, type HomeContext } from "./HomeCard";
import { HomeList, REORDER } from "./HomeList";
import { HomesMap } from "./HomesMap";
import { ForOneSexOnly, LeftOut, NearMisses, NothingFits, OrderChanged } from "./HomesNotice";
import { TasteMemo } from "./TasteMemo";
import { WaitingList } from "./WaitingList";
import { Watching, WhatCameUp } from "./Watching";
import { WhereILooked } from "./WhereILooked";

const NO_EVIDENCE: LoggedEvidence[] = [];
const KIND_TABS: { id: HomeKindTab | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "houses", label: "Houses" },
  { id: "share_houses", label: "Share houses" },
];
const FACTS_AGE_MS = 60_000;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), FACTS_AGE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function homeContext(
  view: AgentStateView,
  cards: Record<string, Card>,
  disabled: boolean,
  actions: HomeActions,
  now: number,
): HomeContext {
  return {
    now,
    profile: view.profile,
    anchors: view.profile.anchors,
    evidence: view.evidence ?? NO_EVIDENCE,
    learning: view.homes?.recommendation.taste.learning ?? false,
    disabled,
    actions,
    nameOf: (houseId) => cards[houseId]?.name,
  };
}

function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

function OfflineNote({ homes }: { homes: HomesView }) {
  const online = useOnline();
  const at = useMemo(() => Date.now(), [homes]);
  if (online) return null;
  return (
    <p role="status" className="border-l-2 border-line-strong pl-3 text-sm">
      You’re offline. These are the results from {clockTime(at)}.
    </p>
  );
}

export function HomesPane({
  view,
  homes,
  sessionId,
  orderChanged,
  disabled,
  actions,
  onOpen,
  onAsk,
  onOpenToAsk,
  onDetails,
  onShown,
}: {
  view: AgentStateView;
  homes: HomesView;
  sessionId: string;
  orderChanged: boolean;
  disabled: boolean;
  actions: HomeActions;
  onOpen: (home: HomeRanked, card: Card) => void;
  onAsk: ((text: string) => void) | null;
  onOpenToAsk: (houseId: string) => void;
  onDetails: () => void;
  // Every home on the page, in order.
  onShown: (houseIds: string[]) => void;
}) {
  const reduced = useReducedMotion();
  const desktop = useMediaQuery("(min-width: 1024px)");
  const now = useNow();
  const paneRef = useRef<HTMLDivElement>(null);
  const picksHeading = useRef<HTMLHeadingElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const list = useHomeList(sessionId, homes, orderChanged);
  const { setMapOpen } = list;
  const { look, newHomes, fitting, readMore, alsoWatch } = actions.updates;
  useEffect(() => alsoWatch(list.rows), [list.rows.length, homes, alsoWatch]);
  useEffect(() => setMapOpen(desktop), [desktop, setMapOpen]);
  const news = useHomeOrderNews(sessionId, homes);

  // The picks compare every kind of home, so a tab for one kind lists that kind from the top.
  const picks = list.kind ? [] : homes.recommendation.shortlist;
  const onPage = [...picks, ...list.rows].filter((home) => list.cards[home.houseId]);
  const onPageIds = [...new Set(onPage.map((home) => home.houseId))].join(",");
  useEffect(() => onShown(onPageIds === "" ? [] : onPageIds.split(",")), [onPageIds, onShown]);
  const context = homeContext(view, list.cards, disabled, actions, now);
  const nextHome = homes.rows.find(
    (home) =>
      !home.gate &&
      !picks.some((pick) => pick.houseId === home.houseId) &&
      homes.cards[home.houseId]?.status !== "just_closed",
  );
  const nextCard = nextHome && homes.cards[nextHome.houseId];

  async function updateOrder() {
    if (await actions.updateOrder()) picksHeading.current?.focus();
  }

  function selectDot(home: HomeRanked, card: Card) {
    const target = [...(paneRef.current?.querySelectorAll<HTMLElement>("[data-home]") ?? [])].find(
      (element) => element.dataset.home === home.houseId,
    );
    if (!target) {
      onOpen(home, card);
      return;
    }
    scrollInPane(target, reduced ? "instant" : "smooth");
    target.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }

  const nothing = picks.length === 0 && homes.rows.length === 0;
  return (
    <div ref={paneRef} className="mt-5 space-y-5">
      <p aria-live="polite" className="text-[13px] text-ink-muted empty:hidden">
        {news}
      </p>
      <OfflineNote homes={homes} />
      <WhatCameUp now={now} onOpenToAsk={onOpenToAsk} />
      <TasteMemo
        sessionId={sessionId}
        taste={homes.recommendation.taste}
        evidence={context.evidence}
        disabled={disabled}
        actions={actions}
      />
      <LookStatus look={look} fitting={fitting} onReadMore={readMore} />
      {(list.kind !== undefined || homes.rows.length > 0) && (
        <Tabs
          label="Show houses or share houses"
          tabs={KIND_TABS}
          tab={list.kind ?? "all"}
          onTab={(tab) => list.setKind(tab === "all" ? undefined : tab)}
        />
      )}
      {orderChanged && (
        <OrderChanged newHomes={newHomes} disabled={disabled} onUpdate={() => void updateOrder()} />
      )}
      {nothing && <NothingFits homes={homes} onAsk={onAsk} onDetails={onDetails} />}
      {!nothing && !desktop && (
        <button
          className={`${linkBtn} min-h-11`}
          aria-expanded={list.mapOpen}
          onClick={() => setMapOpen(!list.mapOpen)}
        >
          {list.mapOpen ? "Hide map" : "Show on map"}
        </button>
      )}
      {!nothing && list.mapOpen && (
        <div className={desktop ? "homes-map-dock" : ""}>
          <HomesMap
            homes={list.dots}
            cards={list.cards}
            total={list.kind ? list.total : homes.recommendation.total}
            anchors={context.anchors}
            activeId={activeId}
            onActive={setActiveId}
            onSelect={selectDot}
          />
        </div>
      )}
      {picks.length > 0 && (
        <section aria-label="Top picks">
          <h3
            ref={picksHeading}
            tabIndex={-1}
            className="mb-3 text-xl font-semibold tracking-tight outline-none"
          >
            {picks.length === 1 ? "My pick" : `My ${picks.length === 2 ? "two" : "three"} picks`}
          </h3>
          <ForOneSexOnly picks={picks} cards={list.cards} onAsk={onAsk} />
          <LayoutGroup>
            <ol className="space-y-4">
              {picks.map((home, i) => {
                const card = list.cards[home.houseId];
                if (!card) return null;
                return (
                  <motion.li
                    key={home.houseId}
                    data-home={home.houseId}
                    data-testid="home-card"
                    layout={reduced ? false : "position"}
                    transition={REORDER}
                    onMouseEnter={() => setActiveId(home.houseId)}
                    onMouseLeave={() => setActiveId(null)}
                    onFocus={() => setActiveId(home.houseId)}
                    onBlur={() => setActiveId(null)}
                    className={`rounded-2xl border bg-paper-soft p-4 ${activeId === home.houseId ? "border-vermilion" : "border-line"}`}
                  >
                    <HomeCard
                      home={home}
                      card={card}
                      place={i + 1}
                      context={context}
                      next={
                        nextHome && nextCard
                          ? { name: nextCard.name, onOpen: () => onOpen(nextHome, nextCard) }
                          : null
                      }
                      onOpen={() => onOpen(home, card)}
                    />
                  </motion.li>
                );
              })}
            </ol>
          </LayoutGroup>
        </section>
      )}
      {!nothing && homes.coverage.homes > 0 && (
        <p className="tnum text-[13px] text-ink-muted">
          I compared {plural(homes.coverage.homes, "home")} from{" "}
          {plural(homes.coverage.sites, "site")}.
        </p>
      )}
      {!list.kind && <NearMisses homes={homes} profile={view.profile} onAsk={onAsk} />}
      <HomeList
        list={list}
        picks={picks.length}
        wishes={filterableWishes(view.profile)}
        context={context}
        activeId={activeId}
        onActive={setActiveId}
        onOpen={onOpen}
        onUpdateOrder={() => void updateOrder()}
      />
      {!nothing && <LeftOut homes={homes} profile={view.profile} onAsk={onAsk} />}
      <WaitingList waiting={homes.recommendation.waiting} cards={list.cards} />
      <Watching now={now} />
      <p className="text-sm">
        <Link
          href="/saved"
          className="inline-flex min-h-11 items-center font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
        >
          Your saved homes
        </Link>
      </p>
      <WhereILooked
        sessionId={sessionId}
        searched={JSON.stringify(view.profile)}
        actions={actions}
      />
    </div>
  );
}
