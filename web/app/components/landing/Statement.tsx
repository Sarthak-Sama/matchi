"use client";
import { useEffect, useRef } from "react";

// Load the standalone design-taste module after hydration. Subsequent client
// navigations reuse the module and mount a fresh instance on the new paragraph.
const moduleUrl = "/moments/moments.js";
type Moments = { mount: (target: HTMLElement) => Promise<{ destroy?: () => void }> };

export function Statement() {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    async function mount(target: HTMLElement) {
      const moments: Moments = await import(/* webpackIgnore: true */ moduleUrl);
      if (disposed) return;
      const effect = await moments.mount(target);
      if (disposed) effect.destroy?.();
      else cleanup = effect.destroy;
    }
    void mount(node).catch(() => {
      // Leave the complete server-rendered statement readable on load failure.
      node.classList.add("is-done");
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);
  return (
    <p
      ref={ref}
      data-moment="word-highlight"
      className="mt-4 max-w-2xl font-serif text-2xl leading-tight tracking-editorial sm:text-3xl"
    >
      Tell Matchi Agent about your week and build a shortlist around{" "}
      <strong>your commute, budget and daily routine.</strong>
    </p>
  );
}
