"use client";
import { MotionConfig, motion, useScroll, useSpring } from "motion/react";
import { SceneProvider } from "./Scene";
import type { ReactNode } from "react";

export function ExperienceFrame({ children }: { children: ReactNode }) {
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 180, damping: 32 });
  return (
    <MotionConfig reducedMotion="user">
      <a href="#main" className="fixed -top-20 left-4 z-50 bg-ink p-3 text-paper focus:top-2">
        Skip to content
      </a>
      <motion.div
        aria-hidden="true"
        className="fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-vermilion motion-reduce:hidden"
        style={{ scaleX: progress }}
      />
      <SceneProvider>{children}</SceneProvider>
    </MotionConfig>
  );
}
