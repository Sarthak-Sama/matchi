"use client";
import { useEffect, useState } from "react";

/** The visible height, which shrinks when a phone keyboard opens; undefined until measured. */
export function useViewportHeight(): number | undefined {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setHeight(viewport.height);
    update();
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);
  return height;
}
