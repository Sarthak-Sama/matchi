const DEFAULT_API_BASE_URL = "http://localhost:4000";

const REQUEST_TIMEOUT_MS = 30_000;

export function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? DEFAULT_API_BASE_URL;
}

// The server writes this on the page, so it is known before the first request.
export const accountsOn = (): boolean =>
  typeof document !== "undefined" && document.documentElement.dataset.accounts === "on";

// Only what can belong to somebody. With accounts off the API refuses requests with cookies.
const PRIVATE_PATHS = /^\/v1\/(auth|me|billing|taste|agent(?!\/areas\/))(\/|\?|$)/;

export const credentialsFor = (path: string): RequestCredentials | undefined =>
  accountsOn() && PRIVATE_PATHS.test(path) ? "include" : undefined;

interface ErrorDetails {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

// The sign-in library puts code and message at the top, and leaves out the code for its rate limit.
function errorIn(value: unknown, status: number): ErrorDetails | null {
  if (!isObject(value)) return null;
  const { code, message, details } = isObject(value.error) ? value.error : value;
  if (typeof message !== "string") return null;
  if (typeof code === "string") return { code, message, details };
  return status === 429 ? { code: "RATE_LIMITED", message } : null;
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
      credentials: credentialsFor(path),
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
    const error = errorIn(parsed, response.status);
    if (error) throw new ApiClientError(error.code, error.message, error.details);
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
