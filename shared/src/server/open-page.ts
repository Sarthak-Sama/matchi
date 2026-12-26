// The only code that opens someone else's site.
export interface Db {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

export type OpenedPage =
  | { ok: true; url: string; body: string; at: Date }
  | {
      ok: false;
      why:
        | "not_allowed"
        | "robots"
        | "paused"
        | "day_limit"
        | "already_opened"
        | "refused"
        | "gone"
        | "failed";
      detail: string;
    };

export async function openPage(db: Db, sourceId: string, url: string): Promise<OpenedPage> {
  void [db, sourceId, url];
  return { ok: false, why: "not_allowed", detail: "Not built yet" };
}

// Same rules, one photo a second. The bytes are for reading once and are never kept.
export async function openPhoto(db: Db, sourceId: string, url: string): Promise<Uint8Array | null> {
  void [db, sourceId, url];
  return null;
}
