"use client";
import { useEffect, useMemo, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { paretoTags, hasBrief, plainParam } from "../lib/derive";
import { trackAreaOnce } from "../lib/areaEvents";
import { makeNameOf, type FeedbackKind, type Reason } from "../lib/evidence";
import { deriveShortlistRows } from "../lib/shortlistView";
import type { AgentStateView, LoggedEvidence, ShortlistItem, Strength } from "../lib/types";
import type { SaveProfile } from "../lib/useEvidenceActions";
import { useCompare, MAX_COMPARE } from "../lib/useCompare";
import { AreaCard } from "./AreaCard";
import { BriefChecklist } from "./BriefChecklist";
import { CompareView } from "./CompareView";
import { NothingFitsNotice } from "./NothingFitsNotice";
import { ShortlistMap } from "./ShortlistMap";
import { YourBrief } from "./YourBrief";
import { linkBtn } from "./ui";

const COLLAPSED_COUNT = 3;
const NO_ITEMS: ShortlistItem[] = [];

export interface ShortlistActions {
  onFeedback: (item: ShortlistItem, kind: FeedbackKind, reason?: Reason) => Promise<void>;
  onUnhide: (id: string) => void;
  onSaveProfile: SaveProfile;
  onRemoveEvidence: (item: LoggedEvidence) => Promise<void>;
  onSetStrength: (id: string, strength: Strength) => Promise<void>;
}

export function ShortlistBody({
  view,
  sessionId,
  pinned,
  hiddenIds,
  engineBusy,
  disabled,
  actions,
  deltas,
  onDetails,
  onArea,
}: {
  view: AgentStateView | null;
  sessionId: string;
  pinned: ShortlistItem[];
  hiddenIds: string[];
  engineBusy: boolean;
  disabled: boolean;
  actions: ShortlistActions;
  deltas: Record<string, number | "New">;
  onDetails: () => void;
  onArea: (id: string) => void;
}) {
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const compare = useCompare();
  const rec = view?.recommendation;
  const profile = view?.profile;
  const names = makeNameOf(rec?.shortlist ?? []);
  const shortlist = rec?.shortlist ?? NO_ITEMS;
  const { pinnedRows, pinnedIds, rest, hiddenOnList, comparing } = useMemo(
    () => deriveShortlistRows({ shortlist, pinned, hiddenIds, compared: compare.selected }),
    [shortlist, pinned, hiddenIds, compare.selected],
  );

  const visibleIds = useMemo(
    () =>
      rest.slice(0, expanded ? rest.length : COLLAPSED_COUNT).map(({ item }) => item.localityId),
    [rest, expanded],
  );
  useEffect(() => {
    visibleIds.forEach((id, rank) =>
      trackAreaOnce("impression", sessionId, id, { rank: rank + 1 }),
    );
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
        onFeedback={(kind, reason) => void actions.onFeedback(item, kind, reason)}
        compare={{
          selected: compare.selected.includes(item.localityId),
          disabled: compare.selected.length >= MAX_COMPARE,
          onToggle: () => compare.toggle(item.localityId),
        }}
      />
    );
  }

  if (!hasBrief(profile)) return <BriefChecklist profile={profile} onDetails={onDetails} />;

  return (
    <>
      <YourBrief
        profile={profile}
        evidence={view?.evidence ?? []}
        names={names}
        locked={disabled}
        onRemove={(item) => void actions.onRemoveEvidence(item)}
        onSetStrength={(id, strength) => void actions.onSetStrength(id, strength)}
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
              className="rounded-2xl border border-line-strong bg-paper-soft p-4"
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
                  className={`rounded-2xl border border-line bg-paper-soft p-4 transition-colors hover:border-line-strong ${rank === 0 ? "ring-1 ring-ink" : ""}`}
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
              onClick={() => hiddenOnList.forEach(actions.onUnhide)}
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
          onSaveProfile={(updated) => void actions.onSaveProfile(updated)}
          onDetails={onDetails}
        />
      )}
    </>
  );
}
