import { z } from "zod";

import type { Db } from "./open-page.js";

export interface ModelImage {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png" | "image/webp";
}

type VisionTask = "read_plan" | "check_wishes" | "read_screenshot" | "read_flyer";

export interface ModelUse {
  tokens: number;
  yen: number;
}

export interface VisionOptions {
  // Where spending is counted and capped. Without it nothing is asked.
  db?: Db;
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  // Told what each paid request came to, for whoever keeps account of it. Must not fail.
  onUse?: (use: ModelUse) => Promise<void>;
}

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_DAILY_YEN = 50;
// Used only when the provider states no cost and none is configured. High, so the cap errs early.
const DEAREST_YEN_PER_MTOK = { input: 500, output: 2000 };
const TIMEOUT_MS = 45_000;
const MAX_ANSWER_TOKENS = 3000;
const TOKENS_PER_IMAGE = 2000;
const MAX_IMAGES = 16;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;

// Spending is kept beside the chat's daily counts. The `tokens` column of this row holds
// thousandths of a yen, so the cap can be taken in one statement.
export const SPENT_KEY = "vision_milliyen";
const TOKENS_KEY = "vision_tokens";

interface Setup {
  url: string;
  apiKey: string;
  model: string;
  effort: string;
  capMilliYen: number;
  yenPerMtok: { input: number; output: number };
}

const numberOr = (value: string | undefined, fallback: number): number =>
  value && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;

function setupFrom(task: VisionTask, env: NodeJS.ProcessEnv): Setup | null {
  const apiKey = env["AGENT_MODEL_API_KEY"];
  const chosen = env[`VISION_MODEL_${task.toUpperCase()}`];
  // Floor plans stay off until a model is named for them: the chat model called some walk-through
  // rooms private, which is the one mistake that hurts people sharing a flat.
  const model = chosen || (task === "read_plan" ? undefined : env["AGENT_MODEL"]);
  if (!apiKey || !model) return null;
  const base = env["AGENT_MODEL_BASE_URL"] || DEFAULT_BASE_URL;
  return {
    url: `${base.replace(/\/+$/, "")}/chat/completions`,
    apiKey,
    model,
    effort: env["VISION_REASONING_EFFORT"] || "none",
    capMilliYen: Math.round(numberOr(env["VISION_DAILY_YEN"], DEFAULT_DAILY_YEN) * 1000),
    yenPerMtok: {
      input: numberOr(env["AGENT_YEN_PER_MTOK_INPUT"], DEAREST_YEN_PER_MTOK.input),
      output: numberOr(env["AGENT_YEN_PER_MTOK_OUTPUT"], DEAREST_YEN_PER_MTOK.output),
    },
  };
}

function saneSize(images: readonly ModelImage[]): boolean {
  const total = images.reduce((sum, image) => sum + image.bytes.byteLength, 0);
  return (
    images.length <= MAX_IMAGES &&
    total <= MAX_TOTAL_BYTES &&
    images.every(({ bytes }) => bytes.byteLength > 0 && bytes.byteLength <= MAX_IMAGE_BYTES)
  );
}

const dataUrl = ({ bytes, mime }: ModelImage): string =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

function requestBody(
  setup: Setup,
  task: VisionTask,
  images: readonly ModelImage[],
  prompt: string,
  schema: z.ZodType,
): string {
  const content = [
    { type: "text", text: prompt },
    ...images.map((image) => ({ type: "image_url", image_url: { url: dataUrl(image) } })),
  ];
  return JSON.stringify({
    model: setup.model,
    messages: [{ role: "user", content }],
    max_tokens: MAX_ANSWER_TOKENS,
    temperature: 0,
    reasoning_effort: setup.effort,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: task,
        strict: true,
        schema: z.toJSONSchema(schema, { unrepresentable: "any" }),
      },
    },
  });
}

// Takes the most one call could cost before making it. Null when that would pass today's cap.
async function reserve(db: Db, milliYen: number, capMilliYen: number): Promise<string | null> {
  const { rows } = await db.query(
    `INSERT INTO public.agent_usage AS u (day, key, turns, tokens)
     SELECT (now() AT TIME ZONE 'UTC')::date, $1, 1, $2::int WHERE $2::int <= $3::int
     ON CONFLICT (day, key) DO UPDATE
       SET turns = u.turns + 1, tokens = u.tokens + EXCLUDED.tokens
       WHERE u.tokens + EXCLUDED.tokens <= $3::int
     RETURNING u.day::text AS day`,
    [SPENT_KEY, milliYen, capMilliYen],
  );
  return (rows[0] as { day: string } | undefined)?.day ?? null;
}

async function settle(db: Db, day: string, changeMilliYen: number, tokens: number): Promise<void> {
  await db.query(
    "UPDATE public.agent_usage SET tokens = greatest(0, tokens + $3::int) WHERE day = $1::date AND key = $2",
    [day, SPENT_KEY, changeMilliYen],
  );
  await db.query(
    `INSERT INTO public.agent_usage AS u (day, key, tokens) VALUES ($1::date, $2, $3::int)
     ON CONFLICT (day, key) DO UPDATE SET tokens = u.tokens + EXCLUDED.tokens`,
    [day, TOKENS_KEY, tokens],
  );
}

const ReplySchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});
type Reply = z.infer<typeof ReplySchema>;

function costYen(setup: Setup, headers: Headers, usage: Reply["usage"]): number | null {
  const stated = headers.get("x-cost");
  if (stated && headers.get("x-cost-currency")?.toLowerCase() === "jpy") {
    return numberOr(stated, 0);
  }
  if (!usage) return null;
  const { input, output } = setup.yenPerMtok;
  return (usage.prompt_tokens * input + usage.completion_tokens * output) / 1_000_000;
}

// The model's words, or null when there is no answer to be had.
async function ask(
  setup: Setup,
  body: string,
  estimateMilliYen: number,
  db: Db,
  { fetch: send = fetch, onUse }: VisionOptions,
): Promise<string | null> {
  const day = await reserve(db, estimateMilliYen, setup.capMilliYen);
  if (!day) return null;
  // A timeout or a lost connection may still be billed, so the reservation stays.
  const response = await send(setup.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${setup.apiKey}`,
      "x-aiand-metrics": "true",
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status < 500) await settle(db, day, -estimateMilliYen, 0);
    console.warn(`vision model answered HTTP ${response.status}`);
    return null;
  }
  const reply = ReplySchema.safeParse(await response.json().catch(() => null));
  const usage = reply.data?.usage;
  const yen = costYen(setup, response.headers, usage);
  const tokens = usage ? usage.prompt_tokens + usage.completion_tokens : 0;
  await settle(db, day, yen === null ? 0 : Math.ceil(yen * 1000) - estimateMilliYen, tokens);
  await onUse?.({ tokens, yen: yen ?? estimateMilliYen / 1000 });
  return reply.data?.choices[0]?.message.content ?? "";
}

function fitted<T>(text: string, schema: z.ZodType<T>): { data: T } | null {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? { data: result.data } : null;
  } catch {
    return null;
  }
}

// Null when the model is not configured, the spending cap is reached, or the answer does not fit the schema.
export async function visionJson<T>(
  task: VisionTask,
  images: readonly ModelImage[],
  prompt: string,
  schema: z.ZodType<T>,
  options: VisionOptions = {},
): Promise<T | null> {
  try {
    const setup = setupFrom(task, options.env ?? process.env);
    if (!setup || !options.db || !saneSize(images)) return null;
    const body = requestBody(setup, task, images, prompt, schema);
    const { input, output } = setup.yenPerMtok;
    const inputTokens = images.length * TOKENS_PER_IMAGE + prompt.length;
    const estimate = Math.ceil((inputTokens * input + MAX_ANSWER_TOKENS * output) / 1000);
    // Asked a second time only when the answer does not fit.
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await ask(setup, body, estimate, options.db, options);
      if (text === null) return null;
      const answer = fitted(text, schema);
      if (answer) return answer.data;
    }
    return null;
  } catch (error) {
    // The name only: a message could quote the request.
    console.warn(`vision ${task} failed: ${error instanceof Error ? error.name : "error"}`);
    return null;
  }
}
