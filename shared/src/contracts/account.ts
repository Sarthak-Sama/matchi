export interface MeView {
  email: string;
  name: string;
  // Only those in force. Null until: it does not end.
  entitlements: { feature: string; source: "grant" | "subscription"; until: string | null }[];
}

export interface Conversation {
  id: string;
  // Null while there is nothing to name it by.
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

// GET /v1/me/sessions, the last used first.
export interface ConversationsView {
  sessions: Conversation[];
}
