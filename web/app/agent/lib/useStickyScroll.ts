"use client";
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

const NEAR_BOTTOM_PX = 120;

export function useStickyScroll(
  timeline: unknown,
  recommendation: unknown,
  chatError: unknown,
  fresh: boolean,
  streaming: boolean,
) {
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const [newReply, setNewReply] = useState(false);
  const lastReply = useRef<string | undefined>(undefined);
  const reduced = useReducedMotion();

  useEffect(() => {
    const log = logRef.current;
    if (!log || (fresh && !chatError)) return;
    const reply = Array.from(log.querySelectorAll<HTMLElement>("[data-reply]")).at(-1);
    const arriving = reply && reply.dataset.reply !== lastReply.current;
    if (!streaming) lastReply.current = reply?.dataset.reply;
    if (!nearBottom.current) {
      setNewReply(true);
      return;
    }
    // Leave the start of a long reply in view when the answer picker appears.
    const top =
      arriving && !streaming && !chatError
        ? log.scrollTop + reply.getBoundingClientRect().top - log.getBoundingClientRect().top - 20
        : log.scrollHeight;
    log.scrollTo({ top, behavior: "instant" });
  }, [timeline, recommendation, chatError, fresh, streaming]);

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
