"use client";
import { useLayoutEffect, useRef } from "react";
import { usePrefersReducedMotion } from "../../../lib/usePrefersReducedMotion";
import { compositor } from "./skyMotion";

export function SkyTransition({ night }: { night: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const position = useRef(night ? 1 : 0);
  const paint = useRef<ReturnType<typeof compositor> | null>(null);
  const reduced = usePrefersReducedMotion();
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const poster = canvas.closest("section")!;

    function syncInk(t: number) {
      const ink = t > 0.385 ? "night" : "day";
      if (poster.dataset.ink !== ink) poster.dataset.ink = ink;
    }
    const [day, dark] = canvas.parentElement!.querySelectorAll("img");
    const target = night ? 1 : 0;
    delete poster.dataset.ink;
    if (
      reduced ||
      position.current === target ||
      !day?.naturalWidth ||
      !dark?.naturalWidth ||
      !canvas.getContext("2d")
    ) {
      position.current = target;
      canvas.hidden = true;
      return;
    }
    const draw = (paint.current ??= compositor(canvas, day, dark));
    const start = position.current;
    const duration = 1050 * Math.sqrt(Math.abs(target - start));
    const at = performance.now();
    let frame = 0;
    function tick(now: number) {
      const progress = Math.min(1, Math.max(0, now - at) / duration);
      // Blend a cosine curve with linear travel to avoid a rush at the horizon.
      const eased = 0.4 * progress + 0.3 * (1 - Math.cos(Math.PI * progress));
      position.current = progress === 1 ? target : start + (target - start) * eased;
      canvas.hidden = position.current === target;
      if (canvas.hidden) {
        delete poster.dataset.ink;
        return;
      }
      syncInk(position.current);
      const exposure = draw(position.current);
      poster.style.setProperty("--sky-mix", exposure * 100 + "%");
      frame = requestAnimationFrame(tick);
    }
    tick(at);
    return () => cancelAnimationFrame(frame);
  }, [night, reduced]);
  return (
    <canvas hidden ref={ref} width={1672} height={941} className="absolute inset-0 size-full" />
  );
}
