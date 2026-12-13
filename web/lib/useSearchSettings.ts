import { useState } from "react";

import type { Importance, Layout, LifestyleAxisId } from "@tokyo/shared";
import { mapLifestyleAxes } from "@tokyo/shared";

export type Preferences = Record<LifestyleAxisId, Importance | undefined>;

export interface SearchSettings {
  readonly arrivalTime: string;
  readonly maxCommuteMinutes: number;
  readonly monthlyBudgetYen: number;
  readonly layout: Layout;
  readonly preferences: Preferences;
}

export function useSearchSettings() {
  const [arrivalTime, setArrivalTime] = useState("08:30");
  const [maxCommuteMinutes, setMaxCommuteMinutes] = useState(45);
  const [monthlyBudgetYen, setMonthlyBudgetYen] = useState(200_000);
  const [layout, setLayout] = useState<Layout>("1LDK");
  const [preferences, setPreferences] = useState<Preferences>(() =>
    mapLifestyleAxes(() => undefined),
  );

  return {
    arrivalTime,
    setArrivalTime,
    maxCommuteMinutes,
    setMaxCommuteMinutes,
    monthlyBudgetYen,
    setMonthlyBudgetYen,
    layout,
    setLayout,
    preferences,
    setPreferences,
  };
}
