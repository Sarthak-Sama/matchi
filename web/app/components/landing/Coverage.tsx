"use client";

import { useState, type ReactNode } from "react";

export function Coverage({ counts, limits }: { counts: ReactNode; limits: ReactNode }) {
  const [details, setDetails] = useState(false);
  return (
    <div>
      <div
        role="group"
        aria-label="Explore Matchi data"
        className="flex gap-5 border-b border-line-strong text-sm font-semibold"
      >
        {["Around stations", "Estimates & limits"].map((label, i) => (
          <button
            key={label}
            aria-pressed={details === Boolean(i)}
            onClick={() => setDetails(Boolean(i))}
            className="min-h-11 border-b-2 border-transparent text-ink-muted hover:text-ink aria-pressed:border-vermilion aria-pressed:text-ink"
          >
            {label}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="coverage-panel">
        <div key={String(details)} className="motion-safe:animate-[arrive_.22s_var(--ease-rail)]">
          {details ? limits : counts}
        </div>
      </div>
    </div>
  );
}
