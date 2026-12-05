import type { NeighborhoodResult } from "@tokyo/shared";

import {
  formatYenCompact,
  localityDisplayName,
  localitySecondaryLabel,
} from "../../lib/format";

export interface MapPin {
  readonly id: string;
  readonly rank: number;
  readonly name: string;
  readonly centroid: { readonly lat: number; readonly lon: number };
  readonly polygon: unknown;
  /** Read after "Rank n: name, " in the pin's accessible name. */
  readonly ariaDetail: string;
  readonly tooltipDetail: string;
  /** The caption beside the top-ranked pin. */
  readonly topCaption: string;
}

export function toMapPins(results: readonly NeighborhoodResult[]): MapPin[] {
  return results.map((result) => {
    const secondary = localitySecondaryLabel(result);
    const minutes = Math.round(result.commute.totalMinutes);
    return {
      id: result.localityId,
      rank: result.rank,
      name: localityDisplayName(result.nameEn, result.nameJa),
      centroid: result.centroid,
      polygon: result.polygon,
      ariaDetail: `${secondary} — ${minutes} minute commute, ${formatYenCompact(result.rent.lowYen)} to ${formatYenCompact(result.rent.highYen)} modeled rent`,
      tooltipDetail: `${secondary} · ${minutes} min · ${formatYenCompact(result.rent.medianYen)} median`,
      topCaption: `Best match · ${Math.round(result.overallScore)} pts`,
    };
  });
}
