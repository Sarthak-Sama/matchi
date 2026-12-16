"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { motion } from "motion/react";
import { usePrefersReducedMotion } from "../../../lib/usePrefersReducedMotion";
import { useMediaQuery } from "../lib/useMediaQuery";
import { linkBtn } from "./ui";

function closedPose(reduced: boolean | null, desktop: boolean) {
  if (reduced) return { opacity: 1, x: 0, y: 0 };
  return { opacity: 0, x: desktop ? 24 : 0, y: desktop ? 0 : 24 };
}

function useDialogOpen(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    if (open && !dialog.open) {
      dialog.showModal();
      heading.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
    return () => {
      if (dialog.open) {
        dialog.close();
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      }
    };
  }, [open]);
  return { ref, heading };
}

export function Sheet({
  open,
  onClose,
  title,
  titleLang,
  children,
  controls = false,
  shortlist = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  titleLang?: string;
  children: ReactNode;
  controls?: boolean;
  shortlist?: boolean;
}) {
  const { ref, heading } = useDialogOpen(open);
  const id = useId();
  const reduced = usePrefersReducedMotion();
  const desktop = useMediaQuery("(min-width: 1024px)");
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`fixed inset-x-0 top-auto bottom-0 m-0 max-h-dvh w-full max-w-none border-0 bg-transparent p-0 text-ink backdrop:bg-harbor/55 lg:inset-y-0 lg:right-0 lg:left-auto lg:ml-auto ${controls ? "lg:w-[510px]" : "lg:w-[min(480px,92vw)]"} ${shortlist ? "h-[85dvh]" : "h-dvh"}`}
    >
      <motion.div
        initial={false}
        animate={open ? { opacity: 1, x: 0, y: 0 } : closedPose(reduced, desktop)}
        transition={{ duration: reduced ? 0 : 0.2, ease: [0.22, 0.61, 0.36, 1] }}
        className="flex h-full flex-col overflow-hidden rounded-t-3xl lg:rounded-none border-l border-line bg-paper"
      >
        <div
          className={`flex shrink-0 items-center justify-between gap-4 px-5 py-4 ${controls ? "bg-harbor text-cream" : "border-b border-line"}`}
        >
          <h2
            ref={heading}
            tabIndex={-1}
            id={id}
            lang={titleLang}
            className={controls ? "text-2xl font-semibold tracking-tight" : "font-serif text-2xl"}
          >
            {title}
          </h2>
          <button
            className={
              controls
                ? "size-11 rounded-full bg-cream/10 text-2xl hover:bg-cream/20"
                : `${linkBtn} min-h-11 px-2`
            }
            onClick={onClose}
            aria-label={`Close ${title}`}
          >
            {controls ? "×" : "Close ×"}
          </button>
        </div>
        <div
          className={
            controls
              ? "flex min-h-0 flex-1 flex-col"
              : "min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          }
        >
          {children}
        </div>
      </motion.div>
    </dialog>
  );
}
