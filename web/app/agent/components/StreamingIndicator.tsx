"use client";
import { motion, useReducedMotion } from "motion/react";
import { Railway } from "../../components/Railway";
import { useScene } from "../../components/Scene";
import { TrainFace } from "./JourneyArt";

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
          className={`flex h-28 items-end bg-cover bg-center sm:h-36 [&>div]:w-full ${night ? "bg-[url('/rooftops-night.webp')]" : "bg-[url('/rooftops.webp')]"}`}
        >
          <Railway arrive />
        </div>
      )}
      <div className="flex items-center gap-3 px-3 py-2">
        <motion.div
          aria-hidden
          animate={reduced ? {} : { y: [0, -3, 0] }}
          transition={{ duration: 0.65, repeat: 5 }}
        >
          <TrainFace />
        </motion.div>
        <div role="status" className="min-w-0 flex-1 text-sm font-medium">
          <p key={step} className="motion-safe:animate-[arrive_.2s_var(--ease-rail)]">
            {step ?? "Let’s see where your line takes us…"}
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
