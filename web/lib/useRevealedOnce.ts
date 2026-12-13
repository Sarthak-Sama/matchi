import type { RefObject } from "react";
import { useEffect, useState } from "react";

export function useRevealedOnce(
  ref: RefObject<HTMLElement | null>,
  rootMargin: string,
  immediate = false,
): boolean {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (shown) return;
    if (immediate) {
      setShown(true);
      return;
    }
    const element = ref.current;

    if (!element || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [immediate, shown]);

  return shown;
}
