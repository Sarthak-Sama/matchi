"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useRef } from "react";

import { useRevealedOnce } from "../../../lib/useRevealedOnce";

const HIDDEN = { opacity: 0, y: 14 };
const VISIBLE = { opacity: 1, y: 0 };

export function Reveal({
  children,
  delay = 0,
  mode = "scroll",
  className,
}: {
  readonly children: ReactNode;
  readonly delay?: number;
  readonly mode?: "mount" | "scroll";
  readonly className?: string;
}) {
  const reducedMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRevealedOnce(ref, "0px 0px -8% 0px", mode === "mount");

  if (reducedMotion || mode === "mount") return <div className={className}>{children}</div>;

  return (
    <motion.div
      ref={ref}
      className={className}
      initial={HIDDEN}
      animate={shown ? VISIBLE : HIDDEN}
      transition={{ duration: 0.5, delay, ease: [0.22, 0.61, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
