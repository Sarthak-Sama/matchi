import { readFileSync } from "node:fs";

import { usableFittedPriors } from "@tokyo/shared";
import type { ModelParams } from "@tokyo/shared";

export function fittedPriorsParam(
  path: string | undefined = process.env["FITTED_PRIORS_PATH"],
): Pick<ModelParams, "fittedPriors"> {
  if (!path) return {};
  try {
    const priors = usableFittedPriors(JSON.parse(readFileSync(path, "utf8")));
    return priors ? { fittedPriors: priors } : {};
  } catch {
    return {};
  }
}
