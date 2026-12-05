"use client";
import { useId, useState, type KeyboardEvent } from "react";
import type { AgentController } from "../lib/useAgent";
import { confidenceMeter } from "../lib/derive";
import { makeNameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { Recommendation } from "../lib/types";
import { BeliefPanel } from "./BeliefPanel";
import { EngineControls, type EngineAgent } from "./EngineControls";
import { Excluded } from "./Excluded";
import { RemovedChips } from "./RemovedChips";
import { Sheet } from "./Sheet";
import { Trace } from "./Trace";
import { btn } from "./ui";

export type WorkingAgent = EngineAgent &
  Pick<
    AgentController,
    "removed" | "putBack" | "recommend" | "relax" | "trace" | "sessionId" | "view"
  >;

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

function FineTunePanel({ agent }: { agent: WorkingAgent }) {
  const names = makeNameOf(agent.view?.recommendation?.shortlist ?? []);
  return (
    <>
      <EngineControls agent={agent} />
      <RiskLine rec={agent.view?.recommendation} />
      <div className="flex flex-wrap gap-2">
        <button className={btn} disabled={agent.busy} onClick={() => void agent.recommend()}>
          Recompute shortlist
        </button>
        <button className={btn} disabled={agent.busy} onClick={() => void agent.relax()}>
          Relax limits
        </button>
      </div>
      <RemovedChips
        removed={agent.removed}
        names={names}
        busy={agent.busy}
        onPutBack={(item) => void agent.putBack(item)}
      />
    </>
  );
}

function BeliefTab({ agent }: { agent: WorkingAgent }) {
  return <BeliefPanel belief={agent.view?.belief ?? null} />;
}

function LeftOutPanel({ agent }: { agent: WorkingAgent }) {
  return agent.view?.excluded ? <Excluded excluded={agent.view.excluded} /> : null;
}

function TracePanel({ agent }: { agent: WorkingAgent }) {
  const { sessionId } = agent;
  return (
    <>
      <Trace entries={agent.trace} />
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

const TABS = [
  { label: "Fine-tune", Panel: FineTunePanel },
  { label: "What I think matters", Panel: BeliefTab },
  { label: "Left out", Panel: LeftOutPanel },
  { label: "Trace", Panel: TracePanel },
];

function nextTabIndex(key: string, current: number, count: number): number | null {
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export function WorkingDrawer({
  agent,
  open,
  onClose,
}: {
  agent: WorkingAgent;
  open: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(0);
  const id = useId();

  function onTabKeyDown(e: KeyboardEvent, current: number) {
    const next = nextTabIndex(e.key, current, TABS.length);
    if (next === null) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  return (
    <Sheet open={open} onClose={onClose} title="Show the working">
      <div
        role="tablist"
        aria-label="Working sections"
        className="mb-5 flex flex-wrap border-b border-line"
      >
        {TABS.map(({ label }, i) => (
          <button
            key={label}
            role="tab"
            id={`${id}-tab-${i}`}
            aria-controls={`${id}-panel-${i}`}
            aria-selected={tab === i}
            tabIndex={tab === i ? 0 : -1}
            className={`min-h-11 px-2 text-xs ${tab === i ? "border-b-2 border-moss text-moss" : "text-ink-muted"}`}
            onClick={() => setTab(i)}
            onKeyDown={(e) => onTabKeyDown(e, i)}
          >
            {label}
          </button>
        ))}
      </div>
      {TABS.map(({ label, Panel }, i) => (
        <div
          key={label}
          role="tabpanel"
          id={`${id}-panel-${i}`}
          aria-labelledby={`${id}-tab-${i}`}
          hidden={tab !== i}
          tabIndex={0}
        >
          <Panel agent={agent} />
        </div>
      ))}
    </Sheet>
  );
}
