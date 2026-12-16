"use client";
import { MotionConfig } from "motion/react";
import { SceneProvider, SceneToggle } from "./Scene";
import type { ReactNode } from "react";

export function ExperienceFrame({
  children,
  initialNight,
}: {
  children: ReactNode;
  initialNight: boolean;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <SceneProvider initialNight={initialNight}>
        {children}
        <SceneToggle />
      </SceneProvider>
    </MotionConfig>
  );
}
