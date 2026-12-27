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

// Not `typeof fetch`: Vercel's build type-checks with a global Response that has no ok/status/body.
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
// A long first message can hold twenty wishes, each quoted back in the profile call.
const MAX_COMPLETION_TOKENS = 4_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;

const isRetryableStatus = (status: number): boolean => status === 429 || status >= 500;

function retryDelayMs(headers: { get(name: string): string | null }): number {
  const retryAfterSeconds = Number(headers.get("retry-after"));
  return Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
    ? retryAfterSeconds * 1_000
    : DEFAULT_RETRY_DELAY_MS;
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

function hasCompleteArguments(call: ModelToolCall): boolean {
  try {
    JSON.parse(call.arguments);
    return true;
  } catch {
    return false;
  }
}

function dropTruncatedCalls(result: StreamResult): StreamResult {
  const toolCalls = result.toolCalls.filter(hasCompleteArguments);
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

interface PartialToolCall {
  id: string;
  name: string;
  arguments: string;
}

function parseStreamLine(line: string): StreamChunk | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return undefined;
  const data = trimmed.slice(5).trim();
  if (data === "" || data === "[DONE]") return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function appendToolCallDeltas(
  calls: Map<number, PartialToolCall>,
  deltas: NonNullable<StreamDelta["tool_calls"]>,
): void {
  for (const delta of deltas) {
    const index = delta.index ?? 0;
    const entry = calls.get(index) ?? { id: "", name: "", arguments: "" };
    if (delta.id) entry.id = delta.id;
    if (delta.function?.name) entry.name += delta.function.name;
    if (delta.function?.arguments) entry.arguments += delta.function.arguments;
    calls.set(index, entry);
  }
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
  const calls = new Map<number, PartialToolCall>();

  const handleLine = (line: string): void => {
    const chunk = parseStreamLine(line);
    if (chunk === undefined) return;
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
    appendToolCallDeltas(calls, delta.tool_calls ?? []);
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

function toWireMessage(message: ChatMessage) {
  if (message.role !== "assistant") return message;
  const toolCalls = message.tool_calls?.map((c) => ({
    id: c.id,
    type: "function",
    function: { name: c.name, arguments: c.arguments },
  }));
  return {
    role: "assistant",
    content: message.content,
    tool_calls: toolCalls !== undefined && toolCalls.length > 0 ? toolCalls : undefined,
  };
}

function toWireTools(tools: readonly ToolSpec[]) {
  return tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

type FetchResponse = Awaited<ReturnType<FetchLike>>;

async function sendWithOneRetry(
  send: () => ReturnType<FetchLike>,
  signal: AbortSignal,
  remainingMs: () => number,
): Promise<FetchResponse | undefined> {
  let first: FetchResponse | undefined;
  try {
    first = await send();
  } catch (error) {
    if (signal.aborted) throw error;
  }
  if (first !== undefined && !isRetryableStatus(first.status)) return first;
  const delayMs = first === undefined ? DEFAULT_RETRY_DELAY_MS : retryDelayMs(first.headers);
  const wait = Math.min(delayMs, remainingMs());
  if (wait <= 0) return first;
  await sleep(wait, signal);
  return send();
}

function requestBody(options: OpenAiCompatibleOptions, request: ModelRequest): string {
  const tools = request.tools ?? [];
  return JSON.stringify({
    model: options.model,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: options.maxTokens ?? MAX_COMPLETION_TOKENS,
    temperature: options.temperature,
    messages: request.messages.map(toWireMessage),
    tools: tools.length > 0 ? toWireTools(tools) : undefined,
  });
}

export function createOpenAiCompatibleModel(options: OpenAiCompatibleOptions): ModelClient {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers = {
    "content-type": "application/json",
    accept: "text/event-stream",
    authorization: `Bearer ${options.apiKey}`,
  };
  return {
    async complete(request) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      const body = requestBody(options, request);
      const startedAt = Date.now();
      const response = await sendWithOneRetry(
        () => fetchImpl(url, { method: "POST", headers, body, signal }),
        signal,
        () => timeoutMs - (Date.now() - startedAt),
      );
      if (response === undefined || !response.ok || response.body === null) {
        throw new ModelHttpError(response?.status ?? 0);
      }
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
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : undefined,
  });
}
