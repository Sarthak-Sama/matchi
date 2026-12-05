"use client";
import { useEffect, useMemo, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { AgentController } from "../lib/useAgent";
import { confidenceMeter, hasBrief, paretoTags, plainParam } from "../lib/derive";
import { trackAreaOnce } from "../lib/areaEvents";
import { makeNameOf } from "../lib/evidence";
import { deriveShortlistRows } from "../lib/shortlistView";
import type { AgentStateView, ShortlistItem } from "../lib/types";
import { useCompare, MAX_COMPARE } from "../lib/useCompare";
import { AreaCard } from "./AreaCard";
import { BriefChecklist } from "./BriefChecklist";
import { CompareView } from "./CompareView";
import { ConfidenceMeter } from "./ConfidenceMeter";
import { DataSources } from "./DataSources";
import { NothingFitsNotice } from "./NothingFitsNotice";
import { ShortlistMap } from "./ShortlistMap";
import { YourBrief } from "./YourBrief";
import { linkBtn } from "./ui";

const COLLAPSED_COUNT = 3;
const NO_ITEMS: ShortlistItem[] = [];

export type ShortlistActions = Pick<
  AgentController,
  "giveFeedback" | "unhide" | "saveProfile" | "removeEvidence" | "setEvidenceStrength"
>;

export function ShortlistPane({
  view,
  sessionId,
  pinned,
  hiddenIds,
  engineBusy,
  streaming,
  actions,
  onDetails,
  onArea,
  deltas,
  summary,
}: {
  view: AgentStateView | null;
  sessionId: string | null;
  pinned: ShortlistItem[];
  hiddenIds: string[];
  engineBusy: boolean;
  /** A turn is running: the shortlist may change under the reader. */
  streaming: boolean;
  actions: ShortlistActions;
  onDetails: () => void;
  onArea: (id: string) => void;
  deltas: Record<string, number | "New">;
  summary: string;
}) {
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const rec = view?.recommendation;
  const profile = view?.profile;
  const ready = hasBrief(profile);
  const meter = rec ? confidenceMeter(rec) : null;
  const names = makeNameOf(rec?.shortlist ?? []);
  const compare = useCompare();
  const shortlist = rec?.shortlist ?? NO_ITEMS;
  const { pinnedRows, pinnedIds, rest, hiddenOnList, comparing } = useMemo(
    () => deriveShortlistRows({ shortlist, pinned, hiddenIds, compared: compare.selected }),
    [shortlist, pinned, hiddenIds, compare.selected],
  );
  const disabled = engineBusy || streaming;

  // Picks that left the shortlist and the pins no longer count toward the cap; a new session starts empty.
  const { retain, clear } = compare;
  const shownIds = useMemo(
    () => [...shortlist, ...pinned].map((s) => s.localityId),
    [shortlist, pinned],
  );
  useEffect(() => retain(shownIds), [shownIds, retain]);
  useEffect(() => clear(), [sessionId, clear]);

  const visibleIds = useMemo(
    () => rest.slice(0, expanded ? rest.length : COLLAPSED_COUNT).map(({ item }) => item.localityId),
    [rest, expanded],
  );
  useEffect(() => {
    visibleIds.forEach((id, rank) => trackAreaOnce("impression", sessionId, id, { rank: rank + 1 }));
  }, [visibleIds, sessionId]);

  function card(item: ShortlistItem, rank: number) {
    return (
      <AreaCard
        item={item}
        index={rank}
        list={shortlist}
        sessionId={sessionId}
        disabled={disabled}
        onDetails={() => onArea(item.localityId)}
        delta={deltas[item.localityId]}
        tags={rec ? paretoTags(rec.pareto, item.localityId) : []}
        pinned={pinnedIds.has(item.localityId)}
        onFeedback={(kind, reason) => void actions.giveFeedback(item, kind, reason)}
        compare={{
          selected: compare.selected.includes(item.localityId),
          disabled: compare.selected.length >= MAX_COMPARE,
          onToggle: () => compare.toggle(item.localityId),
        }}
      />
    );
  }

  function content() {
    if (!sessionId) {
      return (
        <div className="mt-6 space-y-3" role="status" aria-label="Loading shortlist">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-40" />
          ))}
        </div>
      );
    }
    if (!ready) return <BriefChecklist profile={profile} onDetails={onDetails} />;
    return (
      <>
        <YourBrief
          profile={profile}
          evidence={view?.evidence ?? []}
          names={names}
          locked={disabled}
          onRemove={(item) => void actions.removeEvidence(item)}
          onSetStrength={(id, strength) => void actions.setEvidenceStrength(id, strength)}
          onDetails={onDetails}
        />
        {comparing.length > 1 && (
          <div className="mt-4">
            <CompareView
              sessionId={sessionId}
              anchors={profile?.anchors ?? []}
              items={comparing}
              onClear={compare.clear}
            />
          </div>
        )}
        {pinnedRows.length > 0 && (
          <ul className="mt-4 space-y-3" aria-label="Pinned areas">
            {pinnedRows.map(({ item, rank }) => (
              <li
                key={item.localityId}
                data-testid="shortlist-card"
                className="border border-line-strong bg-paper-soft p-4"
              >
                {card(item, rank)}
              </li>
            ))}
          </ul>
        )}
        {rec && rest.length > 0 && (
          <>
            <LayoutGroup>
              <ul
                aria-busy={engineBusy}
                className={`space-y-3 ${pinnedRows.length ? "mt-3" : ""} ${engineBusy ? "opacity-60" : ""}`}
              >
                {rest.map(({ item, rank }, i) => (
                  <motion.li
                    layout={reduced ? false : "position"}
                    transition={{ duration: reduced ? 0 : 0.36, ease: [0.22, 0.61, 0.36, 1] }}
                    hidden={!expanded && i >= COLLAPSED_COUNT}
                    key={item.localityId}
                    data-testid="shortlist-card"
                    className={`border border-line bg-paper-soft p-4 ${rank === 0 ? "border-t-2 border-t-ink" : ""}`}
                  >
                    {card(item, rank)}
                  </motion.li>
                ))}
              </ul>
            </LayoutGroup>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              {rest.length > COLLAPSED_COUNT ? (
                <button className={`${linkBtn} min-h-11`} onClick={() => setExpanded(!expanded)}>
                  {expanded ? "Show fewer" : `Show ${rest.length - COLLAPSED_COUNT} more`}
                </button>
              ) : (
                <span />
              )}
              <button className={`${linkBtn} min-h-11`} onClick={() => setShowMap(!showMap)}>
                {showMap ? "Hide map" : "Show on map"}
              </button>
            </div>
            {hiddenOnList.length > 0 && (
              <button
                className={`${linkBtn} min-h-11`}
                onClick={() => hiddenOnList.forEach(actions.unhide)}
              >
                Show {hiddenOnList.length} hidden
              </button>
            )}
            {showMap && (
              <ShortlistMap
                shortlist={rec.shortlist}
                anchor={profile?.anchors[0]}
                onSelect={onArea}
              />
            )}
          </>
        )}
        {rec?.alternative && (
          <p className="mt-4 text-xs leading-relaxed text-ink-muted">
            Not sure?{" "}
            <strong className="font-medium text-ink">{names(rec.alternative.localityId)}</strong> can
            come out on top if your priorities around {plainParam(rec.alternative.param)} change.
          </p>
        )}
        {rec && (rec.shortlist.length === 0 || !!rec.relax?.length) && (
          <NothingFitsNotice
            rec={rec}
            profile={profile}
            disabled={disabled}
            onSaveProfile={(updated) => void actions.saveProfile(updated)}
            onDetails={onDetails}
          />
        )}
      </>
    );
  }

  return (
    <div
      className={`transition-opacity motion-reduce:transition-none ${streaming ? "opacity-60" : ""}`}
      aria-busy={streaming}
    >
      <p className="sr-only" aria-live="polite">
        {summary}
      </p>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-[1.35rem]">Your shortlist</h2>
        {ready && rec && <p className="tnum text-xs text-ink-muted">{rec.feasibleCount} areas fit</p>}
      </div>
      {ready && meter && <ConfidenceMeter steps={meter.steps} caption={meter.caption} />}
      {ready && !profile?.anchors.length && (
        <p className="mt-3 text-xs text-ink-muted">Ranked without a commute yet.</p>
      )}
      {engineBusy && rec && (
        <div role="status" aria-label="Updating your shortlist" className="skeleton mt-3 h-0.5 w-full" />
      )}
      {content()}
      <DataSources />
    </div>
  );
}
