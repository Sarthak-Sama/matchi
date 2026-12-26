export interface HomeIdentity {
  siteId: string;
  buildingName: string | null;
  stations: readonly string[];
  wardCode: string | null;
  addressBlock: string | null;
  lat: number | null;
  lon: number | null;
  roomNumber: string | null;
  sizeSqm: number | null;
  floor: number | null;
  builtYear: number | null;
  rentYen: number | null;
  photoHashes: readonly string[];
}

export function sameHome(a: HomeIdentity, b: HomeIdentity): boolean {
  void [a, b];
  return false;
}
