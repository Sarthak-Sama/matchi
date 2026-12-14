"use client";
import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { paretoTags, hasBrief, plainParam } from "../lib/derive";
import { trackAreaOnce } from "../lib/areaEvents";
import { makeNameOf, type FeedbackKind, type NameOf, type Reason } from "../lib/evidence";
import { deriveShortlistRows, type ShortlistRow } from "../lib/shortlistView";
import type {
  AgentStateView,
  Anchor,
  LoggedEvidence,
  Recommendation,
  ShortlistItem,
  Strength,
} from "../lib/types";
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

interface CardContext {
  shortlist: readonly ShortlistItem[];
  rec: Recommendation | null | undefined;
  sessionId: string;
  disabled: boolean;
  deltas: Record<string, number | "New">;
  pinnedIds: ReadonlySet<string>;
  compare: ReturnType<typeof useCompare>;
  actions: ShortlistActions;
  onArea: (id: string) => void;
}

function ShortlistCard({
  item,
  rank,
  context,
}: {
  item: ShortlistItem;
  rank: number;
  context: CardContext;
}) {
  const { shortlist, rec, sessionId, disabled, deltas, pinnedIds, compare, actions, onArea } =
    context;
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

function CompareSection(props: ComponentProps<typeof CompareView>) {
  return (
    <div className="mt-4">
      <CompareView {...props} />
    </div>
  );
}

function PinnedList({ rows, context }: { rows: ShortlistRow[]; context: CardContext }) {
  return (
    <ul className="mt-4 space-y-3" aria-label="Pinned areas">
      {rows.map(({ item, rank }) => (
        <li
          key={item.localityId}
          data-testid="shortlist-card"
          className="rounded-2xl border border-line-strong bg-paper-soft p-4"
        >
          <ShortlistCard item={item} rank={rank} context={context} />
        </li>
      ))}
    </ul>
  );
}

function RankedList({
  rows,
  hasPinned,
  expanded,
  engineBusy,
  context,
}: {
  rows: ShortlistRow[];
  hasPinned: boolean;
  expanded: boolean;
  engineBusy: boolean;
  context: CardContext;
}) {
  const reduced = useReducedMotion();
  return (
    <LayoutGroup>
      <ul
        aria-busy={engineBusy}
        className={`space-y-3 ${hasPinned ? "mt-3" : ""} ${engineBusy ? "opacity-60" : ""}`}
      >
        {rows.map(({ item, rank }, i) => (
          <motion.li
            layout={reduced ? false : "position"}
            transition={{ duration: reduced ? 0 : 0.36, ease: [0.22, 0.61, 0.36, 1] }}
            hidden={!expanded && i >= COLLAPSED_COUNT}
            key={item.localityId}
            data-testid="shortlist-card"
            className={`rounded-2xl border border-line bg-paper-soft p-4 transition-colors hover:border-line-strong ${rank === 0 ? "ring-1 ring-ink" : ""}`}
          >
            <ShortlistCard item={item} rank={rank} context={context} />
          </motion.li>
        ))}
      </ul>
    </LayoutGroup>
  );
}

function ExpandToggle({
  restCount,
  expanded,
  onToggle,
}: {
  restCount: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (restCount <= COLLAPSED_COUNT) return <span />;
  return (
    <button className={`${linkBtn} min-h-11`} onClick={onToggle}>
      {expanded ? "Show fewer" : `Show ${restCount - COLLAPSED_COUNT} more`}
    </button>
  );
}

function ListControls({
  restCount,
  expanded,
  onToggleExpanded,
  showMap,
  onToggleMap,
  hiddenIds,
  onUnhide,
}: {
  restCount: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  showMap: boolean;
  onToggleMap: () => void;
  hiddenIds: string[];
  onUnhide: (id: string) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <ExpandToggle restCount={restCount} expanded={expanded} onToggle={onToggleExpanded} />
        <button className={`${linkBtn} min-h-11`} onClick={onToggleMap}>
          {showMap ? "Hide map" : "Show on map"}
        </button>
      </div>
      {hiddenIds.length > 0 && (
        <button className={`${linkBtn} min-h-11`} onClick={() => hiddenIds.forEach(onUnhide)}>
          Show {hiddenIds.length} hidden
        </button>
      )}
    </>
  );
}

function RankedSection({
  rec,
  rows,
  hasPinned,
  expanded,
  onToggleExpanded,
  showMap,
  onToggleMap,
  engineBusy,
  hiddenOnList,
  anchor,
  context,
}: {
  rec: Recommendation;
  rows: ShortlistRow[];
  hasPinned: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  showMap: boolean;
  onToggleMap: () => void;
  engineBusy: boolean;
  hiddenOnList: string[];
  anchor: Anchor | undefined;
  context: CardContext;
}) {
  return (
    <>
      <RankedList
        rows={rows}
        hasPinned={hasPinned}
        expanded={expanded}
        engineBusy={engineBusy}
        context={context}
      />
      <ListControls
        restCount={rows.length}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        showMap={showMap}
        onToggleMap={onToggleMap}
        hiddenIds={hiddenOnList}
        onUnhide={context.actions.onUnhide}
      />
      {showMap && (
        <ShortlistMap shortlist={rec.shortlist} anchor={anchor} onSelect={context.onArea} />
      )}
    </>
  );
}

function AlternativeNote({
  alternative,
  names,
}: {
  alternative: NonNullable<Recommendation["alternative"]>;
  names: NameOf;
}) {
  return (
    <p className="mt-4 text-xs leading-relaxed text-ink-muted">
      Not sure? <strong className="font-medium text-ink">{names(alternative.localityId)}</strong>{" "}
      can come out on top if your priorities around {plainParam(alternative.param)} change.
    </p>
  );
}

function useImpressions(rest: ShortlistRow[], expanded: boolean, sessionId: string) {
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
}

interface ShortlistBodyProps {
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
}: ShortlistBodyProps) {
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
  useImpressions(rest, expanded, sessionId);
  const cardContext: CardContext = {
    shortlist,
    rec,
    sessionId,
    disabled,
    deltas,
    pinnedIds,
    compare,
    actions,
    onArea,
  };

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
        <CompareSection
          sessionId={sessionId}
          anchors={profile?.anchors ?? []}
          items={comparing}
          onClear={compare.clear}
        />
      )}
      {pinnedRows.length > 0 && <PinnedList rows={pinnedRows} context={cardContext} />}
      {rec && rest.length > 0 && (
        <RankedSection
          rec={rec}
          rows={rest}
          hasPinned={pinnedRows.length > 0}
          expanded={expanded}
          onToggleExpanded={() => setExpanded(!expanded)}
          showMap={showMap}
          onToggleMap={() => setShowMap(!showMap)}
          engineBusy={engineBusy}
          hiddenOnList={hiddenOnList}
          anchor={profile?.anchors[0]}
          context={cardContext}
        />
      )}
      {rec?.alternative && <AlternativeNote alternative={rec.alternative} names={names} />}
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
