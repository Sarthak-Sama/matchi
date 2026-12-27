import type { LoggedEvidence, Profile } from "@tokyo/shared";

import type { AgentSession } from "./session.js";

export type MemoryItem =
  { kind: "evidence"; evidence: LoggedEvidence } | { kind: "profile"; profile: Partial<Profile> };

export interface Memory {
  id: string;
  item: MemoryItem;
  sourceSession: string | null;
  createdAt: string;
}

// What an account taught Matchi, kept across conversations in public.memories. Both calls that
// take a conversation expect one this account owns.
export interface Memories {
  // Puts memories into a conversation that has just begun, with ids m_<memory id>. Changes only
  // the object it is given: the caller saves it.
  recall(accountId: string, session: AgentSession): Promise<void>;
  // Keeps what a conversation holds now. For after it is claimed and after each saved change;
  // calling it again adds nothing, and recalled items are not kept twice.
  keep(accountId: string, session: AgentSession): Promise<void>;
  // Newest first, for the page and for the export.
  list(accountId: string): Promise<Memory[]>;
  // Also takes it out of the account's open conversations. False when it is not this account's.
  forget(accountId: string, memoryId: string): Promise<boolean>;
}
