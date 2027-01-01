// What the worker's model calls cost, beside what the API records in api/src/agent/usage.ts. Only
// the feature, tokens and yen: never the words sent or received.
import type { Db, ModelUse } from "@tokyo/shared/server";

interface JobUse extends ModelUse {
  // The model's task, such as check_wishes.
  kind: string;
  // The conversation the work is for, or null for work done for nobody in particular.
  sessionId: string | null;
}

// Charged to whoever owns the conversation. The account's row is locked so it can't be deleted
// halfway; one that is gone leaves the cost under nobody's name. Never fails the job, which would
// pay for the same answer again.
export async function recordModelUse(
  db: Db,
  { kind, sessionId, tokens, yen }: JobUse,
  log: (message: string) => void,
): Promise<void> {
  try {
    await db.query(
      `WITH who AS (
         SELECT u.id FROM public.agent_sessions s JOIN auth.users u ON u.id = s.account_id
         WHERE s.id = $1::uuid FOR KEY SHARE OF u)
       INSERT INTO public.usage_ledger (account_id, kind, tokens, yen)
       VALUES ((SELECT id FROM who), $2, $3::int, $4::numeric)`,
      [sessionId, kind, Math.round(tokens), yen],
    );
  } catch (error) {
    log(`${kind}: cost not recorded (${error instanceof Error ? error.name : "error"})`);
  }
}
