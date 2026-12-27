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

interface ChatCode {
  getRuntime: () => Promise<Runtime>;
  likedWards(session: ChatSession, runtime: Runtime): string[];
}

async function load(pool: Pool): Promise<ChatCode> {
  const [
    { loadConfig },
    { reloadGraph },
    { createAgentRuntimeGetter },
    { createHomesService },
    { likedWards },
  ] = await Promise.all([
    apiModule<{ loadConfig(): object }>("config"),
    apiModule<{ reloadGraph(pool: Pool): Promise<TransitGraphs> }>("domain/transit/loader"),
    apiModule<{
      createAgentRuntimeGetter(
        deps: object,
        engine: typeof createEngine,
        options: { createHomes(features: { areas: AreaFeatures[] }): HomesService },
      ): ChatCode["getRuntime"];
    }>("agent/agent-runtime"),
    apiModule<{ createHomesService(deps: object): HomesService }>("homes/view"),
    apiModule<Pick<ChatCode, "likedWards">>("routes/agent-homes"),
  ]);
  const config = loadConfig();
  const graphs = await reloadGraph(pool);
  const getRuntime = createAgentRuntimeGetter({ pool, graphs }, createEngine, {
    // The room that just opened must already be in the ranking.
    createHomes: ({ areas }) =>
      createHomesService({ pool, graphs, config, areas: async () => areas, refreshMs: 0 }),
  });
  return { getRuntime, likedWards };
}

let code: Promise<ChatCode> | null = null;

export interface ChatRanking {
  profile: Profile;
  ranking: HomeSession;
  likedWards: string[];
}

/** Null when the conversation is gone, or was saved by a version this code cannot read. */
export async function chatRanking(pool: Pool, sessionId: string): Promise<ChatRanking | null> {
  code ??= load(pool);
  let loaded: ChatCode;
  try {
    loaded = await code;
  } catch (error) {
    code = null;
    throw error;
  }
  const runtime = await loaded.getRuntime();
  const { sessions, homes } = runtime;
  try {
    const session = await sessions.get(sessionId);
    if (!session || !homes) return null;
    const { ranking } = await homes.open(session);
    return {
      profile: session.engine.snapshot().profile,
      ranking,
      likedWards: loaded.likedWards(session, runtime),
    };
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
