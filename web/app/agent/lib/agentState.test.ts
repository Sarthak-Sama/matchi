import { describe, expect, it } from "vitest";

import { INITIAL_AGENT_STATE, agentReducer, type AgentAction, type AgentState } from "./agentState";
import { engineEntry } from "./trace";
import type { AgentStateView, LoggedEvidence, ProfileResult, WhyNot } from "./types";

// MOCK: test-only view and results; not real engine output.
const view = { evidence: [], recommendation: undefined } as unknown as AgentStateView;
const removedItem = { id: "e1", type: "direction" } as unknown as LoggedEvidence;

function run(actions: AgentAction[], from: AgentState = INITIAL_AGENT_STATE): AgentState {
  return actions.reduce(agentReducer, from);
}

const adopted = (sessionId: string): AgentAction => ({
  type: "adopted",
  sessionId,
  view,
  turns: [],
  trace: engineEntry("session created"),
});

describe("agent state reducer", () => {
  it("adopting a session resets everything the previous one left behind", () => {
    const busy = run([
      adopted("s1"),
      { type: "turnStarted", echo: "hello" },
      { type: "assistantDelta", delta: "Hi" },
      { type: "evidenceRemoved", item: removedItem },
      { type: "profileSaved", result: {} as ProfileResult },
      { type: "chatFailed", code: "DAILY_LIMIT" },
    ]);
    expect(busy.chatStatus).toBe("off");

    const fresh = agentReducer(busy, {
      type: "adopted",
      sessionId: "s2",
      view,
      turns: [{ role: "assistant", content: "Welcome back" }],
      trace: engineEntry("session resumed"),
    });

    expect(fresh).toMatchObject({
      sessionId: "s2",
      removed: [],
      profileResult: null,
      explanation: null,
      chatStatus: "unknown",
      chatError: null,
      streamingMessageId: null,
    });
    expect(fresh.trace).toHaveLength(1);
    expect(fresh.timeline.map((item) => item.kind === "message" && item.message.text)).toEqual([
      "Welcome back",
    ]);
  });

  it("creates the assistant message on the first delta and extends it afterwards", () => {
    const state = run([
      adopted("s1"),
      { type: "turnStarted", echo: "hello" },
      { type: "assistantDelta", delta: "Hel" },
      { type: "assistantDelta", delta: "lo" },
    ]);
    const texts = state.timeline.map(
      (item) => item.kind === "message" && [item.message.role, item.message.text],
    );
    expect(texts).toEqual([
      ["user", "hello"],
      ["assistant", "Hello"],
    ]);

    const next = run([{ type: "turnStarted" }, { type: "assistantDelta", delta: "Again" }], state);
    expect(next.timeline).toHaveLength(3);
  });

  it("gives receipts and explanations increasing positions on the timeline", () => {
    const state = run([
      adopted("s1"),
      { type: "receiptAdded", label: "You picked A" },
      { type: "explanationShown", explanation: { kind: "why_not", result: {} as WhyNot } },
      { type: "receiptAdded", label: "You picked B" },
    ]);
    const seqs = state.timeline.map((item) => item.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(3);
  });
});
