import { entryFromEvent, type TraceEntry } from "./trace";
import type { AgentStateView, AgentStreamEvent, GroundingFailure } from "./types";

export interface Grounding {
  pass: boolean;
  failures: GroundingFailure[];
}

export type TurnOutcome = "done" | "busy" | "outdated";

export interface TurnHandlers {
  onText(delta: string): void;
  onToolCall(name: string, input: unknown): void;
  onState(state: AgentStateView): void;
  onGrounding(grounding: Grounding): void;
  onSaveFailed(): void;
  onError(code: string | undefined, message?: string): void;
  onTrace(entry: TraceEntry): void;
  onDone(replyChars: number, failed: boolean): void;
}

interface TurnOptions {
  /** Report SESSION_BUSY as an outcome instead of an error, so the caller can retry once. */
  quietBusy: boolean;
  aborted(): boolean;
}

export async function consumeTurn(
  events: AsyncIterable<AgentStreamEvent>,
  handlers: TurnHandlers,
  { quietBusy, aborted }: TurnOptions,
): Promise<TurnOutcome> {
  let sawEvent = false;
  let failed = false;
  let replyChars = 0;

  for await (const event of events) {
    sawEvent = true;
    if (event.type === "error" && event.code === "SESSION_BUSY" && quietBusy) return "busy";
    if (event.type === "error" && event.code === "SESSION_OUTDATED") return "outdated";

    switch (event.type) {
      case "text":
        replyChars += event.delta.length;
        handlers.onText(event.delta);
        break;
      case "tool_call":
        handlers.onToolCall(event.name, event.input);
        break;
      case "state":
        handlers.onState(event.state);
        break;
      case "grounding":
        handlers.onGrounding({ pass: event.pass, failures: event.failures });
        break;
      case "error":
        if (event.code === "SESSION_SAVE_FAILED") {
          handlers.onSaveFailed();
        } else {
          failed = true;
          handlers.onError(event.code, event.message);
        }
        break;
    }

    const entry = entryFromEvent(event);
    if (entry) handlers.onTrace(entry);
    if (event.type === "done") handlers.onDone(replyChars, failed);
  }

  if (!sawEvent && !aborted()) handlers.onError("STREAM_INTERRUPTED", undefined);
  return "done";
}
