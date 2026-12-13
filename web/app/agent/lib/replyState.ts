import type { ChatMessage } from "./agentState";
import { showsInlineQuestion } from "./reply";
import type { AgentStateView } from "./types";

export interface ReplyState {
  selected: string | undefined;
  inactive: boolean;
  hasInlineQuestion: boolean;
}

export function replyStatesFor(
  messages: readonly ChatMessage[],
  view: AgentStateView | null,
): Map<number, ReplyState> {
  const last = messages.at(-1);
  let lastGuideId: number | null = null;
  for (const message of messages) if (message.role === "assistant") lastGuideId = message.id;

  const states = new Map<number, ReplyState>();
  let nextUserText: string | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === "user") {
      nextUserText = message.text;
      continue;
    }
    const isLatest = message.id === lastGuideId;
    states.set(message.id, {
      selected: nextUserText,
      inactive: !isLatest || last?.role === "user",
      hasInlineQuestion: isLatest && last?.role === "assistant" && showsInlineQuestion(view),
    });
  }
  return states;
}
