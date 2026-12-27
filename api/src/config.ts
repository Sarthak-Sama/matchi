import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
const NODE_ENVS = ["development", "production", "test"] as const;

export const RATE_LIMIT_WINDOW = "1 minute";

const switchSchema = (fallback: "0" | "1") =>
  z
    .enum(["0", "1"])
    .default(fallback)
    .transform((value) => value === "1");

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().min(1).default("0.0.0.0"),
    LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    CORS_ORIGIN: z.string().min(1).default("https://matchi-web-ten.vercel.app"),
    NODE_ENV: z.enum(NODE_ENVS).default("development"),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_OPTIMIZE_MAX: z.coerce.number().int().positive().default(20),
    DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(20).default(5),
    DATABASE_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(5_000),

    TRUST_PROXY: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),

    AGENT_DAILY_TURNS_PER_IP: z.coerce.number().int().positive().default(200),
    AGENT_DAILY_SESSIONS_PER_IP: z.coerce.number().int().positive().default(30),
    AGENT_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().optional(),
    AGENT_MAX_TOKENS_PER_TURN: z.coerce.number().int().positive().optional(),
    AGENT_MAX_TOKENS_PER_SESSION: z.coerce.number().int().positive().optional(),
    AGENT_YEN_PER_MTOK_INPUT: z.coerce.number().nonnegative().optional(),
    AGENT_YEN_PER_MTOK_OUTPUT: z.coerce.number().nonnegative().optional(),
    AGENT_DATABASE_URL: z.string().min(1).optional(),
    CRON_SECRET: z.string().min(1).optional(),
    AGENT_QUERY_AREAS: z
      .string()
      .optional()
      .transform((value) => value === "1"),

    // Where the worker reads photos off a person's screen, and the word it asks for. Without a
    // secret the worker only answers this computer.
    WORKER_URL: z.url().default("http://127.0.0.1:8790"),
    WORKER_SECRET: z.string().min(16).optional(),

    HOMES_ENABLED: switchSchema("0"),
    HOMES_SAMPLE: switchSchema("0"),
    LIVE_LOOK_ENABLED: switchSchema("0"),
    EXTENSION_ENABLED: switchSchema("1"),
    PASTE_ENABLED: switchSchema("1"),
    TASTE_ENABLED: switchSchema("1"),
    CARD_PHOTOS: z.enum(["off", "owner", "preview"]).default("off"),
    ACCOUNTS_ENABLED: switchSchema("0"),
    ALERTS_ENABLED: switchSchema("0"),
    MAIL_DOOR_ENABLED: switchSchema("0"),
    INQUIRY_SEND_ENABLED: switchSchema("0"),
    REPLY_READING_ENABLED: switchSchema("0"),
    BILLING_ENABLED: switchSchema("0"),
  })
  .refine((env) => !(env.NODE_ENV === "production" && env.HOMES_SAMPLE), {
    path: ["HOMES_SAMPLE"],
    message: "sample homes must never be shown in production",
  })
  .refine((env) => !(env.NODE_ENV === "production" && env.CARD_PHOTOS === "owner"), {
    path: ["CARD_PHOTOS"],
    message: '"owner" is for the owner\'s own computer only',
  })
  .refine((env) => !(env.NODE_ENV === "production" && env.CORS_ORIGIN === "*"), {
    path: ["CORS_ORIGIN"],
    message:
      'must name explicit origins in production (e.g. "https://matchi.app") — "*" is development-only',
  });

export type Config = z.infer<typeof envSchema>;

export type AgentLimits = Pick<
  Config,
  | "AGENT_DAILY_TURNS_PER_IP"
  | "AGENT_DAILY_SESSIONS_PER_IP"
  | "AGENT_DAILY_TOKEN_BUDGET"
  | "AGENT_MAX_TOKENS_PER_TURN"
  | "AGENT_MAX_TOKENS_PER_SESSION"
  | "AGENT_YEN_PER_MTOK_INPUT"
  | "AGENT_YEN_PER_MTOK_OUTPUT"
>;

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
