import { useEffect, useRef, type ReactNode } from "react";

import { btn, btnPrimary } from "../ui";

// Asks once, in place. Focus moves to the question, so it is read out before the buttons.
export function Confirm({
  question,
  children,
  action,
  busy,
  onConfirm,
  onCancel,
}: {
  question: string;
  children?: ReactNode;
  action: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div
      role="group"
      aria-label={question}
      className="mt-3 rounded-2xl border border-line-strong bg-paper-soft p-4 text-sm leading-relaxed"
    >
      <p ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
        {question}
      </p>
      {children}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={busy} onClick={onConfirm}>
          {action}
        </button>
        <button type="button" className={btn} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
