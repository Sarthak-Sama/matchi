// PUT /v1/agent/session/:id/outcome: the person's opt-in to keep the structured
// outcome of a session for fitting the engine's priors (R15). Stores the
// profile and evidence the engine holds (never the chat; the evidence quote and
// the anchor labels and points are removed), the shortlist last shown, the
// area the person settled on, and the anchor travel times. consent: false
// deletes whatever was stored.
import { sessionOutcomeRequestSchema } from "@tokyo/shared";
import type { AnchorTimes, Evidence, Profile, SessionOutcomeResponse } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { ApiError } from "../application.js";
import type { AgentRuntime } from "../agent/session.js";
import type { DbPool } from "../db.js";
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
    anchors: profile.anchors.map((anchor) => {
      const rest: Partial<typeof anchor> = { ...anchor };
      delete rest.point;
      return { ...rest, label: "" } as typeof anchor;
    }),
  };
}

/** JSON has no NaN: unreachable minutes are stored as null, as agent_sessions does. */
export function encodeTimes(times: AnchorTimes): Record<string, (number | null)[]> {
  return Object.fromEntries(Object.entries(times).map(([id, v]) => [id, Array.from(v, (x) => (Number.isFinite(x) ? x : null))]));
}

/** The evidence without the person's words. */
export function scrubEvidence(evidence: readonly Evidence[]): Evidence[] {
  return evidence.map((e) => {
    const rest: Partial<Evidence> & Record<string, unknown> = { ...e };
    delete rest.quote;
    return rest as Evidence;
  });
}

export function registerAgentOutcomeRoute(app: FastifyInstance, deps: AgentOutcomeDeps): void {
  app.put("/v1/agent/session/:id/outcome", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const body = parseOrThrow(sessionOutcomeRequestSchema, request.body);
    const runtime = await deps.getRuntime();
    const session = await runtime.sessions.get(id);
    if (session === undefined) throw new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${id}"`);

    if (!body.consent) {
      await deps.pool.query("DELETE FROM public.session_outcomes WHERE session_id = $1", [id]);
      const out: SessionOutcomeResponse = { stored: false };
      return reply.status(200).send(out);
    }

    const snapshot = session.engine.snapshot();
    let shortlist: string[] = [];
    try {
      shortlist = session.engine.recommend().shortlist.map((s) => s.localityId);
    } catch {
      // The profile does not allow a shortlist yet; the outcome keeps the evidence alone.
    }
    if (body.finalPick !== undefined && !runtime.features.areaIndex.has(body.finalPick)) {
      throw new ApiError(400, "UNKNOWN_AREA", `Unknown area "${body.finalPick}"`);
    }
    await deps.pool.query(
      `INSERT INTO public.session_outcomes
         (session_id, consent, profile, evidence, shortlist, final_pick, anchor_times, data_release, engine_seed)
       VALUES ($1, true, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6::jsonb, $7, $8)
       ON CONFLICT (session_id) DO UPDATE SET
         profile = EXCLUDED.profile, evidence = EXCLUDED.evidence, shortlist = EXCLUDED.shortlist,
         final_pick = COALESCE(EXCLUDED.final_pick, public.session_outcomes.final_pick),
         anchor_times = EXCLUDED.anchor_times, data_release = EXCLUDED.data_release,
         engine_seed = EXCLUDED.engine_seed, updated_at = now()`,
      [
        id,
        JSON.stringify(scrubProfile(snapshot.profile)),
        JSON.stringify(scrubEvidence(snapshot.evidence)),
        JSON.stringify(shortlist),
        body.finalPick ?? null,
        JSON.stringify(encodeTimes(session.anchorTimes)),
        runtime.features.release,
        snapshot.seed,
      ],
    );
    const out: SessionOutcomeResponse = { stored: true };
    return reply.status(200).send(out);
  });
}
