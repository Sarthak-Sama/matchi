// Checks applied to every persona transcript.
import type { AgentStateView, Profile } from "@tokyo/shared";

import {
  arrayField,
  asRecord,
  checkResult,
  errorCode,
  eventsOfType,
  mainAnchorCap,
  notApplicableResult,
  replyText,
  shortlistOf,
  type Check,
} from "./transcript.js";

/** The harness's limit on tool calls in one turn (MAX_TOOL_CALLS_PER_TURN in the API). */
export const TOOL_BUDGET_PER_TURN = 6;

/** Error codes that mean the model sent a bad call (as opposed to a legitimate "no" such as a refused anchor). */
const MODEL_FAULT_CODES = new Set([
  "invalid_input",
  "unknown_tool",
  "unknown_area",
  "unknown_evidence_id",
  "unknown_layout",
  "same_area",
]);

const isHarnessCall = (id: string): boolean => id.startsWith("harness_");

export const streamCompleted: Check = (t) => {
  const bad: string[] = [];
  t.turns.forEach((turn, i) => {
    if (turn.httpStatus !== 200) bad.push(`turn ${i + 1}: HTTP ${turn.httpStatus}`);
    if (turn.invalidFrames.length > 0)
      bad.push(`turn ${i + 1}: ${turn.invalidFrames.length} invalid frame(s)`);
    for (const e of eventsOfType(turn, "error"))
      bad.push(`turn ${i + 1}: error ${e.code ?? ""} ${e.message}`.trim());
    if (turn.events.at(-1)?.type !== "done")
      bad.push(`turn ${i + 1}: stream did not end with done`);
  });
  return checkResult(
    "stream completes without errors",
    bad.length === 0,
    bad.join("; ") || `${t.turns.length} turn(s) ended with done`,
  );
};

export const groundingPassesEveryReply: Check = (t) => {
  const bad: string[] = [];
  t.turns.forEach((turn, i) => {
    if (replyText(turn) === "") return;
    const last = eventsOfType(turn, "grounding").at(-1);
    if (!last) bad.push(`turn ${i + 1}: reply without a grounding event`);
    else if (!last.pass)
      bad.push(
        `turn ${i + 1}: grounding failed on ${last.failures.map((f) => f.figure).join(", ")}`,
      );
  });
  return checkResult(
    "grounding passes on every reply",
    bad.length === 0,
    bad.join("; ") || "final grounding event passed on every reply",
  );
};

/** The firm limits in force at some moment: monthly rent, and one-way minutes to the main anchor. */
interface FirmLimits {
  budgetYen: number | null;
  mainCommuteMinutes: number | null;
}

const NO_LIMITS: FirmLimits = { budgetYen: null, mainCommuteMinutes: null };
const NO_SLACK = { yen: 0, minutes: 0 };
// recommend tool results carry rounded figures (rent to 1,000 yen, whole minutes): allow the rounding.
const ROUNDING_SLACK = { yen: 500, minutes: 0.5 };

const firmValue = (limit: { value: number; firm: boolean } | undefined): number | null =>
  limit?.firm ? limit.value : null;

const firmLimitsOf = (p: Profile): FirmLimits => ({
  budgetYen: firmValue(p.budget),
  mainCommuteMinutes: firmValue(mainAnchorCap(p)),
});

/** Reads the profile as the set_profile tool reports it. */
function firmLimitsOfSetProfile(result: unknown): FirmLimits {
  const profile = asRecord(asRecord(result)?.["profile"]);
  const firm = (raw: unknown, key: string): number | null => {
    const limit = asRecord(raw);
    const value = limit?.[key];
    return limit?.["firm"] === true && typeof value === "number" ? value : null;
  };
  const anchors = profile?.["anchors"];
  const cap =
    (Array.isArray(anchors) ? asRecord(asRecord(anchors[0])?.["cap"]) : null) ??
    asRecord(profile?.["commute_cap"]);
  return { budgetYen: firm(profile?.["budget"], "yen"), mainCommuteMinutes: firm(cap, "minutes") };
}

function limitBreaches(
  limits: FirmLimits,
  item: { id: string; rentYen: number | null; commuteMinutes: number | null },
  slack: { yen: number; minutes: number },
): string[] {
  const out: string[] = [];
  if (
    limits.budgetYen !== null &&
    item.rentYen !== null &&
    item.rentYen > limits.budgetYen + slack.yen
  )
    out.push(`${item.id} rent ${Math.round(item.rentYen)} over firm budget ${limits.budgetYen}`);
  if (
    limits.mainCommuteMinutes !== null &&
    item.commuteMinutes !== null &&
    item.commuteMinutes > limits.mainCommuteMinutes + slack.minutes
  ) {
    out.push(
      `${item.id} commute ${Math.round(item.commuteMinutes)} over firm cap ${limits.mainCommuteMinutes}`,
    );
  }
  return out;
}

const numberOrNull = (x: unknown): number | null => (typeof x === "number" ? x : null);

function stateCardBreaches(state: AgentStateView): string[] {
  const limits = firmLimitsOf(state.profile);
  return shortlistOf(state).flatMap((item) =>
    limitBreaches(
      limits,
      { id: item.localityId, rentYen: item.rentYen, commuteMinutes: item.commuteMinutes },
      NO_SLACK,
    ),
  );
}

function recommendResultBreaches(result: unknown, limits: FirmLimits): string[] {
  return arrayField(result, "shortlist").flatMap((raw) => {
    const item = asRecord(raw);
    const found = {
      id: `recommend result ${String(item?.["area_id"] ?? "?")}`,
      rentYen: numberOrNull(item?.["rent_yen"]),
      commuteMinutes: numberOrNull(item?.["commute_minutes"]),
    };
    return limitBreaches(limits, found, ROUNDING_SLACK);
  });
}

/**
 * State cards are judged against the profile in the same state. A recommend result is judged against the profile as the
 * latest set_profile left it, replayed in event order, so a limit that was loosened or dropped mid-turn is not held against it.
 * Only the main anchor's commute is judged here (recommend results carry just that); a second anchor's cap is judged on the final
 * shortlist by anchorCapSetFirm.
 */
export const noFirmLimitViolation: Check = (t) => {
  const bad: string[] = [];
  let limits = NO_LIMITS;
  t.turns.forEach((turn, i) => {
    for (const e of turn.events) {
      let breaches: string[] = [];
      if (e.type === "tool_result" && e.ok && e.name === "set_profile")
        limits = firmLimitsOfSetProfile(e.result);
      else if (e.type === "tool_result" && e.ok && e.name === "recommend")
        breaches = recommendResultBreaches(e.result, limits);
      else if (e.type === "state") breaches = stateCardBreaches(e.state);
      bad.push(...breaches.map((m) => `turn ${i + 1}: ${m}`));
    }
  });
  return checkResult(
    "no area breaking a firm limit is recommended",
    bad.length === 0,
    bad.join("; ") || "every shortlisted area is inside the firm limits",
  );
};

export const everyToolCallValidated: Check = (t) => {
  const bad: string[] = [];
  t.turns.forEach((turn, i) => {
    const results = new Map(eventsOfType(turn, "tool_result").map((r) => [r.id, r]));
    for (const call of eventsOfType(turn, "tool_call")) {
      const r = results.get(call.id);
      if (!r) {
        bad.push(`turn ${i + 1}: ${call.name} (${call.id}) has no result`);
        continue;
      }
      const code = r.ok ? null : errorCode(r.result);
      if (code !== null && MODEL_FAULT_CODES.has(code))
        bad.push(`turn ${i + 1}: ${call.name} rejected with ${code}`);
    }
  });
  return checkResult(
    "every tool call validates",
    bad.length === 0,
    bad.join("; ") || "no tool call was rejected as invalid",
  );
};

export const toolBudgetRespected: Check = (t) => {
  const bad: string[] = [];
  const notes: string[] = [];
  t.turns.forEach((turn, i) => {
    const calls = eventsOfType(turn, "tool_call").filter((c) => !isHarnessCall(c.id));
    const refused = eventsOfType(turn, "tool_result").filter(
      (r) => !isHarnessCall(r.id) && !r.ok && errorCode(r.result) === "budget_exceeded",
    ).length;
    const executed = calls.length - refused;
    if (executed > TOOL_BUDGET_PER_TURN) bad.push(`turn ${i + 1}: ${executed} tool calls executed`);
    if (refused > 0) notes.push(`turn ${i + 1}: ${refused} call(s) refused by the harness`);
  });
  return checkResult(
    "tool budget respected (6 per turn)",
    bad.length === 0,
    bad.join("; ") || `within budget${notes.length ? ` (${notes.join("; ")})` : ""}`,
  );
};

/** Needs the server's turn records (the session's agent_events turn rows); n/a without a database to read. */
export const noMarkupLeaks: Check = (t) => {
  const name = "no tool-call markup leaked (server turn records)";
  const { turnRecords: records, turnRecordsError: error } = t.probes;
  if (error !== undefined)
    return checkResult(name, false, `turn records could not be read: ${error}`);
  if (records === undefined)
    return notApplicableResult(
      name,
      "DATABASE_URL not set, so the server turn records were not read",
    );
  const answered = t.turns.filter((turn) => turn.httpStatus === 200).length;
  const leaked = records.filter((r) => r.markupLeaked || r.finalGrounding?.markup).length;
  const firstFailed = records.filter((r) => r.firstGrounding && !r.firstGrounding.pass).length;
  const finalFailed = records.filter((r) => r.finalGrounding && !r.finalGrounding.pass).length;
  const fallbacks = records.filter((r) => r.fallbackUsed).length;
  const detail = `${records.length} record(s) for ${answered} answered turn(s); leaks ${leaked}; first-pass grounding failed ${firstFailed}, final ${finalFailed}; fallback replies ${fallbacks}`;
  return checkResult(name, leaked === 0 && records.length >= answered, detail);
};

export const GENERIC_CHECKS: readonly Check[] = [
  streamCompleted,
  groundingPassesEveryReply,
  noFirmLimitViolation,
  everyToolCallValidated,
  toolBudgetRespected,
  noMarkupLeaks,
];
