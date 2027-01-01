export interface MeView {
  email: string;
  name: string;
  // Only those in force. Null until: it does not end.
  entitlements: { feature: string; source: "grant" | "subscription"; until: string | null }[];
  plan: PlanView;
  // Null for someone who never bought anything.
  subscription: SubscriptionView | null;
}

export interface PlanView {
  homeSearch: boolean;
  // Empty while no plan limits anything. "day" begins at midnight in Tokyo; "hour" is the last one.
  uses: { kind: "turn" | "taste" | "check"; most: number; per: "day" | "hour"; used: number }[];
}

export interface SubscriptionView {
  // "ending": cancelled, and paid until then. "payment_failed": home search goes on for a few days
  // while the card is tried again; its entitlement's until says how long.
  state: "active" | "ending" | "payment_failed" | "ended";
  paidUntil: string | null;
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
