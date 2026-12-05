"use client";
import { useCallback, useMemo, useRef, useState } from "react";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
  undo?: () => void;
}

export interface ToastOptions {
  tone?: Toast["tone"];
  undo?: () => void;
  /** The agent's messages: at most four are kept, and "Start over" leaves them in place. */
  notice?: boolean;
}

export type Notify = (text: string, options?: ToastOptions) => void;

const MAX_NOTICES = 4;

export function useToasts() {
  const [notices, setNotices] = useState<Toast[]>([]);
  const [local, setLocal] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const show = useCallback((text: string, options: ToastOptions = {}) => {
    const toast: Toast = {
      id: nextId.current++,
      text,
      tone: options.tone ?? "info",
      undo: options.undo,
    };
    if (options.notice) setNotices((current) => [...current.slice(-(MAX_NOTICES - 1)), toast]);
    else setLocal((current) => [...current, toast]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setNotices((current) => current.filter((toast) => toast.id !== id));
    setLocal((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const clearLocal = useCallback(() => setLocal([]), []);

  const toasts = useMemo(() => [...notices, ...local], [notices, local]);

  return { toasts, show, dismiss, clearLocal };
}
