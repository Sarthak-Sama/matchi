import type { FeePrior, HouseRecord, RoomRecord, SourceRecord } from "../../contracts/homes.js";
import type { HomeCatalog } from "../types.js";

export interface CatalogInput {
  houses: readonly HouseRecord[];
  rooms: readonly RoomRecord[];
  sources: readonly SourceRecord[];
  feePriors: readonly FeePrior[];
  // Locality ids in the order the engine was given its areas.
  localityIds: readonly string[];
}

export function buildCatalog(input: CatalogInput): HomeCatalog {
  void input;
  throw new Error("Not built yet");
}

// A new catalog with the changed homes replaced or added. removedHouseIds leave.
export function patchCatalog(
  catalog: HomeCatalog,
  changed: Pick<CatalogInput, "houses" | "rooms" | "sources">,
  removedHouseIds: readonly string[],
): HomeCatalog {
  void [catalog, changed, removedHouseIds];
  throw new Error("Not built yet");
}
