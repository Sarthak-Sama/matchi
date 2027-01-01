import type { AreaFeatures } from "../engine/contract/area-features.js";

type Named = Pick<
  AreaFeatures,
  "locality_id" | "ward_code" | "name_en" | "name_ja" | "ward_name_en" | "ward_name_ja"
>;

// Areas can be named by id, ward code, or name. Names that match nothing are not a limit.
export function areasNamed(names: readonly string[]): (area: Named) => boolean {
  const wanted = new Set(names.map((name) => name.trim().toLowerCase()));
  return (area) =>
    [
      area.locality_id,
      area.ward_code,
      area.name_en,
      area.name_ja,
      area.ward_name_en,
      area.ward_name_ja,
    ].some((name) => name !== null && wanted.has(name.toLowerCase()));
}
