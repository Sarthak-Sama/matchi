"use client";
import { motion, useReducedMotion } from "motion/react";
import { linkBtn } from "./ui";

export function StreamingIndicator({ step, onStop }: { step: string | null; onStop: () => void }) {
  const reduced = useReducedMotion();
  return (
    <div role="status" className="flex items-center gap-3 text-xs text-ink-muted">
      <span className="flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="size-1.5 bg-vermilion"
            animate={reduced ? {} : { opacity: [0.3, 1, 0.3] }}
            transition={{ repeat: Infinity, duration: 1.2, delay: i * 0.15 }}
          />
        ))}
      </span>
      <span className="min-w-0 flex-1">{step ?? "Reading the city…"}</span>
      <button className={`${linkBtn} min-h-11`} onClick={onStop}>
        Stop
      </button>
    </div>
  );
}
