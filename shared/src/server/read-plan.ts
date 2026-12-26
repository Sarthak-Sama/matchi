import type { Bedroom } from "../contracts/homes.js";
import type { ModelImage } from "./model-gateway.js";

// Bedrooms with ownDoor null when the plan cannot be read or does not match the stated sizes.
export async function readPlan(
  plan: ModelImage,
  statedTatami: readonly number[],
): Promise<Bedroom[]> {
  void plan;
  return statedTatami.map((tatami) => ({ tatami, ownDoor: null }));
}
