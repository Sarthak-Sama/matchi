"use client";
import { motion, useReducedMotion } from "motion/react";
import { useId, useState, type KeyboardEvent } from "react";
import type { Explanation } from "../lib/agentState";
import { confidenceMeter } from "../lib/derive";
import { makeNameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { TraceEntry } from "../lib/trace";
import type { AgentStateView, Evidence, LoggedEvidence, Recommendation } from "../lib/types";
import { BeliefPanel } from "./BeliefPanel";
import { EngineControls } from "./EngineControls";
import { HomesLeftOut } from "./homes/HomesNotice";
import { Excluded } from "./Excluded";
import { RemovedChips } from "./RemovedChips";
import { Sheet } from "./Sheet";
import { Trace } from "./Trace";
import { btn, btnPrimary } from "./ui";

export interface FineTuneActions {
  onAddEvidence: (items: Evidence[]) => Promise<boolean>;
  onWhyNot: (localityId: string) => Promise<void>;
  onCompare: (a: string, b: string) => Promise<void>;
  onRecommend: () => Promise<void>;
  onRelax: () => Promise<void>;
  onPutBack: (item: LoggedEvidence) => Promise<void>;
}

function RiskLine({ rec }: { rec: Recommendation | null | undefined }) {
  if (!rec) {
    return (
      <p className="my-5 rounded-2xl bg-sage p-4 text-sm leading-relaxed" data-testid="risk-line">
        Add a destination to start comparing neighborhoods.
      </p>
    );
  }
  const caption =
    rec.shouldStop || rec.priorDriven
      ? confidenceMeter(rec).caption
      : "More answers would sharpen it.";
  return (
    <p className="my-5 rounded-2xl bg-sage p-4 text-sm leading-relaxed" data-testid="risk-line">
      <strong className="block text-base">How much could your pick change?</strong>
      Knowing more about your preferences could improve the match by about{" "}
      <b>{yen(rec.riskYen)} a month</b> in estimated value. {caption}
    </p>
  );
}

function FineTunePanel({
  view,
  disabled,
  busy,
  explanation,
  removed,
  actions,
}: {
  view: AgentStateView | null;
  disabled: boolean;
  busy: boolean;
  explanation: Explanation | null;
  removed: LoggedEvidence[];
  actions: FineTuneActions;
}) {
  const shortlist = view?.recommendation?.shortlist ?? [];
  // How sure it is about neighborhoods says nothing about the homes they are looking at.
  const isAboutHomes = view?.mode === "homes" && view.homes !== null;
  return (
    <>
      <EngineControls
        shortlist={shortlist}
        disabled={disabled}
        explanation={explanation}
        onAddEvidence={actions.onAddEvidence}
        onWhyNot={actions.onWhyNot}
        onCompare={actions.onCompare}
      />
      {isAboutHomes ? <div className="h-5" /> : <RiskLine rec={view?.recommendation} />}
      <div className="flex flex-wrap gap-2">
        <button className={btnPrimary} disabled={busy} onClick={() => void actions.onRecommend()}>
          Refresh shortlist
        </button>
        <button className={btn} disabled={busy} onClick={() => void actions.onRelax()}>
          Relax limits
        </button>
      </div>
      {removed.length > 0 && (
        <RemovedChips
          removed={removed}
          names={makeNameOf(shortlist)}
          busy={busy}
          onPutBack={(item) => void actions.onPutBack(item)}
        />
      )}
    </>
  );
}

function TracePanel({ sessionId, entries }: { sessionId: string | null; entries: TraceEntry[] }) {
  return (
    <>
      <Trace entries={entries} />
      <p className="mt-4 break-all font-mono text-xs">Session {sessionId ?? "not started"}</p>
      <button
        className={`${btn} mt-2`}
        disabled={!sessionId}
        onClick={() => {
          if (sessionId) void navigator.clipboard.writeText(sessionId);
        }}
      >
        Copy
      </button>
    </>
  );
}

function nextTabIndex(key: string, current: number, count: number): number | null {
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

function WorkingTabList({
  idPrefix,
  labels,
  tab,
  onSelect,
}: {
  idPrefix: string;
  labels: string[];
  tab: number;
  onSelect: (index: number) => void;
}) {
  const reduced = useReducedMotion();
  function onKeyDown(e: KeyboardEvent, current: number) {
    const next = nextTabIndex(e.key, current, labels.length);
    if (next === null) return;
    e.preventDefault();
    onSelect(next);
    document.getElementById(`${idPrefix}-tab-${next}`)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Working sections"
      className="grid grid-cols-4 shrink-0 gap-1 bg-harbor px-2 pb-3 text-cream"
    >
      {labels.map((label, i) => (
        <button
          key={label}
          role="tab"
          id={`${idPrefix}-tab-${i}`}
          aria-controls={`${idPrefix}-panel-${i}`}
          aria-selected={tab === i}
          tabIndex={tab === i ? 0 : -1}
          className={`relative isolate min-h-11 rounded-xl text-xs font-semibold hover:bg-cream/10 sm:text-sm ${tab === i ? "text-harbor" : "text-cream"}`}
          onClick={() => onSelect(i)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab === i && (
            <motion.span
              layoutId={idPrefix}
              transition={{ duration: reduced ? 0 : 0.21, ease: [0.23, 1, 0.32, 1] }}
              className="absolute inset-0 -z-10 rounded-xl bg-cream"
            />
          )}
          {label}
        </button>
      ))}
    </div>
  );
}

export function WorkingDrawer({
  view,
  sessionId,
  busy,
  explanation,
  removed,
  trace,
  actions,
  open,
  onClose,
}: {
  view: AgentStateView | null;
  sessionId: string | null;
  busy: boolean;
  explanation: Explanation | null;
  removed: LoggedEvidence[];
  trace: TraceEntry[];
  actions: FineTuneActions;
  open: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(0);
  const id = useId();
  const tabs = [
    {
      label: "Fine-tune",
      panel: (
        <FineTunePanel
          view={view}
          disabled={busy || !sessionId}
          busy={busy}
          explanation={explanation}
          removed={removed}
          actions={actions}
        />
      ),
    },
    { label: "Priorities", panel: <BeliefPanel belief={view?.belief ?? null} /> },
    {
      label: "Left out",
      panel:
        view?.mode === "homes" && view.homes ? (
          <HomesLeftOut homes={view.homes} />
        ) : view?.excluded || view?.recommendation?.excluded ? (
          <Excluded excluded={view.excluded ?? view.recommendation!.excluded} />
        ) : (
          <p>Run a search to see which areas fell outside your limits.</p>
        ),
    },
    { label: "Trace", panel: <TracePanel sessionId={sessionId} entries={trace} /> },
  ];

  return (
    <Sheet open={open} onClose={onClose} controls title="Search controls">
      <WorkingTabList idPrefix={id} labels={tabs.map((t) => t.label)} tab={tab} onSelect={setTab} />
      {tabs.map(({ label, panel }, i) => (
        <div
          key={label}
          role="tabpanel"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-sm sm:p-6 motion-safe:animate-[arrive_.2s_var(--ease-rail)]"
          id={`${id}-panel-${i}`}
          aria-labelledby={`${id}-tab-${i}`}
          hidden={tab !== i}
          tabIndex={0}
        >
          {panel}
        </div>
      ))}
    </Sheet>
  );
}
