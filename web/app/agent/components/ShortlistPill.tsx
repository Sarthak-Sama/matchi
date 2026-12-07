"use client";
import { motion, useReducedMotion } from "motion/react";
import { btn } from "./ui";

export function ShortlistPill({
  count,
  newTop,
  onOpen,
}: {
  count: number;
  newTop: boolean;
  onOpen: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.button
      animate={reduced || !newTop ? {} : { scale: [1, 1.025, 1] }}
      transition={{ duration: reduced ? 0 : 0.4, ease: [0.22, 0.61, 0.36, 1] }}
      className={`${btn} mb-3 w-full justify-between border-moss text-moss lg:hidden`}
      onClick={onOpen}
    >
      <span>Shortlist{count ? ` · ${count}` : ""}</span>
      <span>{newTop ? "↑ new #1" : "View →"}</span>
    </motion.button>
  );
}
