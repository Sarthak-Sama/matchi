"use client";
import { StationStamps } from "./StationStamps";
import { useEffect } from "react";
import { GoogleMapsLink } from "../../components/GoogleMapsLink";
import { trackArea, trackAreaOnce } from "../lib/areaEvents";
import { areaName, makeNameOf, preferOverNeighbour } from "../lib/evidence";
import { chanceLabel, whyLine } from "../lib/derive";
import { breakdownRows } from "../lib/explain";
import { yen } from "../lib/format";
import type { Explanation } from "../lib/agentState";
import type { AgentStateView, Evidence, ShortlistItem } from "../lib/types";
import { useAreaProfile } from "../lib/useAreaProfile";
import { useCompare } from "../lib/useCompare";
import { AreaActions } from "./AreaActions";
import { AreaFacts, SafetyChips } from "./AreaParts";
import { AreaLife } from "./AreaLife";
import { BreakdownBars } from "./BreakdownBars";
import { ConfidenceNotes } from "./ConfidenceNotes";
import { ExplanationBody } from "./ExplanationTurn";
import { Sheet } from "./Sheet";

function AreaSummary({
  current,
  list,
  rank,
  nameIsJapanese,
  sessionId,
}: {
  current: ShortlistItem;
  list: ShortlistItem[];
  rank: number;
  nameIsJapanese: boolean;
  sessionId: string | null;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="label-utility text-ink-muted">
          {current.wardNameEn}
          {rank >= 0 ? ` · Rank ${rank + 1}` : ""}
        </p>
        <GoogleMapsLink
          lat={current.lat}
          lon={current.lon}
          name={areaName(current)}
          onClick={() => trackArea("map_click", sessionId, current.localityId)}
        />
      </div>
      {!nameIsJapanese && (
        <p lang="ja" className="mt-1 text-sm text-ink-muted">
          {current.nameJa}
        </p>
      )}
      <AreaFacts item={current} />
      <SafetyChips safety={current.safety} />
      <p className="mt-3 text-sm leading-relaxed">{whyLine(current, list)}</p>
      <p className="mt-2 text-xs text-ink-muted">
        Chance this is your best fit: {chanceLabel(current.pBest)}
      </p>
    </div>
  );
}

function MisreadCost({ item }: { item: ShortlistItem }) {
  return (
    <section className="border-t border-line pt-4">
      <h3 className="font-serif text-xl">Cost if I’ve misread you</h3>
      <p className="mt-2 text-sm leading-relaxed">
        If I’m wrong about you, picking this could cost about {yen(item.regretYen)} a month.
      </p>
      <p className="mt-2 text-sm text-ink-muted">
        Travel {item.monthlyTravelHours.toFixed(1)} h a month.
      </p>
    </section>
  );
}

export function AreaSheet({
  sessionId,
  view,
  disabled,
  explanation,
  item,
  onAddEvidence,
  onWhyNot,
  onClose,
}: {
  sessionId: string | null;
  view: AgentStateView | null;
  disabled: boolean;
  explanation: Explanation | null;
  item: ShortlistItem | null;
  onAddEvidence: (items: Evidence[]) => Promise<boolean>;
  onWhyNot: (localityId: string) => Promise<void>;
  onClose: () => void;
}) {
  const compare = useCompare();
  const openedId = item?.localityId;
  const profile = useAreaProfile(openedId);
  useEffect(() => {
    if (openedId) trackAreaOnce("open", sessionId, openedId);
  }, [openedId, sessionId]);

  const list = view?.recommendation?.shortlist ?? [];
  const current = list.find((s) => s.localityId === openedId) ?? item;
  const index = list.findIndex((s) => s.localityId === current?.localityId);
  const neighbour = list[index + 1] ?? list[index - 1];
  const nameIsJapanese = !!current && current.nameJa === areaName(current);

  return (
    <Sheet
      open={!!item}
      onClose={onClose}
      title={current ? areaName(current) : "Area details"}
      titleLang={nameIsJapanese ? "ja" : undefined}
    >
      {current && (
        <div className="space-y-6">
          <AreaSummary
            current={current}
            list={list}
            rank={index}
            nameIsJapanese={nameIsJapanese}
            sessionId={sessionId}
          />
          <StationStamps area={current} />
          <BreakdownBars rows={breakdownRows(current.breakdown)} total={current.breakdown.total} />
          <AreaLife state={profile} />
          <MisreadCost item={current} />
          <ConfidenceNotes
            confidence={current.confidence}
            similarCount={current.similarNearby?.length ?? 0}
          />
          <AreaActions
            item={current}
            index={index}
            sessionId={sessionId}
            layout={view?.profile?.layout}
            disabled={disabled}
            prefer={preferOverNeighbour(list, index)}
            neighbour={neighbour}
            comparedIds={compare.selected}
            onPrefer={(evidence) => void onAddEvidence([evidence])}
            onWhyNot={() => void onWhyNot(current.localityId)}
            onToggleCompare={() => compare.toggle(current.localityId)}
          />
          {explanation && (
            <div className="border-t border-line pt-4 text-sm leading-relaxed" aria-live="polite">
              <ExplanationBody ex={explanation} names={makeNameOf([...list, current])} />
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
