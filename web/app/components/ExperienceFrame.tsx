"use client";
import { MotionConfig } from "motion/react";
import { SceneProvider, SceneToggle } from "./Scene";
import { createContext, useRef, type ReactNode, type RefObject } from "react";

export const PendingBrief = createContext<RefObject<string> | null>(null);

export function ExperienceFrame({
  children,
  initialNight,
}: {
  children: ReactNode;
  initialNight: boolean;
}) {
  const draft = useRef("");
  return (
    <MotionConfig reducedMotion="user">
      <PendingBrief.Provider value={draft}>
        <SceneProvider initialNight={initialNight}>
          {children}
          <SceneToggle />
        </SceneProvider>
      </PendingBrief.Provider>
    </MotionConfig>
  );
}
