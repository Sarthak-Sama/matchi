import {
  buildCatalog,
  patchCatalog,
  UNKNOWN_FEES,
  type AreaFeatures,
  type FeePrior,
  type HomeCatalog,
  type HouseRecord,
  type RoomRecord,
  type SourceRecord,
  type StationAccess,
} from "@tokyo/shared";
import { loadCatalogRows, type CatalogRows } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";

const REFRESH_MS = 3_000;
// While people are asking, a refresh is made just before one is due, so that nobody waits for it.
const AHEAD = 0.8;
const IN_USE_MS = 15_000;
// Deltas follow updated_at; a row changed any other way is caught here.
const RELOAD_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;

// The stored homes at one moment. The same object is handed out until something changes.
export interface StoredHomes {
  catalog: HomeCatalog;
  // Each house's own stations, beside catalog.houseIds.
  access: readonly (readonly StationAccess[])[];
  // Every source with a home here.
  sourceIds: readonly string[];
  feePriors: readonly FeePrior[];
  asOf: string;
  // When the next home expires.
  endsAt: number;
}

interface KeptHouse {
  sourceId: string;
  access: readonly StationAccess[];
  endsAt: number;
}

interface Kept {
  areas: readonly AreaFeatures[];
  catalog: HomeCatalog;
  houses: Map<string, KeptHouse>;
  // Only rooms whose source may be kept for a limited time.
  roomEnds: Map<string, { houseId: string; endsAt: number }>;
  keepHours: Readonly<Record<string, number>>;
  sources: readonly SourceRecord[];
  feePriors: readonly FeePrior[];
  // What the last delta said about each house, so the overlap between two deltas changes nothing.
  lastDelta: Map<string, string>;
  asOf: Date;
  loadedAt: number;
  view: StoredHomes;
}

export interface StoreOptions {
  sample: boolean;
  refreshMs?: number;
  onError?: (error: unknown) => void;
}

const TERMS_SQL = `
  SELECT now() AS at,
    COALESCE(jsonb_object_agg(source_id, keep_hours) FILTER (WHERE keep_hours IS NOT NULL), '{}')
      AS "keepHours"
  FROM public.listing_sources WHERE enabled AND (kind = 'sample') = $1`;

const LIVE_HOUSES = `
  FROM public.houses h JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND (s.kind = 'sample') = $1 AND (h.expires_at IS NULL OR h.expires_at > now())`;

interface Terms {
  at: Date;
  keepHours: Record<string, number>;
}

const sameSources = (a: readonly SourceRecord[], b: readonly SourceRecord[]): boolean =>
  a.length === b.length && a.every((source, i) => source.sourceId === b[i]!.sourceId);

function noteHouses(kept: Pick<Kept, "houses" | "roomEnds" | "keepHours">, rows: CatalogRows) {
  for (const { houseId, sourceId, access, expiresAt } of rows.houses) {
    const endsAt = expiresAt === null ? Infinity : Date.parse(expiresAt);
    kept.houses.set(houseId, { sourceId, access, endsAt });
  }
  for (const { roomId, houseId, lastSeenAt } of rows.rooms) {
    const hours = kept.keepHours[kept.houses.get(houseId)?.sourceId ?? ""];
    if (hours === undefined) continue;
    kept.roomEnds.set(roomId, { houseId, endsAt: Date.parse(lastSeenAt) + hours * HOUR_MS });
  }
}

// A room no longer in the database. A dorm bed with no price is never hoped for as a full house.
const vanishedRoom = (roomId: string, houseId: string, at: Date): RoomRecord => ({
  roomId,
  houseId,
  label: null,
  roomType: "dorm",
  layout: null,
  sizeSqm: null,
  floor: null,
  ownBath: null,
  ownToilet: null,
  ownKitchen: null,
  furnished: null,
  rentYen: null,
  fees: UNKNOWN_FEES,
  rentTerms: [],
  minMonths: null,
  maxMonths: null,
  termMonths: null,
  availableFrom: null,
  status: "closed",
  bedrooms: [],
  facts: {},
  previewUrl: null,
  advertiser: null,
  advertUpdatedOn: null,
  twinOf: null,
  baitRisk: null,
  firstSeenAt: at.toISOString(),
  lastSeenAt: at.toISOString(),
  checkedAt: null,
  checkResult: null,
  reportedGoneAt: null,
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
});

function viewOf(kept: Omit<Kept, "view">): StoredHomes {
  let endsAt = Infinity;
  for (const house of kept.houses.values()) endsAt = Math.min(endsAt, house.endsAt);
  for (const room of kept.roomEnds.values()) endsAt = Math.min(endsAt, room.endsAt);
  return {
    catalog: kept.catalog,
    access: kept.catalog.houseIds.map((id) => kept.houses.get(id)?.access ?? []),
    sourceIds: [...new Set([...kept.houses.values()].map((house) => house.sourceId))],
    feePriors: kept.feePriors,
    asOf: kept.asOf.toISOString(),
    endsAt,
  };
}

interface Change {
  houses: readonly HouseRecord[];
  rooms: readonly RoomRecord[];
  sources: readonly SourceRecord[];
  removed: readonly string[];
}

function applyChange(kept: Kept, { houses, rooms, sources, removed }: Change): void {
  const isGone = new Set(removed);
  for (const id of removed) {
    kept.houses.delete(id);
    kept.lastDelta.delete(id);
  }
  if (removed.length > 0) {
    for (const [id, room] of kept.roomEnds) if (isGone.has(room.houseId)) kept.roomEnds.delete(id);
  }
  kept.catalog = patchCatalog(kept.catalog, { houses, rooms, sources }, removed);
  kept.view = viewOf(kept);
}

// Whatever may no longer be kept goes, whether or not the database can be reached.
function dropEnded(kept: Kept, now: number): void {
  if (now < kept.view.endsAt) return;
  const removed = [...kept.houses].flatMap(([id, house]) => (house.endsAt <= now ? [id] : []));
  const isGone = new Set(removed);
  const rooms: RoomRecord[] = [];
  for (const [roomId, { houseId, endsAt }] of kept.roomEnds) {
    if (endsAt > now) continue;
    kept.roomEnds.delete(roomId);
    if (!isGone.has(houseId)) rooms.push(vanishedRoom(roomId, houseId, new Date(endsAt)));
  }
  applyChange(kept, { houses: [], rooms, sources: [], removed });
}

// The houses that differ from what the last delta already brought, with their rooms.
function newInDelta(kept: Kept, rows: CatalogRows): Pick<CatalogRows, "houses" | "rooms"> {
  const roomsOf = new Map<string, RoomRecord[]>();
  for (const room of rows.rooms) {
    const list = roomsOf.get(room.houseId);
    if (list) list.push(room);
    else roomsOf.set(room.houseId, [room]);
  }
  const before = kept.lastDelta;
  kept.lastDelta = new Map(
    rows.houses.map((house) => [
      house.houseId,
      JSON.stringify([house, roomsOf.get(house.houseId)]),
    ]),
  );
  const houses = rows.houses.filter(
    ({ houseId }) => before.get(houseId) !== kept.lastDelta.get(houseId),
  );
  return { houses, rooms: houses.flatMap(({ houseId }) => roomsOf.get(houseId) ?? []) };
}

// Known rooms of these houses that the delta did not bring along with their house.
function unmentioned(kept: Kept, rows: Pick<CatalogRows, "houses" | "rooms">): string[] {
  const { houseIndex, roomIds, roomHouse } = kept.catalog;
  const touched = new Set(rows.houses.map(({ houseId }) => houseIndex.get(houseId)));
  if (touched.size === 0) return [];
  const named = new Set(rows.rooms.map((room) => room.roomId));
  return roomIds.filter((id, r) => touched.has(roomHouse[r]!) && !named.has(id));
}

export class InventoryStore {
  private kept: Kept | null = null;
  private loading: Promise<void> | null = null;
  private triedAt = 0;
  private usedAt = 0;
  private next: NodeJS.Timeout | null = null;
  private readonly refreshMs: number;

  constructor(
    private readonly pool: DbPool,
    private readonly options: StoreOptions,
  ) {
    this.refreshMs = options.refreshMs ?? REFRESH_MS;
  }

  async current(areas: readonly AreaFeatures[]): Promise<StoredHomes> {
    while (this.kept?.areas !== areas) await (this.loading ?? this.start(() => this.load(areas)));
    const { kept } = this;
    const now = Date.now();
    if (now - this.triedAt >= this.refreshMs && !this.loading) {
      if (now - kept.loadedAt >= RELOAD_MS) {
        // The homes at hand are at most a few seconds old, so nobody waits for this one.
        this.start(() => this.load(areas)).catch((error: unknown) => this.options.onError?.(error));
      } else {
        // The last good homes stand in for a refresh that failed.
        await this.start(() => this.refresh(kept)).catch((error: unknown) =>
          this.options.onError?.(error),
        );
      }
    }
    const latest = this.kept.areas === areas ? this.kept : kept;
    dropEnded(latest, Date.now());
    this.usedAt = Date.now();
    this.keepFresh();
    return latest.view;
  }

  private keepFresh(): void {
    if (this.next || this.refreshMs === 0) return;
    this.next = setTimeout(() => {
      this.next = null;
      const { kept } = this;
      if (!kept || Date.now() - this.usedAt > IN_USE_MS) return;
      const refreshed = this.loading ?? this.start(() => this.refresh(kept));
      void refreshed
        .catch((error: unknown) => this.options.onError?.(error))
        .finally(() => this.keepFresh());
    }, this.refreshMs * AHEAD);
    this.next.unref();
  }

  private start(load: () => Promise<void>): Promise<void> {
    this.triedAt = Date.now();
    this.loading = load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async read(since?: Date): Promise<{ rows: CatalogRows; terms: Terms }> {
    const { sample } = this.options;
    const [rows, [terms]] = await Promise.all([
      loadCatalogRows(homeDb(this.pool), { sample, ...(since ? { since } : {}) }),
      rowsOf<Terms>(this.pool, TERMS_SQL, [sample]),
    ]);
    return { rows, terms: terms! };
  }

  private async load(areas: readonly AreaFeatures[]): Promise<void> {
    const { rows, terms } = await this.read();
    const localityIds = areas.map((area) => area.locality_id);
    const kept: Omit<Kept, "view"> = {
      areas,
      catalog: buildCatalog({ ...rows, localityIds }),
      houses: new Map(),
      roomEnds: new Map(),
      keepHours: terms.keepHours,
      sources: rows.sources,
      feePriors: rows.feePriors,
      lastDelta: new Map(),
      asOf: terms.at,
      loadedAt: Date.now(),
    };
    noteHouses(kept, rows);
    this.kept = { ...kept, view: viewOf(kept) };
  }

  private async refresh(kept: Kept): Promise<void> {
    const { rows, terms } = await this.read(kept.asOf);
    // A source switched back on brings homes that have not changed since, so no delta has them.
    if (
      !sameSources(kept.sources, rows.sources) ||
      JSON.stringify(terms.keepHours) !== JSON.stringify(kept.keepHours) ||
      JSON.stringify(rows.feePriors) !== JSON.stringify(kept.feePriors)
    ) {
      return this.load(kept.areas);
    }
    const changed = newInDelta(kept, rows);
    const vanished = await this.deleted("rooms", unmentioned(kept, changed));
    noteHouses(kept, { ...rows, ...changed });
    const removed = await this.vanishedHouses(kept);
    kept.asOf = terms.at;

    const isNewSource = JSON.stringify(rows.sources) !== JSON.stringify(kept.sources);
    kept.sources = rows.sources;
    if (changed.houses.length + vanished.length + removed.length === 0 && !isNewSource) return;
    const { houseIds, roomHouse, roomIndex } = kept.catalog;
    for (const id of vanished) kept.roomEnds.delete(id);
    applyChange(kept, {
      houses: changed.houses,
      rooms: [
        ...changed.rooms,
        ...vanished.flatMap((id) => {
          const row = roomIndex.get(id);
          return row === undefined ? [] : [vanishedRoom(id, houseIds[roomHouse[row]!]!, terms.at)];
        }),
      ],
      sources: isNewSource ? rows.sources : [],
      removed,
    });
  }

  // A deleted house leaves no trace for a delta to follow, but the count then falls short.
  private async vanishedHouses(kept: Kept): Promise<string[]> {
    const [live] = await rowsOf<{ count: number }>(
      this.pool,
      `SELECT count(*)::int AS count ${LIVE_HOUSES}`,
      [this.options.sample],
    );
    if (live!.count >= kept.houses.size) return [];
    return this.deleted("houses", [...kept.houses.keys()]);
  }

  private async deleted(table: "houses" | "rooms", ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const key = table === "houses" ? "house_id" : "room_id";
    const found = await rowsOf<{ id: string }>(
      this.pool,
      `SELECT ${key}::text AS id FROM public.${table} WHERE ${key} = ANY($1::bigint[])`,
      [ids],
    );
    const there = new Set(found.map((row) => row.id));
    return ids.filter((id) => !there.has(id));
  }
}
