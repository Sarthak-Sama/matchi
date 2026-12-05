"use client";
import { useEffect, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { AgentController } from "../lib/useAgent";
import { confidenceMeter, hasBrief, paretoTags, plainParam } from "../lib/derive";
import { trackAreaOnce } from "../lib/areaEvents";
import { makeNameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { RelaxOption, ShortlistItem } from "../lib/types";
import { useCompare, MAX_COMPARE } from "../lib/useCompare";
import { AreaCard } from "./AreaCard";
import { CompareView } from "./CompareView";
import { YourBrief } from "./YourBrief";
import { DataSources, RelaxList } from "./Shortlist";
import { ShareOutcome } from "./ShareOutcome";
import { ShortlistMap } from "./ShortlistMap";
import { btn, btnPrimary, linkBtn } from "./ui";
const COLLAPSED_COUNT = 3;
const relaxValue = (o: RelaxOption) => (o.limit === "budget" ? yen(o.newValue) : `${o.newValue} min`);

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
  const compare = useCompare();
  const shortlist = rec?.shortlist ?? [];
  // A pinned area shows its live card while it is still on the shortlist, else its snapshot.
  const pinnedRow = agent.pinned.map((snap) => {
    const rank = shortlist.findIndex((s) => s.localityId === snap.localityId);
    return { item: shortlist[rank] ?? snap, rank };
  });
  const hiddenOnList = agent.hiddenIds.filter((id) => shortlist.some((s) => s.localityId === id));
  const pinnedIds = new Set(agent.pinned.map((p) => p.localityId));
  const rest = shortlist
    .map((item, rank) => ({ item, rank }))
    .filter(({ item }) => !agent.hiddenIds.includes(item.localityId) && !pinnedIds.has(item.localityId));
  const comparing = [...shortlist, ...agent.pinned].filter(
    (s, i, all) =>
      compare.selected.includes(s.localityId) &&
      all.findIndex((o) => o.localityId === s.localityId) === i,
  );
  // Picks that left the shortlist and the pins no longer count toward the cap; a new session starts empty.
  const { retain, clear } = compare;
  const shownKey = [...shortlist, ...agent.pinned].map((s) => s.localityId).join(",");
  useEffect(() => retain(shownKey.split(",").filter(Boolean)), [shownKey, retain]);
  useEffect(() => clear(), [agent.sessionId, clear]);
  const visibleCount = expanded ? rest.length : COLLAPSED_COUNT;
  const visibleIds = rest.slice(0, visibleCount).map(({ item }) => item.localityId);
  const visibleKey = visibleIds.join(",");
  useEffect(() => {
    visibleKey
      .split(",")
      .filter(Boolean)
      .forEach((id, rank) => trackAreaOnce("impression", agent.sessionId, id, { rank: rank + 1 }));
  }, [visibleKey, agent.sessionId]);
  // The first option that frees any area is the smallest change the engine found; it is the one to offer first.
  const bestRelax = rec?.relax?.find((o) => o.areasGained > 0);
  const otherRelax = (rec?.relax ?? []).filter((o) => o !== bestRelax);
  function applyRelax(option: RelaxOption) {
    if (!profile) return;
    const updated =
      option.limit === "budget"
        ? { ...profile, budget: { value: option.newValue, firm: profile.budget?.firm ?? true } }
        : { ...profile, commuteCap: { value: option.newValue, firm: profile.commuteCap?.firm ?? true } };
    void agent.saveProfile(updated);
  }
  function card(item: ShortlistItem, rank: number) {
    return (
      <AreaCard
        item={item}
        index={rank}
        list={shortlist}
        agent={agent}
        onDetails={() => onArea(item.localityId)}
        delta={deltas[item.localityId]}
        tags={rec ? paretoTags(rec.pareto, item.localityId) : []}
        pinned={pinnedIds.has(item.localityId)}
        onFeedback={(kind, reason) => void agent.giveFeedback(item, kind, reason)}
        compare={{
          selected: compare.selected.includes(item.localityId),
          disabled: compare.selected.length >= MAX_COMPARE,
          onToggle: () => compare.toggle(item.localityId),
        }}
      />
    );
  }
  return (
    <div className={`transition-opacity motion-reduce:transition-none ${busy ? "opacity-60" : ""}`} aria-busy={busy}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-serif text-[1.35rem]">Your shortlist</h2>
        {ready && rec && (
          <p className="tnum text-xs text-ink-muted">{rec.feasibleCount} areas fit</p>
        )}
      </div>
      {/* Always mounted so screen readers announce it when it fills; it is also what sighted readers see. */}
      <p aria-live="polite" className="text-xs text-ink-muted empty:hidden">
        {summary}
      </p>
      {ready && meter && (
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
      )}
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
      {!agent.sessionId ? (
        <div className="mt-6 space-y-3" role="status" aria-label="Loading shortlist">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-40" />
          ))}
        </div>
      ) : !ready ? (
        <div className="mt-12 border-t border-line pt-6">
          <p className="font-serif text-2xl">A little about your week first.</p>
          <ul className="my-5 space-y-4 text-sm text-ink-muted">
            {[
              [!!profile?.anchors.length, "Where you need to be"],
              [!!(profile?.budget || profile?.commuteCap), "A budget or commute limit"],
              [!!profile?.layout, "Your layout"],
            ].map(([done, label]) => (
              <li key={String(label)} className="flex gap-3">
                <span aria-hidden="true">{done ? "✓" : "□"}</span>
                {String(label)}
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
      ) : (
        <>
          <YourBrief agent={agent} onDetails={onDetails} />
          {comparing.length > 1 && (
            <div className="mt-4">
              <CompareView agent={agent} items={comparing} onClear={compare.clear} />
            </div>
          )}
          {pinnedRow.length > 0 && (
            <ul className="mt-4 space-y-3" aria-label="Pinned areas">
              {pinnedRow.map(({ item, rank }) => (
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
                  className={`space-y-3 ${pinnedRow.length ? "mt-3" : ""} ${agent.busy ? "opacity-60" : ""}`}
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
                <button className={`${linkBtn} min-h-11`} onClick={() => hiddenOnList.forEach(agent.unhide)}>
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
            <div className="mt-5 border border-line bg-warning/40 p-4">
              <p className="font-serif text-xl">Nothing fits every limit yet.</p>
              {bestRelax && (
                <button
                  type="button"
                  className={`${btnPrimary} tnum mt-3 w-full justify-between text-left`}
                  disabled={agent.busy || agent.streaming}
                  onClick={() => applyRelax(bestRelax)}
                >
                  <span>Allow up to {relaxValue(bestRelax)}</span>
                  <span>+{bestRelax.areasGained} areas</span>
                </button>
              )}
              {otherRelax.length > 0 && (
                <>
                  <p className="mt-3 text-xs text-ink-muted">{bestRelax ? "Or" : "Options"}</p>
                  <RelaxList
                    options={otherRelax}
                    disabled={agent.busy || agent.streaming}
                    onApply={applyRelax}
                  />
                </>
              )}
              {rec.shortlist.length === 0 && (
                <p className="mt-3 text-xs text-ink-muted">
                  {rec.excluded.nullRent + rec.excluded.nullLifestyle + rec.excluded.missingAccess}{" "}
                  areas have missing data.
                </p>
              )}
              <button className={`${btn} mt-3`} onClick={onDetails}>
                Edit details
              </button>
            </div>
          )}
        </>
      )}
      {ready && rec && <ShareOutcome agent={agent} />}
      <DataSources />
    </div>
  );
}
