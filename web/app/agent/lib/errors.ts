import { ApiClientError } from "../../../lib/api";

export type ErrorAction = "resend" | "new_chat" | "none";

export interface ChatErrorInfo {
  code: string;
  message: string;
  action: ErrorAction;
  waitSeconds?: number;
  disablesChat: boolean;
}

const DEFAULT_WAIT_SECONDS = 30;

/** The rate limiter's message ends "Retry in 45 seconds." or "Retry in 1 minute." */
function waitSecondsFrom(message: string | undefined): number {
  const match = /(\d+)\s*(second|minute)/i.exec(message ?? "");
  if (!match) return DEFAULT_WAIT_SECONDS;
  return Number(match[1]) * (match[2]!.toLowerCase() === "minute" ? 60 : 1);
}

const RESEND = "Something went wrong on my side. Your message wasn’t lost.";

const RESEND_MESSAGES = {
  MODEL_TIMEOUT: "The guide is slow to answer right now. Your message wasn’t lost.",
  MODEL_UNAVAILABLE: "The guide is unavailable right now. Your message wasn’t lost.",
  DATABASE_UNAVAILABLE: "The area data is unavailable right now. Your message wasn’t lost.",
};

export function describeChatError(code: string | undefined, serverMessage?: string): ChatErrorInfo {
  switch (code) {
    case "RATE_LIMITED": {
      const waitSeconds = waitSecondsFrom(serverMessage);
      return {
        code,
        message: `You’re sending messages quickly. Try again in ${waitSeconds} s.`,
        action: "resend",
        waitSeconds,
        disablesChat: false,
      };
    }
    case "DAILY_LIMIT":
      return {
        code,
        message:
          "You’ve reached today’s chat limit. Try again tomorrow. Your shortlist still works.",
        action: "none",
        disablesChat: true,
      };
    case "BUDGET_EXHAUSTED":
      return {
        code,
        message:
          "The guide has used up its budget for today. Try again tomorrow. Your shortlist still works.",
        action: "none",
        disablesChat: true,
      };
    case "MODEL_NOT_CONFIGURED":
      return {
        code,
        message:
          "Chat isn’t set up on this server. You can still enter details and answer the guide’s questions.",
        action: "none",
        disablesChat: true,
      };
    case "TURN_LIMIT":
      return {
        code,
        message: "This chat has reached its length limit.",
        action: "new_chat",
        disablesChat: false,
      };
    case "SESSION_TOKEN_LIMIT":
      return {
        code,
        message: "This chat has used all its allowance. Start a new chat to keep going.",
        action: "new_chat",
        disablesChat: false,
      };
    case "MODEL_TIMEOUT":
    case "MODEL_UNAVAILABLE":
    case "DATABASE_UNAVAILABLE":
      return {
        code,
        message: RESEND_MESSAGES[code],
        action: "resend",
        disablesChat: false,
      };
    case "SESSION_BUSY":
      return {
        code,
        message: "The previous message is still being processed.",
        action: "resend",
        disablesChat: false,
      };
    case "SESSION_NOT_FOUND":
      return {
        code,
        message: "This chat expired on the server. Use Start over to begin a new one.",
        action: "none",
        disablesChat: false,
      };
    case "NETWORK_ERROR":
      return {
        code,
        message: "Could not reach the server.",
        action: "resend",
        disablesChat: false,
      };
    case "STREAM_INTERRUPTED":
      return { code, message: "The reply was cut off.", action: "resend", disablesChat: false };
    default:
      return {
        code: code ?? "TURN_FAILED",
        message: RESEND,
        action: "resend",
        disablesChat: false,
      };
  }
}

const OUTDATED_NOTICE =
  "That chat was from an older version, so I started a new one with your brief carried over. Send your message again.";
const LOST_NOTICE =
  "That chat was from an older version and could not be restored, so I started a new one. Send your message again.";

export function forkNotice(hadBrief: boolean, rejectedCount: number): string {
  if (!hadBrief) return LOST_NOTICE;
  if (rejectedCount === 0) return OUTDATED_NOTICE;
  const noun = rejectedCount === 1 ? "item" : "items";
  return `${OUTDATED_NOTICE} ${rejectedCount} ${noun} could not be carried over.`;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiClientError) return apiErrorMessage(err);
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

function apiErrorMessage(err: ApiClientError): string {
  switch (err.code) {
    case "ENGINE_UNAVAILABLE":
    case "GRAPH_UNAVAILABLE":
      return `The recommendation engine is not available on the server yet (${err.code}). ${err.message}`;
    case "SESSION_NOT_FOUND":
      return "The session expired on the server. Use Start over.";
    case "SESSION_OUTDATED":
      return OUTDATED_NOTICE;
    case "DAILY_LIMIT":
    case "BUDGET_EXHAUSTED":
      return describeChatError(err.code).message;
    default:
      return err.message;
  }
}

export function hasErrorCode(err: unknown, code: string): boolean {
  return err instanceof ApiClientError && err.code === code;
}
