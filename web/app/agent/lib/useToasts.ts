"use client";
import { useCallback, useRef, useState } from "react";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
  undo?: () => void;
}

export interface ToastOptions {
  tone?: Toast["tone"];
  undo?: () => void;
}

const MAX_TOASTS = 4;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const show = useCallback((text: string, options: ToastOptions = {}) => {
    const toast: Toast = {
      id: nextId.current++,
      text,
      tone: options.tone ?? "info",
      undo: options.undo,
    };
    setToasts((current) => [...current.slice(-(MAX_TOASTS - 1)), toast]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const clear = useCallback(() => setToasts([]), []);

  return { toasts, show, dismiss, clear };
}
