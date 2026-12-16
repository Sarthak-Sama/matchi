"use client";
import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { Toast as ToastData } from "../lib/useToasts";

function Toast({ toast, dismiss }: { toast: ToastData; dismiss: (id: number) => void }) {
  const error = toast.tone === "error";
  const dismissRef = useRef(dismiss);
  useEffect(() => {
    dismissRef.current = dismiss;
  }, [dismiss]);
  useEffect(() => {
    if (error) return;
    const t = setTimeout(() => dismissRef.current(toast.id), 6000);
    return () => clearTimeout(t);
  }, [error, toast.id]);
  const reduced = useReducedMotion();
  return (
    <motion.li
      initial={{ opacity: reduced ? 1 : 0, y: reduced ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.2 }}
      className={`pointer-events-auto flex items-center gap-3 border p-3 text-sm ${error ? "border-brick/40 bg-warning" : "border-line-strong bg-paper-soft"}`}
    >
      <span className="min-w-0 flex-1">{toast.text}</span>
      {toast.undo && (
        <button
          className="min-h-11 underline"
          onClick={() => {
            toast.undo?.();
            dismiss(toast.id);
          }}
        >
          Undo
        </button>
      )}
      <button
        className="min-h-11 min-w-11"
        aria-label="Dismiss notification"
        onClick={() => dismiss(toast.id)}
      >
        ×
      </button>
    </motion.li>
  );
}

export function Toasts({
  toasts,
  dismiss,
}: {
  toasts: ToastData[];
  dismiss: (id: number) => void;
}) {
  return (
    <ul
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-32 left-4 z-50 flex max-h-[45dvh] flex-col gap-2 overflow-y-auto sm:left-auto sm:w-96 lg:bottom-24"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} dismiss={dismiss} />
        ))}
      </AnimatePresence>
    </ul>
  );
}
