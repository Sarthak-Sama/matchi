"use client";

import type { TraceEntry } from "../lib/trace";

const TONE: Record<TraceEntry["tone"], string> = {
  neutral: "border-line-strong",
  ok: "border-moss",
  bad: "border-brick bg-warning/40",
};

function TraceEntries({ entries }: { entries: readonly TraceEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="mt-2 text-[14px] text-ink-muted">
        Tool calls, engine calls and the grounding check show here.
      </p>
    );
  }
  return (
    <ol className="mt-4 space-y-3 text-sm wrap-anywhere">
      {[...entries].reverse().map((entry) => (
        <li key={entry.id} className={`border-l-2 pl-2 ${TONE[entry.tone]}`}>
          <details>
            <summary
              className={`cursor-pointer py-2.5 ${entry.detail === undefined ? "list-none" : ""}`}
            >
              <span className="font-mono text-xs text-stone">
                {new Date(entry.at).toLocaleTimeString("en-GB")}
              </span>{" "}
              <span className="text-ink-muted">[{entry.source}]</span> {entry.summary}
            </summary>
            {entry.detail !== undefined && (
              <pre className="mt-1 max-h-48 overflow-auto bg-paper p-2 whitespace-pre-wrap">
                {JSON.stringify(entry.detail, null, 2)}
              </pre>
            )}
          </details>
        </li>
      ))}
    </ol>
  );
}

export function Trace({ entries }: { entries: readonly TraceEntry[] }) {
  return (
    <section aria-label="Trace" className="py-3" data-testid="trace">
      <h2 className="text-xl font-semibold tracking-tight">Search history</h2>
      <TraceEntries entries={entries} />
    </section>
  );
}
