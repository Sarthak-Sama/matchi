import type { ModelClient, ModelRequest, ModelResponse } from "../agent/model-client.js";

/** One scripted reply: text, tool calls, or a function of the request. */
export type ScriptedStep =
  | { text: string; toolCalls?: undefined }
  | { text?: string; toolCalls: { id?: string; name: string; input: unknown }[] }
  | ((request: ModelRequest) => Pick<ModelResponse, "text" | "toolCalls">);

export interface ScriptedModel extends ModelClient {
  /** Every request received, in order (messages copied). */
  requests: ModelRequest[];
}

/** Plays `steps` in order; past the end it answers with empty text. */
export function createScriptedModel(steps: readonly ScriptedStep[]): ScriptedModel {
  let next = 0;
  let callCounter = 0;
  const requests: ModelRequest[] = [];
  return {
    requests,
    async complete(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const step = steps[next++];
      let response: Pick<ModelResponse, "text" | "toolCalls">;
      if (step === undefined) response = { text: "", toolCalls: [] };
      else if (typeof step === "function") response = step(request);
      else {
        response = {
          text: step.text ?? "",
          toolCalls: (step.toolCalls ?? []).map((c) => ({
            id: c.id ?? `scripted_${String(++callCounter)}`,
            name: c.name,
            arguments: JSON.stringify(c.input),
          })),
        };
      }
      if (response.text !== "") request.onText?.(response.text);
      return {
        ...response,
        usage: null,
        finishReason: response.toolCalls.length > 0 ? "tool_calls" : "stop",
        ms: 0,
      };
    },
  };
}
