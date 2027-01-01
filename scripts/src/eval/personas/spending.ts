import type { Persona } from "./definitions.js";
import { eventsOfType, type Transcript } from "./transcript.js";

// More than a message has cost so far, for a server whose records can't be read.
export const YEN_PER_MESSAGE = 2;

// What a persona may cost at most, so that one is only begun when all of it can be paid for.
export const mostYen = (persona: Persona): number => persona.messages.length * YEN_PER_MESSAGE;

export function spentYen({ turns, probes }: Transcript): number {
  const costs = probes.turnRecords?.map(({ costYen }) => costYen) ?? [];
  const isKnown = costs.length >= turns.length && costs.every((yen) => typeof yen === "number");
  return isKnown ? costs.reduce((sum, yen) => sum + yen, 0) : turns.length * YEN_PER_MESSAGE;
}

const NOT_SET_UP: Record<string, string> = {
  MODEL_NOT_CONFIGURED: "the server has no model key",
  HOMES_DISABLED: "home search is off on the server",
};

// Why there is nothing to check on this server. Such a run is skipped, never failed.
export function notSetUp({ turns }: Transcript): string | null {
  const codes = turns.flatMap((turn) => eventsOfType(turn, "error").map(({ code }) => code ?? ""));
  return codes.map((code) => NOT_SET_UP[code]).find((why) => why !== undefined) ?? null;
}

// Asks for a home search in an empty conversation, which costs nothing.
export async function homesAreOff(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const created = await fetchImpl(`${baseUrl}/v1/agent/session`, { method: "POST" });
  if (!created.ok) throw new Error(`POST /v1/agent/session answered ${created.status}`);
  const { sessionId } = (await created.json()) as { sessionId: string };
  const asked = await fetchImpl(`${baseUrl}/v1/agent/session/${sessionId}/homes/doors`);
  const body = (await asked.json().catch(() => null)) as { error?: { code?: string } } | null;
  return NOT_SET_UP[body?.error?.code ?? ""] ?? null;
}
