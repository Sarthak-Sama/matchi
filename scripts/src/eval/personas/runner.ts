// Replays a persona against a running API:
//   POST /v1/agent/session            -> { sessionId }
//   POST /v1/agent/turn {sessionId, message}   -> text/event-stream of AgentStreamEvent frames
import { AgentStreamEventSchema } from "@tokyo/shared";
import type { AgentStreamEvent } from "@tokyo/shared";
import type { Pool } from "pg";

import type { Persona } from "./definitions.js";
import { asRecord, type Transcript } from "./transcript.js";
import { fetchTurnRecords } from "./turn-records.js";

/** A turn request (headers and the whole stream) that outlasts this is abandoned; the API's own turn deadline is 60 s. */
const TURN_TIMEOUT_MS = 90_000;

/** Matches the API's per-minute limiter window (RATE_LIMIT_WINDOW in api/src/config.ts). */
const RATE_LIMIT_BACKOFF_MS = 15_000;
export const MAX_RATE_LIMIT_WAIT_MS = 60_000;
export const MAX_RATE_LIMIT_RETRIES = 3;

/** Parses a text/event-stream body into AgentStreamEvents; frames that do not validate go to `invalid`. */
export function parseSse(body: string): { events: AgentStreamEvent[]; invalid: string[] } {
  const events: AgentStreamEvent[] = [];
  const invalid: string[] = [];
  for (const frame of body.replace(/\r\n/g, "\n").split("\n\n")) {
    const trimmed = frame.trim();
    if (trimmed === "") continue;
    const data = trimmed
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    try {
      const parsed = AgentStreamEventSchema.safeParse(JSON.parse(data));
      if (parsed.success) events.push(parsed.data as AgentStreamEvent);
      else invalid.push(trimmed.slice(0, 200));
    } catch {
      invalid.push(trimmed.slice(0, 200));
    }
  }
  return { events, invalid };
}

/** Seconds in Retry-After, else a bounded backoff that grows with each attempt (attempt 0 is the first retry). */
export function rateLimitWaitMs(retryAfter: string | null, attempt: number): number {
  const seconds = retryAfter === null || retryAfter.trim() === "" ? NaN : Number(retryAfter);
  const wanted =
    Number.isFinite(seconds) && seconds >= 0
      ? seconds * 1000
      : RATE_LIMIT_BACKOFF_MS * (attempt + 1);
  return Math.min(wanted, MAX_RATE_LIMIT_WAIT_MS);
}

const sleepMs = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * POSTs a turn, waiting and retrying when the per-minute limiter answers 429, so a fast eval does not measure its own burst.
 * A 429 that outlasts the retries is returned as is and fails "stream completes". DAILY_LIMIT is not retried: it will not clear in a minute.
 */
export async function postTurn(
  fetchImpl: typeof fetch,
  url: string,
  body: string,
  sleep: (ms: number) => Promise<void> = sleepMs,
): Promise<{ res: Response; text: string }> {
  for (let attempt = 0; ; attempt++) {
    // One deadline per attempt, covering the stream: a hung model must not hang the whole run.
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
    });
    const text = await res.text();
    const retryable =
      res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES && !text.includes("DAILY_LIMIT");
    if (!retryable) return { res, text };
    const wait = rateLimitWaitMs(res.headers.get("retry-after"), attempt);
    console.warn(
      `rate limited (429) on ${url}; waiting ${Math.round(wait / 1000)}s before retry ${attempt + 1}/${MAX_RATE_LIMIT_RETRIES}`,
    );
    await sleep(wait);
  }
}

export async function runPersona(
  persona: Persona,
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Transcript> {
  const transcript: Transcript = { persona: persona.id, sessionId: null, turns: [], probes: {} };
  const created = await fetchImpl(`${baseUrl}/v1/agent/session`, { method: "POST" });
  if (!created.ok) throw new Error(`POST /v1/agent/session answered ${created.status}`);
  const sessionId = (asRecord(await created.json())?.["sessionId"] as string | undefined) ?? null;
  if (!sessionId) throw new Error("POST /v1/agent/session returned no sessionId");
  transcript.sessionId = sessionId;

  for (const m of persona.messages) {
    const message = typeof m === "string" ? m : m(transcript);
    const startedAt = Date.now();
    let answered: { res: Response; text: string };
    try {
      answered = await postTurn(
        fetchImpl,
        `${baseUrl}/v1/agent/turn`,
        JSON.stringify({ sessionId, message }),
      );
    } catch (err) {
      // A timeout or a dropped connection fails this persona's stream check; the run goes on.
      const reason = err instanceof Error ? err.message : String(err);
      transcript.turns.push({
        message,
        httpStatus: 0,
        ms: Date.now() - startedAt,
        events: [],
        invalidFrames: [`request failed: ${reason}`],
      });
      break;
    }
    const { res, text } = answered;
    const parsed = res.ok ? parseSse(text) : { events: [], invalid: [text.slice(0, 200)] };
    transcript.turns.push({
      message,
      httpStatus: res.status,
      ms: Date.now() - startedAt,
      events: parsed.events,
      invalidFrames: parsed.invalid,
    });
    if (!res.ok) break;
  }
  if (persona.afterRun) {
    try {
      transcript.probes = await persona.afterRun({ baseUrl, transcript, fetchImpl });
    } catch {
      transcript.probes = {};
    }
  }
  return transcript;
}

/** Reads the session's server-side turn records into the transcript's probes; a failed read is recorded, not thrown. */
export async function attachTurnRecords(transcript: Transcript, pool: Pool | null): Promise<void> {
  if (pool === null || transcript.sessionId === null) return;
  try {
    transcript.probes.turnRecords = await fetchTurnRecords(pool, transcript.sessionId);
  } catch (err) {
    transcript.probes.turnRecordsError = err instanceof Error ? err.message : String(err);
  }
}
