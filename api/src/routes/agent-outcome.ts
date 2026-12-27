import { sessionOutcomeRequestSchema } from "@tokyo/shared";
import type { Engine, Evidence, Profile, SessionOutcomeResponse } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { AgentSession } from "../agent/session.js";
import { requireSession, sessionNotFound, viewerOf } from "../agent/session-guard.js";
import { encodeAnchorTimes } from "../agent/session-store-pg.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { omit } from "../lib/omit.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentOutcomeDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

const ParamsSchema = z.object({ id: z.string().min(1) });

export function scrubProfile(profile: Profile): Profile {
  return {
    ...profile,
    anchors: profile.anchors.map((anchor) => ({ ...omit(anchor, ["point"]), label: "" })),
    // Both can hold the person's own words.
    ...(profile.home ? { home: omit(profile.home, ["openWishes", "places"]) } : {}),
  };
}

export function scrubEvidence(evidence: readonly Evidence[]): Evidence[] {
  return evidence.map((item) => omit(item, ["quote"]));
}

function shortlistOf(engine: Engine): string[] {
  try {
    return engine.recommend().shortlist.map((s) => s.localityId);
  } catch {
    return [];
  }
}

interface OutcomeRow {
  sessionId: string;
  profile: Profile;
  evidence: Evidence[];
  shortlist: string[];
  finalPick: string | null;
  anchorTimes: AgentSession["anchorTimes"];
  dataRelease: string | null;
  engineSeed: number;
}

// False when the conversation was deleted meanwhile, which must leave nothing behind.
async function saveOutcome(pool: DbPool, row: OutcomeRow): Promise<boolean> {
  const { rowCount } = (await pool.query(
    `INSERT INTO public.session_outcomes
       (session_id, consent, profile, evidence, shortlist, final_pick, anchor_times, data_release, engine_seed)
     SELECT id, true, $2::jsonb, $3::jsonb, $4::jsonb, $5::text, $6::jsonb, $7::text, $8::bigint
     FROM public.agent_sessions WHERE id = $1::uuid FOR KEY SHARE
     ON CONFLICT (session_id) DO UPDATE SET
       profile = EXCLUDED.profile, evidence = EXCLUDED.evidence, shortlist = EXCLUDED.shortlist,
       final_pick = COALESCE(EXCLUDED.final_pick, public.session_outcomes.final_pick),
       anchor_times = EXCLUDED.anchor_times, data_release = EXCLUDED.data_release,
       engine_seed = EXCLUDED.engine_seed, updated_at = now()`,
    [
      row.sessionId,
      JSON.stringify(row.profile),
      JSON.stringify(row.evidence),
      JSON.stringify(row.shortlist),
      row.finalPick,
      JSON.stringify(encodeAnchorTimes(row.anchorTimes)),
      row.dataRelease,
      row.engineSeed,
    ],
  )) as { rowCount?: number | null };
  return rowCount !== 0;
}

export function registerAgentOutcomeRoute(app: FastifyInstance, deps: AgentOutcomeDeps): void {
  app.put("/v1/agent/session/:id/outcome", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const body = parseOrThrow(sessionOutcomeRequestSchema, request.body);
    const [runtime, viewer] = await Promise.all([deps.getRuntime(), viewerOf(request)]);
    const session = await requireSession(runtime.sessions, id, viewer);

    if (!body.consent) {
      await deps.pool.query("DELETE FROM public.session_outcomes WHERE session_id = $1", [id]);
      const out: SessionOutcomeResponse = { stored: false };
      return reply.status(200).send(out);
    }

    const snapshot = session.engine.snapshot();
    if (body.finalPick !== undefined && !runtime.features.areaIndex.has(body.finalPick)) {
      throw new ApiError(400, "UNKNOWN_AREA", `Unknown area "${body.finalPick}"`);
    }
    const isStored = await saveOutcome(deps.pool, {
      sessionId: id,
      profile: scrubProfile(snapshot.profile),
      evidence: scrubEvidence(snapshot.evidence),
      shortlist: shortlistOf(session.engine),
      finalPick: body.finalPick ?? null,
      anchorTimes: session.anchorTimes,
      dataRelease: runtime.features.release,
      engineSeed: snapshot.seed,
    });
    if (!isStored) throw sessionNotFound(id);
    const out: SessionOutcomeResponse = { stored: true };
    return reply.status(200).send(out);
  });
}
