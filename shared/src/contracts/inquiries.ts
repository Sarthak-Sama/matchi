import type { Fee, FeeKey } from "./fees.js";

// "sending" can last: when nobody knows whether a mail went out, it is never sent again.
export type InquiryState = "draft" | "approved" | "sending" | "sent" | "replied";

// Why an approved inquiry did not go out. All but mail_refused made it a draft again.
export type InquiryProblem =
  | "switched_off"
  | "approval_expired"
  | "changed"
  | "recipient_changed"
  | "daily_limit"
  | "mail_refused";

// What the operator's own mail states. The sentence is copied from it exactly: show it with the fact.
export type ReplyFact =
  | { kind: "fee"; fee: FeeKey; value: Exclude<Fee, { state: "unknown" }>; sentence: string }
  // Tokyo time, on a 24-hour clock. Null when only the day is stated.
  | { kind: "viewing"; month: number; day: number; time: string | null; sentence: string }
  | { kind: "taken"; sentence: string };

// Words from outside: plain text only, with no link made clickable.
export interface InquiryReply {
  id: string;
  from: string;
  // False when the mail is not provably the operator's. Then no facts are read from it.
  fromOperator: boolean;
  subject: string;
  text: string;
  receivedAt: string;
  facts: ReplyFact[];
}

export interface InquiryView {
  id: string;
  sessionId: string | null;
  houseId: string | null;
  homeName: string;
  state: InquiryState;
  problem: InquiryProblem | null;
  // Everything the operator will see. foundOn is their own page that states the address.
  to: { address: string; foundOn: string };
  // Null on a computer that sends no real mail.
  from: string | null;
  replyTo: string;
  subject: string;
  body: string;
  // Send it back to approve exactly these words to exactly this address.
  fingerprint: string;
  createdAt: string;
  approvedAt: string | null;
  sentAt: string | null;
  replies: InquiryReply[];
}

// GET /v1/me/inquiries, the newest first.
export interface InquiriesView {
  inquiries: InquiryView[];
  // Whether Matchi can write to this home's operator. Null when no houseId was asked about.
  isOffered: boolean | null;
}
