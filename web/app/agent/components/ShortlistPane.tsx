"use client";
import { useEffect, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { confidenceMeter, hasBrief, paretoTags, plainParam } from "../lib/derive";
import { trackAreaOnce } from "../lib/areaEvents";
import { makeNameOf } from "../lib/evidence";
import { applyRelax } from "../lib/profile";
import { MAX_COMPARE, type AgentController } from "../lib/useAgent";
import type { Profile, Recommendation, RelaxOption, ShortlistItem } from "../lib/types";
import { AreaCard } from "./AreaCard";
import { CompareView } from "./CompareView";
import { YourBrief } from "./YourBrief";
import { DataSources, RelaxList } from "./Shortlist";
import { ShareOutcome } from "./ShareOutcome";
import { ShortlistMap } from "./ShortlistMap";
import { btn, linkBtn } from "./ui";

const COLLAPSED_COUNT = 3;

function ConfidenceMeter({ meter }: { meter: ReturnType<typeof confidenceMeter> }) {
  return (
    <div className="mt-3 text-[11px] text-ink-muted">
      <p>How well I know you</p>
      <div className="mt-1.5 flex items-center gap-2">
        <span role="img" aria-label={`${meter.steps} of 5`} className="flex gap-1">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className={`h-1 w-2.5 transition-colors duration-300 motion-reduce:transition-none ${i < meter.steps ? "bg-moss" : "bg-line"}`}
            />
          ))}
        </span>
        {meter.caption}
      </div>
    </div>
  );
}

function ShortlistLoading() {
  return (
    <div className="mt-6 space-y-3" role="status" aria-label="Loading shortlist">
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton h-40" />
      ))}
    </div>
  );
}

function ShortlistEmpty({
  profile,
  onDetails,
}: {
  profile: Profile | undefined;
  onDetails: () => void;
}) {
  const checklist = [
    { done: !!profile?.anchors.length, label: "Where you need to be" },
    { done: !!(profile?.budget || profile?.commuteCap), label: "A budget or commute limit" },
    { done: !!profile?.layout, label: "Your layout" },
  ];
  return (
    <div className="mt-12 border-t border-line pt-6">
      <p className="font-serif text-2xl">A little about your week first.</p>
      <ul className="my-5 space-y-4 text-sm text-ink-muted">
        {checklist.map(({ done, label }) => (
          <li key={label} className="flex gap-3">
            <span aria-hidden="true">{done ? "✓" : "□"}</span>
            {label}
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-ink-muted">
        Your shortlist appears here once I know these.
      </p>
      <button className={`${linkBtn} mt-3 min-h-11`} onClick={onDetails}>
        Fill in the basics
      </button>
    </div>
  );
}

function RelaxPanel({
  rec,
  disabled,
  onApply,
  onDetails,
}: {
  rec: Recommendation;
  disabled: boolean;
  onApply: (option: RelaxOption) => void;
  onDetails: () => void;
}) {
  const missingData =
    rec.excluded.nullRent + rec.excluded.nullLifestyle + rec.excluded.missingAccess;
  return (
    <div className="mt-5 border border-line bg-warning/40 p-4">
      <p className="font-serif text-xl">Nothing fits every limit yet.</p>
      <RelaxList options={rec.relax ?? []} disabled={disabled} onApply={onApply} />
      {rec.shortlist.length === 0 && (
        <p className="mt-3 text-xs text-ink-muted">{missingData} areas have missing data.</p>
      )}
      <button className={`${btn} mt-3`} onClick={onDetails}>
        Edit details
      </button>
    </div>
  );
}

export function ShortlistPane({
  agent,
  onDetails,
  onArea,
  deltas,
  summary,
  busy = false,
}: {
  deltas: Record<string, number | "New">;
  summary: string;
  agent: AgentController;
  onDetails: () => void;
  onArea: (id: string) => void;
  /** A turn is running: the shortlist may change under the reader. */
  busy?: boolean;
}) {
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const rec = agent.view?.recommendation;
  const profile = agent.view?.profile;
  const ready = hasBrief(profile);
  const meter = rec ? confidenceMeter(rec) : null;
  const names = makeNameOf(rec?.shortlist ?? []);
  const shortlist = rec?.shortlist ?? [];
  const locked = agent.busy || agent.streaming;
  const pinnedIds = new Set(agent.pinned.map((p) => p.localityId));
  // A pinned area shows its live card while it is still on the shortlist, else its snapshot.
  const pinnedRows = agent.pinned.map((snap) => {
    const rank = shortlist.findIndex((s) => s.localityId === snap.localityId);
    return { item: shortlist[rank] ?? snap, rank };
  });
  const hiddenOnList = agent.hiddenIds.filter((id) => shortlist.some((s) => s.localityId === id));
  const rest = shortlist
    .map((item, rank) => ({ item, rank }))
    .filter(
      ({ item }) => !agent.hiddenIds.includes(item.localityId) && !pinnedIds.has(item.localityId),
    );
  const visibleIds = rest
    .slice(0, expanded ? rest.length : COLLAPSED_COUNT)
    .map(({ item }) => item.localityId);

  useEffect(() => {
    visibleIds.forEach((id, rank) =>
      trackAreaOnce("impression", agent.sessionId, id, { rank: rank + 1 }),
    );
  }, [visibleIds, agent.sessionId]);

  function card(item: ShortlistItem, rank: number) {
    return (
      <AreaCard
        item={item}
        index={rank}
        list={shortlist}
        sessionId={agent.sessionId}
        locked={locked}
        onDetails={() => onArea(item.localityId)}
        delta={deltas[item.localityId]}
        tags={rec ? paretoTags(rec.pareto, item.localityId) : []}
        pinned={pinnedIds.has(item.localityId)}
        onFeedback={(kind, reason) => void agent.giveFeedback(item, kind, reason)}
        compare={{
          selected: agent.comparing.some((s) => s.localityId === item.localityId),
          disabled: agent.comparing.length >= MAX_COMPARE,
          onToggle: () => agent.toggleCompare(item.localityId),
        }}
      />
    );
  }

  function body() {
    if (!agent.sessionId) return <ShortlistLoading />;
    if (!ready) return <ShortlistEmpty profile={profile} onDetails={onDetails} />;
    return (
      <>
        <YourBrief agent={agent} onDetails={onDetails} />
        {agent.comparing.length > 1 && (
          <div className="mt-4">
            <CompareView
              sessionId={agent.sessionId}
              anchors={profile?.anchors ?? []}
              items={agent.comparing}
              onClear={agent.clearCompare}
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
                aria-busy={agent.busy}
                className={`space-y-3 ${pinnedRows.length ? "mt-3" : ""} ${agent.busy ? "opacity-60" : ""}`}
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
                onClick={() => agent.showHidden(hiddenOnList)}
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
            <strong className="font-medium text-ink">{names(rec.alternative.localityId)}</strong>{" "}
            can come out on top if your priorities around {plainParam(rec.alternative.param)}{" "}
            change.
          </p>
        )}
        {rec && (rec.shortlist.length === 0 || !!rec.relax?.length) && (
          <RelaxPanel
            rec={rec}
            disabled={locked}
            onApply={(option) => {
              if (profile) void agent.saveProfile(applyRelax(profile, option));
            }}
            onDetails={onDetails}
          />
        )}
      </>
    );
  }

  return (
    <div
      className={`transition-opacity motion-reduce:transition-none ${busy ? "opacity-60" : ""}`}
      aria-busy={busy}
    >
      <p className="sr-only" aria-live="polite">
        {summary}
      </p>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-[1.35rem]">Your shortlist</h2>
        {ready && rec && (
          <p className="tnum text-xs text-ink-muted">{rec.feasibleCount} areas fit</p>
        )}
      </div>
      {ready && meter && <ConfidenceMeter meter={meter} />}
      {ready && !profile?.anchors.length && (
        <p className="mt-3 text-xs text-ink-muted">Ranked without a commute yet.</p>
      )}
      {agent.busy && rec && (
        <div
          role="status"
          aria-label="Updating your shortlist"
          className="skeleton mt-3 h-0.5 w-full"
        />
      )}
      {body()}
      {ready && rec && (
        <ShareOutcome
          key={agent.sessionId}
          sessionId={agent.sessionId}
          busy={agent.busy}
          evidence={agent.view?.evidence ?? []}
          shortlist={shortlist}
          pinned={agent.pinned}
        />
      )}
      <DataSources />
    </div>
  );
}
