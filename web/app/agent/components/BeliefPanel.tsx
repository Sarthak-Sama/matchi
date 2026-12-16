"use client";
import { motion, useReducedMotion } from "motion/react";
import { percent, yen } from "../lib/format";
import { PARAM_LABELS, type BeliefSummary } from "../lib/types";

export function BeliefPanel({ belief }: { belief: BeliefSummary | null }) {
  const reduced = useReducedMotion();
  if (!belief?.params.length)
    return <p>Tell me about your week to see what shapes your matches.</p>;

  const shared = belief.params
    .flatMap((p) => (p.shareOfBudget ? [{ param: p.param, ...p.shareOfBudget }] : []))
    .sort((a, b) => Math.abs(b.median) - Math.abs(a.median));
  const other = belief.params.filter((p) => !p.shareOfBudget);
  const max = Math.max(...shared.map((p) => Math.abs(p.median))) || 1;
  return (
    <section aria-label="How Matchi Agent weighs your preferences">
      <h3 className="text-xl font-semibold tracking-tight">What steers your search</h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-muted">
        Longer bars have more influence. Tap a row to see the range behind the estimate.
      </p>
      <div className="my-4 flex gap-5 text-sm font-semibold">
        <span className="text-moss">+ Adds to a match</span>
        <span className="text-vermilion-deep">− Counts against it</span>
      </div>
      {belief.lowConfidence && (
        <p className="mb-3 rounded-xl bg-warning p-3 text-sm" role="status">
          Only a small sample fits your answers. Treat these ranges as rough estimates.
        </p>
      )}
      <ul className="tnum" data-testid="belief-bars">
        {shared.map(({ param, median, p10, p90 }, i) => (
          <li key={param}>
            <details className="group">
              <summary className="grid min-h-12 cursor-pointer list-none grid-cols-[minmax(0,1.5fr)_1fr_3.6rem] items-center gap-2 rounded-lg text-[13px] hover:bg-paper-soft sm:text-sm [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2">
                  <svg
                    aria-hidden
                    viewBox="0 0 12 12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    className="size-3 shrink-0 group-open:rotate-90 motion-safe:transition-transform"
                  >
                    <path d="m4 2 4 4-4 4" />
                  </svg>
                  {PARAM_LABELS[param]}
                </span>
                <span aria-hidden className="h-2.5 rounded-full bg-sage-deep/60">
                  <motion.span
                    initial={false}
                    animate={{ scaleX: Math.abs(median) / max }}
                    transition={{
                      duration: reduced ? 0 : 0.25,
                      delay: reduced ? 0 : Math.min(i * 0.015, 0.1),
                    }}
                    className={`block h-full origin-left rounded-full ${median < 0 ? "bg-vermilion" : "bg-moss"}`}
                  />
                </span>
                <span
                  className={`text-right font-semibold ${median < 0 ? "text-vermilion-deep" : "text-moss"}`}
                >
                  {median > 0 ? "+" : ""}
                  {percent(median, 1).replace("-", "−")}
                </span>
              </summary>
              <p className="rounded-xl bg-paper-soft p-3 text-sm leading-relaxed">
                The middle 80% of estimates range from <b>{percent(p10, 1)}</b> to{" "}
                <b>{percent(p90, 1)}</b>. A narrower range means more certainty.
              </p>
            </details>
          </li>
        ))}
      </ul>
      <details className="mt-4 border-t border-line text-sm">
        <summary className="cursor-pointer py-4 font-semibold">How the numbers work</summary>
        <p>
          Each percentage is the median weight relative to a monthly scale of {yen(belief.scale)}.
          The range runs from the 10th to the 90th percentile. Effective sample size is{" "}
          {Math.round(belief.ess)}.
        </p>
        <dl className="tnum mt-3">
          {other.map((p) => (
            <div key={p.param} className="flex justify-between gap-4 border-b border-line py-2">
              <dt>{PARAM_LABELS[p.param]}</dt>
              <dd className="shrink-0 font-semibold">
                {p.median.toFixed(2)}{" "}
                <span className="block text-xs font-normal">
                  {p.p10.toFixed(2)} to {p.p90.toFixed(2)}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
