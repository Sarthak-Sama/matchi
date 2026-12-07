import { sessionOutcomeRequestSchema } from "@tokyo/shared";
import type { Engine, Evidence, Profile, SessionOutcomeResponse } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/runtime.js";
import type { AgentSession } from "../agent/session.js";
import { encodeAnchorTimes } from "../agent/session.js";
import { ApiError } from "../application.js";
import type { DbPool } from "../db.js";
import { omit } from "../lib/omit.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentOutcomeDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

const ParamsSchema = z.object({ id: z.string().min(1) });

/** The profile without free text or locations: anchors keep their id, station, trips, period and cap. */
export function scrubProfile(profile: Profile): Profile {
  return {
    ...profile,
    anchors: profile.anchors.map((anchor) => ({ ...omit(anchor, ["point"]), label: "" })),
  };
}

/** The evidence without the person's words. */
export function scrubEvidence(evidence: readonly Evidence[]): Evidence[] {
  return evidence.map((item) => omit(item, ["quote"]));
}

/** The profile may not allow a shortlist yet; the outcome then keeps the evidence alone. */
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

function saveOutcome(pool: DbPool, row: OutcomeRow): Promise<unknown> {
  return pool.query(
    `INSERT INTO public.session_outcomes
       (session_id, consent, profile, evidence, shortlist, final_pick, anchor_times, data_release, engine_seed)
     VALUES ($1, true, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6::jsonb, $7, $8)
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
  );
}

export function registerAgentOutcomeRoute(app: FastifyInstance, deps: AgentOutcomeDeps): void {
  app.put("/v1/agent/session/:id/outcome", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const body = parseOrThrow(sessionOutcomeRequestSchema, request.body);
    const runtime = await deps.getRuntime();
    const session = await runtime.sessions.get(id);
    if (session === undefined)
      throw new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${id}"`);

    if (!body.consent) {
      await deps.pool.query("DELETE FROM public.session_outcomes WHERE session_id = $1", [id]);
      const out: SessionOutcomeResponse = { stored: false };
      return reply.status(200).send(out);
    }

    const snapshot = session.engine.snapshot();
    if (body.finalPick !== undefined && !runtime.features.areaIndex.has(body.finalPick)) {
      throw new ApiError(400, "UNKNOWN_AREA", `Unknown area "${body.finalPick}"`);
    }
    await saveOutcome(deps.pool, {
      sessionId: id,
      profile: scrubProfile(snapshot.profile),
      evidence: scrubEvidence(snapshot.evidence),
      shortlist: shortlistOf(session.engine),
      finalPick: body.finalPick ?? null,
      anchorTimes: session.anchorTimes,
      dataRelease: runtime.features.release,
      engineSeed: snapshot.seed,
    });
    const out: SessionOutcomeResponse = { stored: true };
    return reply.status(200).send(out);
  });
}
