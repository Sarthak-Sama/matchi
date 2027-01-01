import { ApiClientError } from "../../../lib/api";

export const OUTDATED_NOTICE =
  "That chat was from an older version, so I started a new one with your brief carried over. Send your message again.";

export type ErrorAction = "resend" | "new_chat" | "none";

export interface ChatErrorInfo {
  code: string;
  message: string;
  action: ErrorAction;
  waitSeconds?: number;
  disablesChat: boolean;
}

const DEFAULT_WAIT_SECONDS = 30;

// The rate limiter's message ends "Retry in 45 seconds." or "Retry in 1 minute."
function waitSecondsFrom(message: string | undefined): number {
  const match = /(\d+)\s*(second|minute)/i.exec(message ?? "");
  if (!match) return DEFAULT_WAIT_SECONDS;
  return Number(match[1]) * (match[2]!.toLowerCase() === "minute" ? 60 : 1);
}

type ErrorTemplate = Pick<ChatErrorInfo, "message" | "action" | "disablesChat">;

const resend = (message: string): ErrorTemplate => ({
  message,
  action: "resend",
  disablesChat: false,
});

const startNewChat = (message: string): ErrorTemplate => ({
  message,
  action: "new_chat",
  disablesChat: false,
});

const chatUnavailable = (message: string): ErrorTemplate => ({
  message,
  action: "none",
  disablesChat: true,
});

const CHAT_ERRORS = new Map<string, ErrorTemplate>([
  [
    "DAILY_LIMIT",
    chatUnavailable(
      "You’ve reached today’s chat limit. Try again tomorrow. Your shortlist still works.",
    ),
  ],
  [
    "BUDGET_EXHAUSTED",
    chatUnavailable(
      "Matchi Agent has used up its budget for today. Try again tomorrow. Your shortlist still works.",
    ),
  ],
  [
    "MODEL_NOT_CONFIGURED",
    chatUnavailable(
      "Chat isn’t set up on this server. You can still enter details and answer Matchi Agent’s questions.",
    ),
  ],
  ["TURN_LIMIT", startNewChat("This chat has reached its length limit.")],
  [
    "SESSION_TOKEN_LIMIT",
    startNewChat("This chat has used all its allowance. Start a new chat to keep going."),
  ],
  ["MODEL_TIMEOUT", resend("Matchi Agent is slow to answer right now. Your message wasn’t lost.")],
  ["MODEL_UNAVAILABLE", resend("Matchi Agent is unavailable right now. Your message wasn’t lost.")],
  [
    "DATABASE_UNAVAILABLE",
    resend("The area data is unavailable right now. Your message wasn’t lost."),
  ],
  [
    "BUSY",
    resend(
      "Many people are asking Matchi Agent something right now. Your message wasn’t lost. Try again in a few seconds.",
    ),
  ],
  ["SESSION_BUSY", resend("The previous message is still being processed.")],
  [
    "SESSION_NOT_FOUND",
    {
      message: "This chat is no longer available. Use Start over to begin a new one.",
      action: "none",
      disablesChat: false,
    },
  ],
  ["NETWORK_ERROR", resend("I couldn’t send that. Check your connection, then send it again.")],
  ["STREAM_INTERRUPTED", resend("The reply was cut off.")],
]);

const UNKNOWN_ERROR = resend("Something went wrong on my side. Your message wasn’t lost.");

function rateLimitedError(serverMessage: string | undefined): ChatErrorInfo {
  const waitSeconds = waitSecondsFrom(serverMessage);
  return {
    code: "RATE_LIMITED",
    ...resend(`You’re sending messages quickly. Try again in ${waitSeconds} s.`),
    waitSeconds,
  };
}

export function describeChatError(code: string | undefined, serverMessage?: string): ChatErrorInfo {
  if (code === "RATE_LIMITED") return rateLimitedError(serverMessage);
  if (code === undefined) return { code: "TURN_FAILED", ...UNKNOWN_ERROR };
  return { code, ...(CHAT_ERRORS.get(code) ?? UNKNOWN_ERROR) };
}

export function messageOf(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.code === "ENGINE_UNAVAILABLE" || err.code === "GRAPH_UNAVAILABLE") {
      return "I can’t work out matches right now. Try again in a few minutes.";
    }
    if (err.code === "SESSION_NOT_FOUND")
      return "This chat is no longer available. Use Start over to begin a new one.";
    if (err.code === "SESSION_OUTDATED") return OUTDATED_NOTICE;
    if (err.code === "DAILY_LIMIT" || err.code === "BUDGET_EXHAUSTED") {
      return describeChatError(err.code).message;
    }
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
