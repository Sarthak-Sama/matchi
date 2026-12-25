"use client";
import { motion, useReducedMotion } from "motion/react";

import { useScene } from "../../components/Scene";

export function StreamingIndicator({
  step,
  onStop,
  showScene,
}: {
  showScene: boolean;
  step: string | null;
  onStop: () => void;
}) {
  const { night } = useScene();
  const reduced = useReducedMotion();
  return (
    <div className="overflow-hidden rounded-2xl bg-paper-soft">
      {showScene && (
        <div
          className={`h-24 bg-cover bg-center sm:h-32 ${night ? "bg-[url('/lane-night.webp')]" : "bg-[url('/lane.webp')]"}`}
        ></div>
      )}
      <div className="flex items-center gap-3 px-3 py-2">
        <div role="status" className="min-w-0 flex-1 text-sm font-medium">
          <p key={step} className="motion-safe:animate-[arrive_.2s_var(--ease-rail)]">
            {step ?? "Looking through Tokyo neighborhoods…"}
          </p>
        </div>
        <button
          className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-xs font-semibold hover:bg-sage motion-safe:active:scale-95"
          onClick={onStop}
        >
          <span aria-hidden className="size-2.5 rounded-xs bg-vermilion" />
          Stop
        </button>
      </div>
      <div aria-hidden className="h-1 bg-sage-deep">
        <motion.div
          key={step}
          className="h-full w-1/4 rounded-full bg-vermilion"
          initial={false}
          animate={reduced ? {} : { x: ["-100%", "400%"] }}
          transition={{ duration: 1.45, repeat: 2, ease: [0.45, 0, 0.55, 1] }}
        />
      </div>
    </div>
  );
}
