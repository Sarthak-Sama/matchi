"use client";
import { useEffect } from "react";
import { GoogleMapsLink } from "../../components/GoogleMapsLink";
import { trackArea, trackAreaOnce } from "../lib/areaEvents";
import { areaName, makeNameOf, preferOverNeighbour } from "../lib/evidence";
import { chanceLabel, whyLine } from "../lib/derive";
import { breakdownRows } from "../lib/explain";
import { yen } from "../lib/format";
import type { ShortlistItem } from "../lib/types";
import type { AgentController } from "../lib/useAgent";
import { useAreaProfile } from "../lib/useAreaProfile";
import { useCompare } from "../lib/useCompare";
import { AreaActions } from "./AreaActions";
import { AreaFacts, SafetyChips } from "./AreaParts";
import { AreaLife } from "./AreaLife";
import { BreakdownBars } from "./BreakdownBars";
import { ConfidenceNotes } from "./ConfidenceNotes";
import { ExplanationBody } from "./ExplanationTurn";
import { Sheet } from "./Sheet";

export type AreaSheetAgent = Pick<
  AgentController,
  "sessionId" | "view" | "busy" | "streaming" | "explanation" | "addEvidence" | "whyNot"
>;

export function AreaSheet({
  agent,
  item,
  onClose,
}: {
  agent: AreaSheetAgent;
  item: ShortlistItem | null;
  onClose: () => void;
}) {
  const compare = useCompare();
  const openedId = item?.localityId;
  const profile = useAreaProfile(openedId);
  useEffect(() => {
    if (openedId) trackAreaOnce("open", agent.sessionId, openedId);
  }, [openedId, agent.sessionId]);

  const list = agent.view?.recommendation?.shortlist ?? [];
  const current = list.find((s) => s.localityId === openedId) ?? item;
  const index = list.findIndex((s) => s.localityId === current?.localityId);
  const neighbour = list[index + 1] ?? list[index - 1];

  return (
    <Sheet
      open={!!item}
      onClose={onClose}
      title={current ? areaName(current) : "Area details"}
      titleLang={current && current.nameJa === areaName(current) ? "ja" : undefined}
    >
      {current && (
        <div className="space-y-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <p className="label-utility text-ink-muted">
                {current.wardNameEn}
                {index >= 0 ? ` · Rank ${index + 1}` : ""}
              </p>
              <GoogleMapsLink
                lat={current.lat}
                lon={current.lon}
                name={areaName(current)}
                onClick={() => trackArea("map_click", agent.sessionId, current.localityId)}
              />
            </div>
            {current.nameJa !== areaName(current) && (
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
          <BreakdownBars rows={breakdownRows(current.breakdown)} total={current.breakdown.total} />
          <AreaLife state={profile} />
          <section className="border-t border-line pt-4">
            <h3 className="font-serif text-xl">Cost if I’ve misread you</h3>
            <p className="mt-2 text-sm leading-relaxed">
              If I’m wrong about you, picking this could cost about {yen(current.regretYen)} a month.
            </p>
            <p className="mt-2 text-sm text-ink-muted">
              Travel {current.monthlyTravelHours.toFixed(1)} h a month.
            </p>
          </section>
          <ConfidenceNotes
            confidence={current.confidence}
            similarCount={current.similarNearby?.length ?? 0}
          />
          <AreaActions
            item={current}
            index={index}
            sessionId={agent.sessionId}
            layout={agent.view?.profile?.layout}
            disabled={agent.busy || agent.streaming}
            prefer={preferOverNeighbour(list, index)}
            neighbour={neighbour}
            comparedIds={compare.selected}
            onPrefer={(evidence) => void agent.addEvidence([evidence])}
            onWhyNot={() => void agent.whyNot(current.localityId)}
            onToggleCompare={() => compare.toggle(current.localityId)}
          />
          {agent.explanation && (
            <div className="border-t border-line pt-4 text-sm leading-relaxed" aria-live="polite">
              <ExplanationBody ex={agent.explanation} names={makeNameOf([...list, current])} />
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
