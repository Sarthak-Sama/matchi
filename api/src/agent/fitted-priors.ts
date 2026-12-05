// R15: the fitted archetype mix and scale priors, loaded optionally.
// FITTED_PRIORS_PATH names a file written by scripts/src/fit-priors.ts. Unset,
// unreadable, invalid, or marked fitted: false (the fit's sample gate was not
// met), the engine keeps its hand-set priors, exactly as before.
import { readFileSync } from "node:fs";

import { usableFittedPriors } from "@tokyo/shared";
import type { ModelParams } from "@tokyo/shared";

export function loadFittedPriors(path: string | undefined, read: (p: string) => string = (p) => readFileSync(p, "utf8")): ModelParams["fittedPriors"] | undefined {
  if (!path) return undefined;
  try {
    return usableFittedPriors(JSON.parse(read(path))) ?? undefined;
  } catch {
    return undefined;
  }
}

/** For spreading into ModelParams: empty when there are no usable fitted priors. */
export function fittedPriorsParam(path: string | undefined = process.env["FITTED_PRIORS_PATH"]): Pick<ModelParams, "fittedPriors"> {
  const priors = loadFittedPriors(path);
  return priors ? { fittedPriors: priors } : {};
}
