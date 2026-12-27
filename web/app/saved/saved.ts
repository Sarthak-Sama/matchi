import type { SavedHome, SavedHomesView } from "@tokyo/shared";

import { ApiClientError } from "../../lib/api";
import { agentApi, savedApi } from "../agent/lib/client";
import { yen } from "../agent/lib/format";
import { dayAgo } from "../agent/lib/homes";
import { sessionsHere } from "../agent/lib/storage";

// The API allows a hundred calls a minute, and nobody reads further back than this.
const CONVERSATIONS_ASKED = 12;

// One home, however many conversations it was saved in. The newest leads.
export interface Saved extends SavedHome {
  marks: SavedHome[];
}

function merge(views: readonly SavedHomesView[]): { homes: Saved[]; forgotten: number } {
  const homes = new Map<string, Saved>();
  for (const home of views.flatMap((view) => view.homes)) {
    const key = home.houseId ?? home.url ?? "";
    const known = homes.get(key);
    if (known) known.marks.push(home);
    else homes.set(key, { ...home, marks: [home] });
  }
  return {
    homes: [...homes.values()],
    forgotten: views.reduce((sum, view) => sum + view.forgotten, 0),
  };
}

const isGone = (err: unknown): boolean =>
  err instanceof ApiClientError && ["SESSION_NOT_FOUND", "SESSION_OUTDATED"].includes(err.code);

// A conversation that has expired, or belongs to an account now, is passed over.
async function ofConversation(id: string): Promise<SavedHomesView> {
  try {
    return await savedApi.ofConversation(id);
  } catch (err) {
    if (isGone(err)) return { homes: [], forgotten: 0 };
    throw err;
  }
}

export async function loadSaved(signedIn: boolean) {
  if (signedIn) return merge([await savedApi.ofAccount()]);
  return merge(await Promise.all(sessionsHere().slice(0, CONVERSATIONS_ASKED).map(ofConversation)));
}

export async function forget({ marks }: Saved): Promise<void> {
  for (const { sessionId, watchId, choiceIds } of marks) {
    if (watchId) await savedApi.stopWatch(sessionId, watchId);
    for (const id of choiceIds) await agentApi.removeEvidence(sessionId, id);
  }
}

export interface Change {
  text: string;
  tone: "good" | "bad" | "plain";
}

// What is different from the day it was saved, most important first.
export function changesOf({ card, was, now, since, watchId }: SavedHome, at: number): Change[] {
  if (!card || !now) return [];
  const isHouse = watchId !== null;
  const ago = since === null ? "" : dayAgo(since, at);
  if (card.confirmed.how === "reported_gone")
    return [{ text: "Someone reported it gone.", tone: "bad" }];
  if (now.open === 0) {
    if (was?.open === 0) return [{ text: "Still nothing free.", tone: "plain" }];
    const what = isHouse ? "Full now" : "No longer free";
    return [
      { text: was ? `${what}. It was free when you saved it ${ago}.` : `${what}.`, tone: "bad" },
    ];
  }
  if (!was) return [];
  if (was.open === 0) return [{ text: "A room has opened since you saved it.", tone: "good" }];
  const changes: Change[] = [];
  if (was.rentYen !== null && now.rentYen !== null && was.rentYen !== now.rentYen) {
    const isLess = now.rentYen < was.rentYen;
    const size = yen(Math.abs(now.rentYen - was.rentYen));
    changes.push({
      text: `${isHouse ? "The cheapest free room" : "The rent"} is ${size} ${isLess ? "less" : "more"} than when you saved it ${ago}.`,
      tone: isLess ? "good" : "bad",
    });
  }
  if (isHouse && was.open !== now.open) {
    changes.push({
      text: `${now.open} ${now.open === 1 ? "room is" : "rooms are"} free, from ${was.open} then.`,
      tone: "plain",
    });
  }
  if (changes.length > 0) return changes;
  return [{ text: `Nothing has changed since you saved it ${ago}.`, tone: "plain" }];
}
