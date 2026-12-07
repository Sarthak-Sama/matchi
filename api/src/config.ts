import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
const NODE_ENVS = ["development", "production", "test"] as const;

// Daily agent limits live in their own schema so usage.ts can read them from the
// environment without needing the rest of the API configuration.
const agentLimitsShape = {
  AGENT_DAILY_TURNS_PER_IP: z.coerce.number().int().positive().default(200),
  AGENT_DAILY_SESSIONS_PER_IP: z.coerce.number().int().positive().default(30),
  // Global across all IPs; unset means unlimited.
  AGENT_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().optional(),
  // Per turn and per session; unset uses the defaults in loop.ts.
  AGENT_MAX_TOKENS_PER_TURN: z.coerce.number().int().positive().optional(),
  AGENT_MAX_TOKENS_PER_SESSION: z.coerce.number().int().positive().optional(),
  // Yen per million tokens; a turn's cost is recorded only when both are set.
  AGENT_YEN_PER_MTOK_INPUT: z.coerce.number().nonnegative().optional(),
  AGENT_YEN_PER_MTOK_OUTPUT: z.coerce.number().nonnegative().optional(),
};

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().min(1).default("0.0.0.0"),
    LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    // Matchi is deployed as separate web and API projects. Keep the fallback
    // explicit so Preview deployments remain safe and usable even when the
    // dashboard variable has only been configured for Production.
    CORS_ORIGIN: z.string().min(1).default("https://matchi-web-ten.vercel.app"),
    NODE_ENV: z.enum(NODE_ENVS).default("development"),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_OPTIMIZE_MAX: z.coerce.number().int().positive().default(20),

    // Behind Neon's pooler (the "-pooler" host, PgBouncer in transaction mode)
    // many client connections share few server ones, so each instance can hold
    // several. A direct endpoint allows far fewer: set 2 there.
    DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(20).default(5),
    DATABASE_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(5_000),

    TRUST_PROXY: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),

    ...agentLimitsShape,
    // Read-only role for query_areas (see `pnpm db:agent-role`). Unset keeps
    // the tool disabled.
    AGENT_DATABASE_URL: z.string().min(1).optional(),
    // Bearer secret for the scheduled session cleanup; unset keeps that route off.
    CRON_SECRET: z.string().min(1).optional(),
  })
  .refine((env) => !(env.NODE_ENV === "production" && env.CORS_ORIGIN === "*"), {
    path: ["CORS_ORIGIN"],
    message:
      'must name explicit origins in production (e.g. "https://matchi.app") — "*" is development-only',
  });

const agentLimitsSchema = z.object(agentLimitsShape);

export type AgentLimits = z.infer<typeof agentLimitsSchema>;

export function loadAgentLimits(env: NodeJS.ProcessEnv = process.env): AgentLimits {
  return agentLimitsSchema.parse(env);
}

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `  - ${path}: ${issue.message}`;
    });
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
