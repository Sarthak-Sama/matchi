import { TrainFace } from "./JourneyArt";
import type { ReactNode } from "react";

export function GuideTurn({ children }: { children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 text-sm font-bold tracking-tight">
        <TrainFace className="size-8" />
        Matchi
      </p>
      <div className="text-[16px] leading-relaxed [&>p:first-child]:text-lg [&>p:first-child]:font-medium [&>p:first-child]:tracking-tight">
        {children}
      </div>
    </div>
  );
}

export function GroundingNote({ pass }: { pass: boolean }) {
  return (
    <p
      className="mt-2 font-sans text-xs text-ink-muted"
      title={pass ? "Every figure was checked against a tool result." : undefined}
    >
      {pass ? "✓ Figures checked" : "I removed a figure I couldn’t verify."}
    </p>
  );
}
