"use client";
import { StationStamps } from "./StationStamps";
import { useEffect } from "react";
import { ExternalLinkIcon } from "../../components/icons";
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

function AreaStreetView({ area }: { area: ShortlistItem }) {
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY?.trim();
  const location = [area.lat, area.lon].join(",");
  const name = areaName(area);
  return (
    <div className="mt-2 mb-2">
      {key && (
        <iframe
          title={`Street View near ${name}`}
          src={`https://www.google.com/maps/embed/v1/streetview?${new URLSearchParams({ key, location, radius: "250", source: "outdoor" })}`}
          className="aspect-video min-h-[200px] w-full rounded-2xl border-0 bg-sage"
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      )}
      <a
        href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(location)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open Street View near ${name} in a new tab`}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-moss underline decoration-line-strong underline-offset-4 hover:text-vermilion-deep"
      >
        Explore nearby streets
        <ExternalLinkIcon className="size-3.5" />
      </a>
    </div>
  );
}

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
      <AreaStreetView area={current} />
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
