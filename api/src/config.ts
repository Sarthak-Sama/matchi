import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
const NODE_ENVS = ["development", "production", "test"] as const;

export const RATE_LIMIT_WINDOW = "1 minute";

const switchSchema = (fallback: "0" | "1") =>
  z
    .enum(["0", "1"])
    .default(fallback)
    .transform((value) => value === "1");

const optionalText = () =>
  z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional();

const isOrigin = (value: string | undefined): value is string =>
  value !== undefined &&
  /^https?:/.test(value) &&
  URL.canParse(value) &&
  new URL(value).origin === value;

const belongsTo = (domain: string, origin: string): boolean => {
  const { hostname } = new URL(origin);
  return hostname === domain || hostname.endsWith(`.${domain}`);
};

interface AccountSettings {
  NODE_ENV: (typeof NODE_ENVS)[number];
  CORS_ORIGIN: string;
  API_BASE_URL?: string | undefined;
  AUTH_SECRET?: string | undefined;
  AUTH_COOKIE_DOMAIN?: string | undefined;
  GOOGLE_CLIENT_ID?: string | undefined;
  GOOGLE_CLIENT_SECRET?: string | undefined;
  RESEND_API_KEY?: string | undefined;
  MAIL_FROM?: string | undefined;
}

function* accountProblems(env: AccountSettings): Generator<[keyof AccountSettings, string]> {
  const { CORS_ORIGIN: web, API_BASE_URL: api, AUTH_COOKIE_DOMAIN: domain } = env;
  const production = env.NODE_ENV === "production";
  if ((env.AUTH_SECRET?.length ?? 0) < 32) {
    yield ["AUTH_SECRET", "accounts need a random secret of 32 characters or more"];
  }
  if (!isOrigin(web)) yield ["CORS_ORIGIN", "accounts need the site's one exact origin"];
  if (!isOrigin(api)) yield ["API_BASE_URL", "accounts need the API's own exact origin"];
  if (isOrigin(web) && isOrigin(api)) {
    if (production && !(web.startsWith("https:") && api.startsWith("https:"))) {
      yield ["API_BASE_URL", "the site and the API must both use https in production"];
    }
    if (domain !== undefined && !(belongsTo(domain, web) && belongsTo(domain, api))) {
      yield ["AUTH_COOKIE_DOMAIN", "must be the domain the site and the API share"];
    }
  }
  if (domain === "vercel.app" || (production && domain === undefined)) {
    yield ["AUTH_COOKIE_DOMAIN", "accounts need your own domain, shared by the site and the API"];
  }
  if ((env.GOOGLE_CLIENT_ID === undefined) !== (env.GOOGLE_CLIENT_SECRET === undefined)) {
    yield ["GOOGLE_CLIENT_ID", "set both Google settings or neither"];
  }
  if (production && env.RESEND_API_KEY === undefined) {
    yield ["RESEND_API_KEY", "sign-in links cannot be sent without it"];
  }
  if (env.RESEND_API_KEY !== undefined && env.MAIL_FROM === undefined) {
    yield ["MAIL_FROM", "is required with RESEND_API_KEY"];
  }
}

interface BillingSettings {
  ACCOUNTS_ENABLED: boolean;
  BILLING_ENABLED: boolean;
  HOMES_BY_GRANT: boolean;
  STRIPE_SECRET_KEY?: string | undefined;
  STRIPE_WEBHOOK_SECRET?: string | undefined;
  STRIPE_PRICE_ID?: string | undefined;
  PLAN_PRICE_YEN?: string | undefined;
}

// The three Stripe settings, and how each begins. A wrong one is named, never shown.
const STRIPE_FORMS = {
  STRIPE_SECRET_KEY: /^(sk|rk)_/,
  STRIPE_WEBHOOK_SECRET: /^whsec_/,
  STRIPE_PRICE_ID: /^price_/,
} as const;
const STRIPE_SETTINGS = Object.keys(STRIPE_FORMS) as (keyof typeof STRIPE_FORMS)[];

function* billingProblems(env: BillingSettings): Generator<[keyof BillingSettings, string]> {
  for (const flag of ["BILLING_ENABLED", "HOMES_BY_GRANT"] as const) {
    if (env[flag] && !env.ACCOUNTS_ENABLED) yield [flag, "needs ACCOUNTS_ENABLED=1"];
  }
  if (env.BILLING_ENABLED && !/^[1-9]\d{1,5}$/.test(env.PLAN_PRICE_YEN ?? "")) {
    yield ["PLAN_PRICE_YEN", "billing needs the price a month with tax, in yen, digits only"];
  }
  if (!env.BILLING_ENABLED && STRIPE_SETTINGS.every((name) => env[name] === undefined)) return;
  for (const name of STRIPE_SETTINGS) {
    const form = STRIPE_FORMS[name];
    if (!form.test(env[name] ?? "")) {
      yield [name, `billing needs all three Stripe settings; this one matches ${String(form)}`];
    }
  }
}

interface MailDoorSettings {
  ACCOUNTS_ENABLED: boolean;
  HOMES_ENABLED: boolean;
  MAIL_DOOR_ENABLED: boolean;
  MAIL_DOOR_DOMAIN?: string | undefined;
  RESEND_WEBHOOK_SECRET?: string | undefined;
}

const MAIL_DOMAIN = /^([a-z0-9-]+\.)+[a-z0-9-]+$/;
const WEBHOOK_SECRET = /^whsec_[A-Za-z0-9+/]{32,}=*$/;

function* mailDoorProblems(env: MailDoorSettings): Generator<[keyof MailDoorSettings, string]> {
  if (!env.MAIL_DOOR_ENABLED) return;
  for (const flag of ["ACCOUNTS_ENABLED", "HOMES_ENABLED"] as const) {
    if (!env[flag]) yield ["MAIL_DOOR_ENABLED", `needs ${flag}=1`];
  }
  if (!MAIL_DOMAIN.test(env.MAIL_DOOR_DOMAIN ?? "")) {
    yield ["MAIL_DOOR_DOMAIN", "the mail door needs the bare domain, in small letters"];
  }
  if (!WEBHOOK_SECRET.test(env.RESEND_WEBHOOK_SECRET ?? "")) {
    yield ["RESEND_WEBHOOK_SECRET", "the mail door needs the webhook's signing secret, whsec_…"];
  }
}

type InquirySettings = MailDoorSettings & {
  INQUIRY_SEND_ENABLED: boolean;
  REPLY_READING_ENABLED: boolean;
};

function* inquiryProblems(env: InquirySettings): Generator<[keyof InquirySettings, string]> {
  for (const flag of ["INQUIRY_SEND_ENABLED", "REPLY_READING_ENABLED"] as const) {
    if (!env[flag]) continue;
    if (!env.ACCOUNTS_ENABLED || !env.HOMES_ENABLED) {
      yield [flag, "needs ACCOUNTS_ENABLED=1 and HOMES_ENABLED=1"];
    }
    if (!MAIL_DOMAIN.test(env.MAIL_DOOR_DOMAIN ?? "")) {
      yield [flag, "needs MAIL_DOOR_DOMAIN, the bare domain replies come to, in small letters"];
    }
    if (!WEBHOOK_SECRET.test(env.RESEND_WEBHOOK_SECRET ?? "")) {
      yield [flag, "needs RESEND_WEBHOOK_SECRET, the webhook's signing secret, whsec_…"];
    }
  }
}

const envSchema = z
  .object({
    DATABASE_URL: z.string("DATABASE_URL is required").min(1, "DATABASE_URL is required"),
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
    // See agent/turn-gate.ts.
    AGENT_TURNS_WORKING: z.coerce.number().int().positive().default(2),
    AGENT_TURNS_OPEN: z.coerce.number().int().positive().default(12),
    AGENT_TURN_WAIT_MS: z.coerce.number().int().positive().default(2_000),
    AGENT_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().optional(),
    AGENT_MAX_TOKENS_PER_TURN: z.coerce.number().int().positive().optional(),
    AGENT_MAX_TOKENS_PER_SESSION: z.coerce.number().int().positive().optional(),
    AGENT_YEN_PER_MTOK_INPUT: z.coerce.number().nonnegative().optional(),
    AGENT_YEN_PER_MTOK_OUTPUT: z.coerce.number().nonnegative().optional(),
    // What a plan allows one account. They apply only while accounts and billing are both on.
    ACCOUNT_TURNS_PER_DAY: z.coerce.number().int().positive().default(60),
    ACCOUNT_TASTE_PER_DAY: z.coerce.number().int().positive().default(40),
    ACCOUNT_CHECKS_PER_HOUR: z.coerce.number().int().positive().default(20),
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
    API_BASE_URL: optionalText(),
    AUTH_SECRET: optionalText(),
    AUTH_COOKIE_DOMAIN: optionalText(),
    GOOGLE_CLIENT_ID: optionalText(),
    GOOGLE_CLIENT_SECRET: optionalText(),
    RESEND_API_KEY: optionalText(),
    MAIL_FROM: optionalText(),
    ALERTS_ENABLED: switchSchema("0"),
    VAPID_PUBLIC_KEY: z.string().optional(),
    MAIL_DOOR_ENABLED: switchSchema("0"),
    MAIL_DOOR_DOMAIN: optionalText(),
    RESEND_WEBHOOK_SECRET: optionalText(),
    INQUIRY_SEND_ENABLED: switchSchema("0"),
    REPLY_READING_ENABLED: switchSchema("0"),
    BILLING_ENABLED: switchSchema("0"),
    STRIPE_SECRET_KEY: optionalText(),
    STRIPE_WEBHOOK_SECRET: optionalText(),
    STRIPE_PRICE_ID: optionalText(),
    PLAN_PRICE_YEN: optionalText(),
    HOMES_BY_GRANT: switchSchema("0"),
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
  })
  .superRefine((env, context) => {
    const problems = [
      ...billingProblems(env),
      ...mailDoorProblems(env),
      ...inquiryProblems(env),
      ...(env.ACCOUNTS_ENABLED ? accountProblems(env) : []),
    ];
    for (const [setting, message] of problems) {
      context.addIssue({ code: "custom", path: [setting], message });
    }
  });

export type Config = z.infer<typeof envSchema>;

export type AgentLimits = Pick<
  Config,
  | "AGENT_DAILY_TURNS_PER_IP"
  | "AGENT_DAILY_SESSIONS_PER_IP"
  | "AGENT_TURNS_WORKING"
  | "AGENT_TURNS_OPEN"
  | "AGENT_TURN_WAIT_MS"
  | "AGENT_DAILY_TOKEN_BUDGET"
  | "AGENT_MAX_TOKENS_PER_TURN"
  | "AGENT_MAX_TOKENS_PER_SESSION"
  | "AGENT_YEN_PER_MTOK_INPUT"
  | "AGENT_YEN_PER_MTOK_OUTPUT"
>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty line in .env means the setting is not given. Left in, a number would read as 0.
  const given = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim() !== ""));
  const parsed = envSchema.safeParse(given);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `  - ${path}: ${issue.message}`;
    });
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
