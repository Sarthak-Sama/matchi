import type { Config } from "../config.js";
import { buildGraphs } from "@tokyo/shared";
import type { RailEdgeRow, TransitGraphs } from "@tokyo/shared";

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    DATABASE_URL: "postgresql://tokyo:tokyo@localhost:5432/tokyo_test",
    PORT: 4000,
    HOST: "0.0.0.0",
    LOG_LEVEL: "silent",
    CORS_ORIGIN: "*",
    NODE_ENV: "test",
    RATE_LIMIT_MAX: 100,
    RATE_LIMIT_OPTIMIZE_MAX: 20,
    DATABASE_POOL_MAX: 2,
    DATABASE_POOL_IDLE_TIMEOUT_MS: 5_000,
    TRUST_PROXY: false,
    AGENT_DAILY_TURNS_PER_IP: 200,
    AGENT_DAILY_SESSIONS_PER_IP: 30,
    AGENT_TURNS_WORKING: 2,
    AGENT_TURNS_OPEN: 12,
    AGENT_TURN_WAIT_MS: 2_000,
    ACCOUNT_TURNS_PER_DAY: 60,
    ACCOUNT_TASTE_PER_DAY: 40,
    ACCOUNT_CHECKS_PER_HOUR: 20,
    AGENT_QUERY_AREAS: false,
    HOMES_ENABLED: false,
    HOMES_SAMPLE: false,
    LIVE_LOOK_ENABLED: false,
    EXTENSION_ENABLED: true,
    PASTE_ENABLED: true,
    TASTE_ENABLED: true,
    CARD_PHOTOS: "off",
    ACCOUNTS_ENABLED: false,
    ALERTS_ENABLED: false,
    MAIL_DOOR_ENABLED: false,
    INQUIRY_SEND_ENABLED: false,
    REPLY_READING_ENABLED: false,
    BILLING_ENABLED: false,
    HOMES_BY_GRANT: false,
    WORKER_URL: "http://127.0.0.1:8790",
    ...overrides,
  };
}

export function emptyGraphs(): TransitGraphs {
  return buildGraphs([]);
}

export function graphsFromEdges(edges: readonly RailEdgeRow[]): TransitGraphs {
  return buildGraphs(edges);
}
