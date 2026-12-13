import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";

import type { OptimizeResponse } from "@tokyo/shared";
import { LIFESTYLE_AXIS_IDS } from "@tokyo/shared";

import { postJson } from "./api";
import { buildOptimizationRequest, validateSearchInputs } from "./optimizeRequest";
import { createRequestGeneration } from "./requestGeneration";
import { buildSearchQueryString } from "./searchParams";
import type { SelectedDestination } from "./useDestinationSelection";
import type { SearchSettings } from "./useSearchSettings";

interface OptimizeRequestInputs extends SearchSettings {
  readonly selectedDestination: SelectedDestination | null;
  readonly hydrated: boolean;
}

export function useOptimizeRequest(inputs: OptimizeRequestInputs) {
  const { selectedDestination, arrivalTime, maxCommuteMinutes, monthlyBudgetYen, layout } = inputs;
  const { preferences, hydrated } = inputs;
  const requestGeneration = useRef(createRequestGeneration());

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [response, setResponse] = useState<OptimizeResponse | null>(null);
  const [resultDestinationLabel, setResultDestinationLabel] = useState<string | null>(null);

  useEffect(() => {
    const hasSelectedAxis = LIFESTYLE_AXIS_IDS.some((id) => preferences[id] !== undefined);
    if (hydrated && selectedDestination && hasSelectedAxis) {
      void runOptimize();
    }
  }, [hydrated]);

  async function runOptimize(): Promise<void> {
    const generation = requestGeneration.current.begin();
    const isCurrent = () => requestGeneration.current.isCurrent(generation);

    const validation = validateSearchInputs(selectedDestination, preferences);
    if (!validation.ok) {
      setIsLoading(false);
      setError(new Error(validation.message));
      return;
    }
    const destination = validation.destination;

    const request = buildOptimizationRequest({
      selectedDestination: destination,
      arrivalTime,
      monthlyBudgetYen,
      layout,
      maxCommuteMinutes,
      preferences,
    });

    const queryString = buildSearchQueryString({
      selectedDestination: destination,
      arrivalTime,
      maxCommuteMinutes,
      monthlyBudgetYen,
      layout,
      preferences,
    });
    window.history.replaceState(null, "", `?${queryString}`);

    setIsLoading(true);
    setError(null);
    setResponse(null);
    try {
      const data = await postJson<OptimizeResponse>("/v1/optimize", request);
      if (!isCurrent()) return;
      setResponse(data);
      setResultDestinationLabel(destination.label);
    } catch (err) {
      if (!isCurrent()) return;
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void runOptimize();
  }

  return { isLoading, error, response, resultDestinationLabel, handleSubmit };
}
