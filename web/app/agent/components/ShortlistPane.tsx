"use client";
import { useEffect, useMemo, useState } from "react";
import { MAX_SHOWN_HOMES } from "@tokyo/shared";
import { confidenceMeter, hasBrief } from "../lib/derive";
import { makeNameOf } from "../lib/evidence";
import type {
  AgentStateView,
  LoggedEvidence,
  Profile,
  Recommendation,
  ShortlistItem,
} from "../lib/types";
import { isHomeEvidence } from "../lib/homes";
import { useCompare } from "../lib/useCompare";
import type { HomeActions } from "../lib/useHomes";
import { ConfidenceMeter } from "./ConfidenceMeter";
import { DataSources } from "./DataSources";
import { HomesLoading } from "./homes/HomesNotice";
import { HomesPane } from "./homes/HomesPane";
import type { OpenHome } from "./homes/HomeSheet";
import { ShareOutcome, TookOneOfThese, useSharedOutcome } from "./ShareOutcome";
import { ShortlistBody, type ShortlistActions } from "./ShortlistBody";
import { YourBrief } from "./YourBrief";

const NO_ITEMS: ShortlistItem[] = [];
const NO_EVIDENCE: LoggedEvidence[] = [];

function useCompareRetention(
  shortlist: ShortlistItem[],
  pinned: ShortlistItem[],
  sessionId: string | null,
) {
  const { retain, clear } = useCompare();
  const shownIds = useMemo(
    () => [...shortlist, ...pinned].map((s) => s.localityId),
    [shortlist, pinned],
  );
  useEffect(() => retain(shownIds), [shownIds, retain]);
  useEffect(() => clear(), [sessionId, clear]);
}

function ShortlistStatus({
  rec,
  profile,
  engineBusy,
  summary,
}: {
  rec: Recommendation | null | undefined;
  profile: Profile | undefined;
  engineBusy: boolean;
  summary: string;
}) {
  const ready = hasBrief(profile);
  const meter = rec ? confidenceMeter(rec) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-bold tracking-editorial">Your shortlist</h2>
        {ready && rec && (
          <p className="tnum text-xs text-ink-muted">{rec.feasibleCount} areas fit</p>
        )}
      </div>
      {/* Always mounted so screen readers announce it when it fills; it is also what sighted readers see. */}
      <p aria-live="polite" className="text-xs text-ink-muted empty:hidden">
        {summary}
      </p>
      {ready && meter && <ConfidenceMeter steps={meter.steps} caption={meter.caption} />}
      {ready && !profile?.anchors.length && (
        <p className="mt-3 text-xs text-ink-muted">Ranked without a commute yet.</p>
      )}
      {engineBusy && rec && (
        <div
          role="status"
          aria-label="Updating your shortlist"
          className="skeleton mt-3 h-0.5 w-full"
        />
      )}
    </>
  );
}

function ShortlistSkeleton() {
  return (
    <div className="mt-6 space-y-3" role="status" aria-label="Loading shortlist">
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton h-40" />
      ))}
    </div>
  );
}

export type ShortlistTab = "areas" | "homes";

const TABS: { id: ShortlistTab; label: string }[] = [
  { id: "areas", label: "Areas" },
  { id: "homes", label: "Homes" },
];

function TabSwitch({ tab, onTab }: { tab: ShortlistTab; onTab: (tab: ShortlistTab) => void }) {
  return (
    <div
      role="group"
      aria-label="Show areas or homes"
      className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-line/70 p-1"
    >
      {TABS.map(({ id, label }) => (
        <button
          key={id}
          aria-pressed={tab === id}
          className={`min-h-11 rounded-lg text-sm font-semibold ${tab === id ? "bg-ink text-paper" : "hover:bg-sage/70"}`}
          onClick={() => onTab(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export interface HomesProps {
  actions: HomeActions;
  orderChanged: boolean;
  step: string | null;
  onOpen: (open: OpenHome) => void;
  onOpenToAsk: (houseId: string) => void;
  onAsk: ((text: string) => void) | null;
}

function HomesTab({
  view,
  sessionId,
  busy,
  streaming,
  areaActions,
  homes,
  onDetails,
  onShown,
}: {
  view: AgentStateView;
  sessionId: string;
  busy: boolean;
  streaming: boolean;
  areaActions: ShortlistActions;
  homes: HomesProps;
  onDetails: () => void;
  onShown: (houseIds: string[]) => void;
}) {
  const disabled = busy || streaming;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-bold tracking-editorial">Homes for you</h2>
        {view.homes && (
          <p className="tnum text-xs text-ink-muted">
            {view.homes.recommendation.total.toLocaleString("en-US")} fit
          </p>
        )}
      </div>
      {hasBrief(view.profile) && (
        <YourBrief
          profile={view.profile}
          evidence={view.evidence.filter((item) => !isHomeEvidence(item))}
          names={makeNameOf(view.recommendation?.shortlist ?? [])}
          locked={disabled}
          onRemove={(item) => void areaActions.onRemoveEvidence(item)}
          onSetStrength={(id, strength) => void areaActions.onSetStrength(id, strength)}
          onDetails={onDetails}
        />
      )}
      {view.homes ? (
        <HomesPane
          view={view}
          homes={view.homes}
          sessionId={sessionId}
          orderChanged={homes.orderChanged}
          disabled={disabled}
          actions={homes.actions}
          onOpen={(home, card) => homes.onOpen({ home, card })}
          onAsk={homes.onAsk}
          onOpenToAsk={homes.onOpenToAsk}
          onDetails={onDetails}
          onShown={onShown}
        />
      ) : (
        <HomesLoading step={homes.step} />
      )}
    </>
  );
}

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
  tab,
  onTab,
  homes,
}: {
  view: AgentStateView | null;
  sessionId: string | null;
  pinned: ShortlistItem[];
  hiddenIds: string[];
  engineBusy: boolean;
  streaming: boolean;
  actions: ShortlistActions;
  onDetails: () => void;
  onArea: (id: string) => void;
  deltas: Record<string, number | "New">;
  summary: string;
  tab: ShortlistTab | null;
  onTab: (tab: ShortlistTab) => void;
  homes: HomesProps;
}) {
  const rec = view?.recommendation;
  const profile = view?.profile;
  const ready = hasBrief(profile);
  const shortlist = rec?.shortlist ?? NO_ITEMS;
  useCompareRetention(shortlist, pinned, sessionId);
  const [shownHomes, setShownHomes] = useState<string[]>([]);
  const areHomesShown = tab === "homes" && view?.homes != null;
  const outcome = useSharedOutcome({
    sessionId,
    busy: engineBusy || streaming,
    evidence: view?.evidence ?? NO_EVIDENCE,
    shortlist,
    pinned,
    shownHomes: areHomesShown ? shownHomes.slice(0, MAX_SHOWN_HOMES) : null,
  });

  if (tab === "homes" && view && sessionId)
    return (
      <div
        className={`transition-opacity motion-reduce:transition-none ${streaming && view.homes ? "opacity-60" : ""}`}
        aria-busy={streaming}
      >
        <TabSwitch tab={tab} onTab={onTab} />
        <TookOneOfThese outcome={outcome} />
        <HomesTab
          view={view}
          sessionId={sessionId}
          busy={engineBusy}
          streaming={streaming}
          areaActions={actions}
          homes={homes}
          onDetails={onDetails}
          onShown={setShownHomes}
        />
        <ShareOutcome outcome={outcome} />
      </div>
    );

  return (
    <div
      className={`transition-opacity motion-reduce:transition-none ${streaming ? "opacity-60" : ""}`}
      aria-busy={streaming}
    >
      {tab && <TabSwitch tab={tab} onTab={onTab} />}
      <TookOneOfThese outcome={outcome} />
      <ShortlistStatus rec={rec} profile={profile} engineBusy={engineBusy} summary={summary} />
      {sessionId && (
        <ShortlistBody
          view={view}
          sessionId={sessionId}
          pinned={pinned}
          hiddenIds={hiddenIds}
          engineBusy={engineBusy}
          disabled={engineBusy || streaming}
          actions={actions}
          deltas={deltas}
          onDetails={onDetails}
          onArea={onArea}
        />
      )}
      {!sessionId && <ShortlistSkeleton />}
      {ready && rec && <ShareOutcome outcome={outcome} />}
      <DataSources />
    </div>
  );
}
