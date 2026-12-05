"use client";
import { useCallback, useEffect, useState } from "react";
import { readFlag, writeFlag } from "./storage";

/** Read in an effect, not during render, so server and client markup agree on the first paint. */
export function usePersistedFlag(key: string): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(false);
  useEffect(() => setValue(readFlag(key)), [key]);
  const set = useCallback(
    (next: boolean) => {
      setValue(next);
      writeFlag(key, next);
    },
    [key],
  );
  return [value, set];
}
