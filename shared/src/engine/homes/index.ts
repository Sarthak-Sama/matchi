import type { HomeInventory, HomeSession } from "../types.js";

// Replaced by task 1.1.
export function createHomeSession(inventory: HomeInventory): HomeSession {
  throw new Error(`Home ranking is not built yet (${inventory.parts.length} parts)`);
}
