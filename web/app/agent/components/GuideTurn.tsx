import type { ReactNode } from "react";

export function GuideTurn({ children }: { children: ReactNode }) {
  return (
    <div>
      <p className="label-utility mb-2 text-xs text-vermilion-deep">■ Guide</p>
      <div className="font-serif text-[17px] leading-relaxed">{children}</div>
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
