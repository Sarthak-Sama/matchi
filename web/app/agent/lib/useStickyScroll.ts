"use client";
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

const NEAR_BOTTOM_PX = 120;

/** Keeps a log scrolled to the end while the reader is there; otherwise offers a "new reply" jump. */
export function useStickyScroll(timeline: unknown, recommendation: unknown, chatError: unknown) {
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const [newReply, setNewReply] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    if (nearBottom.current) log.scrollTo({ top: log.scrollHeight, behavior: "instant" });
    else setNewReply(true);
  }, [timeline, recommendation, chatError]);

  function onScroll() {
    const log = logRef.current;
    if (!log) return;
    nearBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_BOTTOM_PX;
    if (nearBottom.current) setNewReply(false);
  }

  function pinToBottom() {
    nearBottom.current = true;
  }

  function scrollToBottom() {
    const log = logRef.current;
    nearBottom.current = true;
    log?.scrollTo({ top: log.scrollHeight, behavior: reduced ? "instant" : "smooth" });
    setNewReply(false);
  }

  return { logRef, newReply, onScroll, pinToBottom, scrollToBottom };
}
