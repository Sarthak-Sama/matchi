export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ModelToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ModelRequest {
  messages: readonly ChatMessage[];
  tools?: readonly ToolSpec[];
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface StreamResult {
  text: string;
  toolCalls: ModelToolCall[];
  usage: TokenUsage | null;
  finishReason: string | null;
}

export interface ModelResponse extends StreamResult {
  ms: number;
}

export interface ModelClient {
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** Not `typeof fetch`: Vercel's build resolves the global Response to an empty interface (no ok/status/body). */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  body: ReadableStream<Uint8Array> | null;
  headers: { get(name: string): string | null };
}>;

export class ModelTruncatedError extends Error {
  constructor() {
    super("model reply was cut off at the token limit");
    this.name = "ModelTruncatedError";
  }
}

/** The provider answered with an error status (or no body). The status only: error bodies can echo request content. */
export class ModelHttpError extends Error {
  constructor(readonly status: number) {
    super(`model request failed with HTTP ${String(status)}`);
    this.name = "ModelHttpError";
  }
}

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
}

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_COMPLETION_TOKENS = 1_500;
const DEFAULT_RETRY_DELAY_MS = 1_000;

const isRetryableStatus = (status: number): boolean => status === 429 || status >= 500;

/** Retry-After in seconds; the HTTP-date form is ignored. */
function retryDelayMs(headers: { get(name: string): string | null }): number {
  const seconds = Number(headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : DEFAULT_RETRY_DELAY_MS;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function toWireMessage(message: ChatMessage): ChatMessage | Record<string, unknown> {
  if (message.role !== "assistant") return message;
  const wire: Record<string, unknown> = { role: "assistant", content: message.content };
  if (message.tool_calls && message.tool_calls.length > 0) {
    wire["tool_calls"] = message.tool_calls.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: call.arguments },
    }));
  }
  return wire;
}

type ModelHttpResponse = Awaited<ReturnType<FetchLike>>;

async function sendWithOneRetry(
  send: () => ReturnType<FetchLike>,
  signal: AbortSignal,
  remainingMs: () => number,
): Promise<ModelHttpResponse> {
  let first: ModelHttpResponse | undefined;
  let delayMs = DEFAULT_RETRY_DELAY_MS;
  try {
    first = await send();
    if (!isRetryableStatus(first.status)) return first;
    delayMs = retryDelayMs(first.headers);
  } catch (error) {
    if (signal.aborted) throw error;
  }
  const wait = Math.min(delayMs, remainingMs());
  if (wait <= 0) {
    if (first === undefined) throw new ModelHttpError(0);
    return first;
  }
  await sleep(wait, signal);
  return send();
}

function dropTruncatedCalls(result: StreamResult): StreamResult {
  const parses = (call: ModelToolCall): boolean => {
    try {
      JSON.parse(call.arguments);
      return true;
    } catch {
      return false;
    }
  };
  const toolCalls = result.toolCalls.filter(parses);
  if (toolCalls.length === 0) throw new ModelTruncatedError();
  return { ...result, toolCalls };
}

interface StreamDelta {
  content?: string | null;
  tool_calls?: {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }[];
}

interface StreamChunk {
  choices?: { delta?: StreamDelta; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onText?: (delta: string) => void,
): Promise<StreamResult> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = "";
  let text = "";
  let usage: TokenUsage | null = null;
  let finishReason: string | null = null;
  const calls = new Map<number, { id: string; name: string; arguments: string }>();

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data === "" || data === "[DONE]") return;
    let chunk: StreamChunk;
    try {
      chunk = JSON.parse(data) as typeof chunk;
    } catch {
      return;
    }
    if (chunk.usage) {
      usage = {
        promptTokens: chunk.usage.prompt_tokens ?? 0,
        completionTokens: chunk.usage.completion_tokens ?? 0,
      };
    }
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = choice?.delta;
    if (delta === undefined) return;
    if (typeof delta.content === "string" && delta.content !== "") {
      text += delta.content;
      onText?.(delta.content);
    }
    for (const call of delta.tool_calls ?? []) {
      const index = call.index ?? 0;
      const entry = calls.get(index) ?? { id: "", name: "", arguments: "" };
      if (call.id) entry.id = call.id;
      if (call.function?.name) entry.name += call.function.name;
      if (call.function?.arguments) entry.arguments += call.function.arguments;
      calls.set(index, entry);
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer !== "") handleLine(buffer);

  const toolCalls = [...calls.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, call]) => ({ ...call, id: call.id || `call_${String(index)}` }));
  return { text, toolCalls, usage, finishReason };
}

export function createOpenAiCompatibleModel(options: OpenAiCompatibleOptions): ModelClient {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async complete(request) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      const body: Record<string, unknown> = {
        model: options.model,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: options.maxTokens ?? MAX_COMPLETION_TOKENS,
        messages: request.messages.map(toWireMessage),
      };
      if (options.temperature !== undefined) body["temperature"] = options.temperature;
      if (request.tools && request.tools.length > 0) {
        body["tools"] = request.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        }));
      }
      const startedAt = Date.now();
      const send = () =>
        fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "text/event-stream",
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify(body),
          signal,
        });
      const response = await sendWithOneRetry(
        send,
        signal,
        () => timeoutMs - (Date.now() - startedAt),
      );
      if (!response.ok || response.body === null) throw new ModelHttpError(response.status);
      const streamed = await readChatStream(response.body, request.onText);
      const result = streamed.finishReason === "length" ? dropTruncatedCalls(streamed) : streamed;
      return { ...result, ms: Date.now() - startedAt };
    },
  };
}

export function createModelClientFromEnv(env: NodeJS.ProcessEnv = process.env): ModelClient | null {
  const apiKey = env["AGENT_MODEL_API_KEY"];
  if (apiKey === undefined || apiKey === "") return null;
  const model = env["AGENT_MODEL"];
  if (model === undefined || model === "") return null;
  const timeoutMs = Number(env["AGENT_MODEL_TIMEOUT_MS"]);
  return createOpenAiCompatibleModel({
    baseUrl: env["AGENT_MODEL_BASE_URL"] || DEFAULT_BASE_URL,
    apiKey,
    model,
    ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
  });
}

export type ScriptedStep =
  | { text: string; toolCalls?: undefined }
  | { text?: string; toolCalls: { id?: string; name: string; input: unknown }[] }
  | ((request: ModelRequest) => Pick<ModelResponse, "text" | "toolCalls">);

export interface ScriptedModel extends ModelClient {
  requests: ModelRequest[];
}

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
