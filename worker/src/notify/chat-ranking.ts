// The ranking a conversation shows, asked by the worker. It loads the API's own code, so the two can
// never disagree. It only reads the conversation: a second writer would make a live turn fail.
import {
  createEngine,
  type AreaFeatures,
  type HomeSession,
  type Profile,
  type TransitGraphs,
} from "@tokyo/shared";
import type { Pool } from "pg";

import { apiModule } from "../rank.js";

interface ChatSession {
  engine: { snapshot(): { profile: Profile } };
}

interface HomesService {
  open(session: ChatSession): Promise<{ ranking: HomeSession }>;
  warm(): void;
}

interface Runtime {
  sessions: { get(id: string): Promise<ChatSession | undefined> };
  homes?: HomesService;
}

type GetRuntime = () => Promise<Runtime>;

async function load(pool: Pool): Promise<GetRuntime> {
  const [{ loadConfig }, { reloadGraph }, { createAgentRuntimeGetter }, { createHomesService }] =
    await Promise.all([
      apiModule<{ loadConfig(): object }>("config"),
      apiModule<{ reloadGraph(pool: Pool): Promise<TransitGraphs> }>("domain/transit/loader"),
      apiModule<{
        createAgentRuntimeGetter(
          deps: object,
          engine: typeof createEngine,
          options: { createHomes(features: { areas: AreaFeatures[] }): HomesService },
        ): GetRuntime;
      }>("agent/agent-runtime"),
      apiModule<{ createHomesService(deps: object): HomesService }>("homes/view"),
    ]);
  const config = loadConfig();
  const graphs = await reloadGraph(pool);
  return createAgentRuntimeGetter({ pool, graphs }, createEngine, {
    // The room that just opened must already be in the ranking.
    createHomes: ({ areas }) =>
      createHomesService({ pool, graphs, config, areas: async () => areas, refreshMs: 0 }),
  });
}

let runtime: Promise<GetRuntime> | null = null;

export interface ChatRanking {
  profile: Profile;
  ranking: HomeSession;
}

/** Null when the conversation is gone, or was saved by a version this code cannot read. */
export async function chatRanking(pool: Pool, sessionId: string): Promise<ChatRanking | null> {
  runtime ??= load(pool);
  let getRuntime: GetRuntime;
  try {
    getRuntime = await runtime;
  } catch (error) {
    runtime = null;
    throw error;
  }
  const { sessions, homes } = await getRuntime();
  try {
    const session = await sessions.get(sessionId);
    if (!session || !homes) return null;
    const { ranking } = await homes.open(session);
    return { profile: session.engine.snapshot().profile, ranking };
  } catch (error) {
    if (error instanceof Error && error.name === "SessionOutdatedError") return null;
    throw error;
  }
}

/** Every room behind the three picks, other adverts for the same room included. */
export const roomsInTop3 = (ranking: HomeSession): string[] =>
  ranking
    .recommend()
    .shortlist.flatMap((home) => [...home.roomIds, ...home.alsoAt.map((advert) => advert.roomId)]);
