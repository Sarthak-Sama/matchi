import type { ReactNode } from "react";

export function GuideTurn({ children }: { children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-3 text-sm font-bold text-moss after:h-px after:flex-1 after:bg-line">
        Matchi
      </p>
      <div className="text-[16px] leading-relaxed [&>p:first-child]:font-serif [&>p:first-child]:text-2xl [&>p:first-child]:leading-tight [&>p:first-child]:font-medium [&>p:first-child]:tracking-tight">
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
