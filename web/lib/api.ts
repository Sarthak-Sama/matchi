const DEFAULT_API_BASE_URL = "http://localhost:4000";

const REQUEST_TIMEOUT_MS = 30_000;

export function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? DEFAULT_API_BASE_URL;
}

interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const err = (value as { error: unknown }).error;
  if (typeof err !== "object" || err === null) return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return typeof code === "string" && typeof message === "string";
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.details = details;
  }
}

interface ErrorMessages {
  timeout: string;
  network: string;
}

const DEFAULT_ERROR_MESSAGES: ErrorMessages = {
  timeout: "The API took too long to respond. Please try again.",
  network: "Could not reach the API. Check your connection and that the API server is running.",
};

export async function requestJson<T>(
  method: string,
  path: string,
  body?: unknown,
  messages: ErrorMessages = DEFAULT_ERROR_MESSAGES,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new ApiClientError("TIMEOUT", messages.timeout);
    }
    throw new ApiClientError("NETWORK_ERROR", messages.network);
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    parsed = undefined;
  }

  if (!response.ok) {
    if (isApiErrorBody(parsed)) {
      throw new ApiClientError(parsed.error.code, parsed.error.message, parsed.error.details);
    }
    throw new ApiClientError("UNKNOWN_ERROR", `Request failed with status ${response.status}`);
  }

  return parsed as T;
}

export function getJson<T>(path: string): Promise<T> {
  return requestJson<T>("GET", path);
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return requestJson<T>("POST", path, body);
}
