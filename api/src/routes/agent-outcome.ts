import {
  HomeActionsSchema,
  HomeScreensSchema,
  TOOK_NONE,
  sessionOutcomeRequestSchema,
  tookPick,
} from "@tokyo/shared";
import type {
  Engine,
  Evidence,
  HomeAction,
  HomeScreen,
  HomeSession,
  LoggedEvidence,
  Profile,
  SessionOutcomeResponse,
  SessionOutcomeView,
} from "@tokyo/shared";
import { inTransaction } from "@tokyo/shared/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { AgentSession } from "../agent/session.js";
import { requireSession, sessionNotFound, viewerOf } from "../agent/session-guard.js";
import { encodeAnchorTimes } from "../agent/session-store-pg.js";
import { isUnknownHome } from "../agent/tool-homes.js";
import { homeDb, rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { runtimeFor } from "../homes/entitlements.js";
import { savedHomes } from "../homes/saved.js";
import type { HomesService } from "../homes/service.js";
import { omit } from "../lib/omit.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentOutcomeDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

const ASK_AFTER_MS = 30 * 24 * 3_600_000;
const MAX_SCREENS = 40;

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
  return (
    evidence
      // A style word is the person's own word, and a style pick can be a picture they added.
      .filter((item) => item.type !== "style_word" && item.type !== "pick_style")
      .map((item) => omit(item, ["quote"]))
  );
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
       final_pick = CASE WHEN public.session_outcomes.final_pick LIKE 'home:%'
         THEN public.session_outcomes.final_pick
         ELSE COALESCE(EXCLUDED.final_pick, public.session_outcomes.final_pick) END,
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

function screenOf(ranking: HomeSession, shown: readonly string[]): HomeScreen["homes"] {
  return [...new Set(shown)].flatMap((id) => {
    try {
      return [omit(ranking.vector(id), ["look"])];
    } catch (err) {
      // Taken off its site since the page was made.
      if (isUnknownHome(err)) return [];
      throw err;
    }
  });
}

function actionFrom(item: LoggedEvidence, screen: HomeScreen | undefined): HomeAction | null {
  if (item.type !== "choose_home" && item.type !== "reject_home") return null;
  const { house } = item.type === "choose_home" ? item.chosen : item.home;
  const wasShown = screen?.homes.some((home) => home.house === house) ?? false;
  return {
    id: item.id,
    kind: item.type === "choose_home" ? "choose" : "reject",
    house,
    // One home beside one other: the answer to "this or that?", not a choice from the list.
    ...(item.type === "choose_home" && item.over.length === 1 ? { over: item.over[0]!.house } : {}),
    ...(item.type === "reject_home" && item.reason ? { reason: item.reason } : {}),
    screen: wasShown ? screen!.n : null,
  };
}

// The page reports each screen as it appears, so a choice made since was made from the last one.
function withNewHomes(
  before: { screens: readonly HomeScreen[]; actions: readonly HomeAction[] },
  evidence: readonly LoggedEvidence[],
  homes: HomeScreen["homes"],
): { screens: HomeScreen[]; actions: HomeAction[] } {
  const last = before.screens.at(-1);
  const known = new Map(before.actions.map((action) => [action.id, action]));
  // An answer taken back is no longer in the conversation, and leaves here too.
  const actions = evidence.flatMap((item) => known.get(item.id) ?? actionFrom(item, last) ?? []);
  const used = new Set(actions.map((action) => action.screen));
  const kept = before.screens.filter((screen) => used.has(screen.n)).slice(-MAX_SCREENS);
  return { screens: [...kept, { n: (last?.n ?? -1) + 1, homes }], actions };
}

async function saveHomes(
  pool: DbPool,
  sessionId: string,
  evidence: readonly LoggedEvidence[],
  homes: HomeScreen["homes"],
): Promise<void> {
  await inTransaction(homeDb(pool), async (db) => {
    const { rows } = await db.query(
      `SELECT home_shown AS screens, home_actions AS actions
       FROM public.session_outcomes WHERE session_id = $1 FOR UPDATE`,
      [sessionId],
    );
    // Consent was withdrawn meanwhile.
    if (rows.length === 0) return;
    const { screens, actions } = rows[0] as { screens: unknown; actions: unknown };
    const next = withNewHomes(
      { screens: HomeScreensSchema.parse(screens), actions: HomeActionsSchema.parse(actions) },
      evidence,
      homes,
    );
    await db.query(
      `UPDATE public.session_outcomes SET home_shown = $2::jsonb, home_actions = $3::jsonb
       WHERE session_id = $1`,
      [sessionId, JSON.stringify(next.screens), JSON.stringify(next.actions)],
    );
  });
}

type TookOneOf = SessionOutcomeView["tookOneOf"];

// Every home they kept, once thirty days have passed since the first of them.
async function homesToAskAbout(
  pool: DbPool,
  homes: HomesService,
  session: AgentSession,
): Promise<TookOneOf> {
  const kept = (await savedHomes(pool, homes, { sessionId: session.id })).homes;
  const savedAt = new Map(
    (session.engine.snapshot().evidence as LoggedEvidence[]).flatMap((item) =>
      item.type === "choose_home" && item.at ? [[item.id, item.at] as const] : [],
    ),
  );
  const times = kept.flatMap((home) => [
    home.since,
    ...home.choiceIds.map((id) => savedAt.get(id) ?? null),
  ]);
  const isTime = times.some((at) => at !== null && Date.now() - Date.parse(at) >= ASK_AFTER_MS);
  if (!isTime) return null;
  return kept.map((home) => ({
    id: home.houseId ?? `watch:${home.watchId}`,
    name: home.name ?? "A home that is no longer listed",
  }));
}

async function outcomeView(
  pool: DbPool,
  homes: HomesService | undefined,
  session: AgentSession,
): Promise<SessionOutcomeView> {
  const [row] = await rowsOf<{ stored: boolean; answered: boolean }>(
    pool,
    `SELECT s.took_answered_at IS NOT NULL AS answered,
       EXISTS (SELECT 1 FROM public.session_outcomes o WHERE o.session_id = s.id) AS stored
     FROM public.agent_sessions s WHERE s.id = $1`,
    [session.id],
  );
  // The answer is kept with the outcome, so only people who share theirs are asked.
  const mayAsk = row !== undefined && row.stored && !row.answered && homes !== undefined;
  return {
    stored: row?.stored ?? false,
    tookOneOf: mayAsk ? await homesToAskAbout(pool, homes, session) : null,
  };
}

async function saveTook(
  pool: DbPool,
  homes: HomesService | undefined,
  session: AgentSession,
  took: string | null,
): Promise<void> {
  const { tookOneOf } = await outcomeView(pool, homes, session);
  // Answered already, perhaps in another tab.
  if (tookOneOf === null) return;
  if (took !== null && took !== TOOK_NONE && !tookOneOf.some((home) => home.id === took)) {
    throw new ApiError(400, "UNKNOWN_HOME", "That home isn’t one you saved here.");
  }
  await inTransaction(homeDb(pool), async (db) => {
    const { rows } = await db.query(
      `UPDATE public.agent_sessions SET took_answered_at = now()
       WHERE id = $1 AND took_answered_at IS NULL RETURNING id`,
      [session.id],
    );
    if (rows.length === 0 || took === null) return;
    await db.query("UPDATE public.session_outcomes SET final_pick = $2 WHERE session_id = $1", [
      session.id,
      tookPick(took),
    ]);
  });
}

export function registerAgentOutcomeRoute(app: FastifyInstance, deps: AgentOutcomeDeps): void {
  app.get("/v1/agent/session/:id/outcome", async (request): Promise<SessionOutcomeView> => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const [runtime, viewer] = await Promise.all([
      runtimeFor(deps.getRuntime, request),
      viewerOf(request),
    ]);
    const session = await requireSession(runtime.sessions, id, viewer);
    return outcomeView(deps.pool, runtime.homes, session);
  });

  app.put("/v1/agent/session/:id/outcome", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const body = parseOrThrow(sessionOutcomeRequestSchema, request.body);
    const [runtime, viewer] = await Promise.all([
      runtimeFor(deps.getRuntime, request),
      viewerOf(request),
    ]);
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
    if (body.shown && runtime.homes) {
      const { ranking } = await runtime.homes.open(session);
      const evidence = snapshot.evidence as LoggedEvidence[];
      await saveHomes(deps.pool, id, evidence, screenOf(ranking, body.shown));
    }
    if (body.took !== undefined) await saveTook(deps.pool, runtime.homes, session, body.took);
    const out: SessionOutcomeResponse = { stored: true };
    return reply.status(200).send(out);
  });
}
