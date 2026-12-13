"use client";
import { useId, useState, type KeyboardEvent } from "react";
import type { Explanation } from "../lib/agentState";
import { confidenceMeter } from "../lib/derive";
import { makeNameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { TraceEntry } from "../lib/trace";
import type { AgentStateView, Evidence, LoggedEvidence, Recommendation } from "../lib/types";
import { BeliefPanel } from "./BeliefPanel";
import { EngineControls } from "./EngineControls";
import { Excluded } from "./Excluded";
import { RemovedChips } from "./RemovedChips";
import { Sheet } from "./Sheet";
import { Trace } from "./Trace";
import { btn } from "./ui";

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
      <p className="my-4 text-sm" data-testid="risk-line">
        Waiting for your shortlist.
      </p>
    );
  }
  const caption =
    rec.shouldStop || rec.priorDriven
      ? confidenceMeter(rec).caption
      : "More answers would sharpen it.";
  return (
    <p className="my-4 text-sm" data-testid="risk-line">
      What I still don’t know about you is worth about {yen(rec.riskYen)} a month. {caption}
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
      <RiskLine rec={view?.recommendation} />
      <div className="flex flex-wrap gap-2">
        <button className={btn} disabled={busy} onClick={() => void actions.onRecommend()}>
          Recompute shortlist
        </button>
        <button className={btn} disabled={busy} onClick={() => void actions.onRelax()}>
          Relax limits
        </button>
      </div>
      <RemovedChips
        removed={removed}
        names={makeNameOf(shortlist)}
        busy={busy}
        onPutBack={(item) => void actions.onPutBack(item)}
      />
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
      className="mb-5 flex flex-wrap border-b border-line"
    >
      {labels.map((label, i) => (
        <button
          key={label}
          role="tab"
          id={`${idPrefix}-tab-${i}`}
          aria-controls={`${idPrefix}-panel-${i}`}
          aria-selected={tab === i}
          tabIndex={tab === i ? 0 : -1}
          className={`min-h-11 px-2 text-xs ${tab === i ? "border-b-2 border-moss text-moss" : "text-ink-muted"}`}
          onClick={() => onSelect(i)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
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
    { label: "What I think matters", panel: <BeliefPanel belief={view?.belief ?? null} /> },
    { label: "Left out", panel: view?.excluded ? <Excluded excluded={view.excluded} /> : null },
    { label: "Trace", panel: <TracePanel sessionId={sessionId} entries={trace} /> },
  ];

  return (
    <Sheet open={open} onClose={onClose} title="Show the working">
      <WorkingTabList idPrefix={id} labels={tabs.map((t) => t.label)} tab={tab} onSelect={setTab} />
      {tabs.map(({ label, panel }, i) => (
        <div
          key={label}
          role="tabpanel"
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
