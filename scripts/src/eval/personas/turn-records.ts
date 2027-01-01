import type { Pool } from "pg";

interface GroundingRecord {
  pass: boolean;
  unmatched: string[];
  markup: boolean;
}

export interface TurnRecordPayload {
  traceId: string;
  ms: number;
  modelCalls: { ms: number; promptTokens: number | null; completionTokens: number | null }[];
  outcome: string;
  firstGrounding: GroundingRecord | null;
  finalGrounding: GroundingRecord | null;
  fallbackUsed: boolean;
  markupLeaked: boolean;
  // Null, or missing in older records, where the server knows no price.
  costYen?: number | null;
}

export async function fetchTurnRecords(
  pool: Pool,
  sessionId: string,
): Promise<TurnRecordPayload[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const { rows } = await client.query<{ payload: TurnRecordPayload }>(
      "SELECT payload FROM public.agent_events WHERE session_id = $1 AND kind = 'turn' ORDER BY id",
      [sessionId],
    );
    return rows.map((r) => r.payload);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}
