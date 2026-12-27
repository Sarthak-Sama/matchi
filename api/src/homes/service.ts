import type {
  HomeCard,
  HomeDetail,
  HomeFilter,
  HomeRanked,
  HomeSession,
  HomeSort,
  HomesView,
  StylePicture,
  StyleRef,
  TasteSpace,
} from "@tokyo/shared";

import type { AgentSession } from "../agent/session.js";
import type { CardRef } from "./cards.js";
import type { MemberHome } from "./member-homes.js";

export interface HomesPage {
  rows: HomeRanked[];
  cards: Record<string, HomeCard>;
  total: number;
  silent: HomesView["recommendation"]["silent"];
  // Where the next page starts, or null after the last.
  next: number | null;
}

// Everything one conversation can see, as of one moment. Opening it again after an answer or a
// change to the profile is cheap.
export interface OpenHomes {
  ranking: HomeSession;
  view(): Promise<HomesView>;
  list(options: {
    sort: HomeSort;
    only: readonly HomeFilter[];
    from: number;
    count: number;
  }): Promise<HomesPage>;
  cards(houseIds: readonly string[]): Promise<Record<string, HomeCard>>;
  // The same for exact rooms, so one that closed is not replaced by another in its house.
  shown(refs: readonly CardRef[]): Promise<HomeCard[]>;
  // The homes view() puts on the page, in its order.
  order(): string[];
  // Null when the home is not one this conversation can see.
  detail(houseId: string): Promise<HomeDetail | null>;
  // Up to twelve pictures of rooms that look as different as can be, the same ones each time for one
  // conversation. Empty when there are too few to choose between.
  styleGrid(): Promise<StylePicture[]>;
  // The numbers behind pictures named by id, in the same order. Throws an ApiError for a picture
  // that is not there, or not one this conversation may be shown.
  styleRefs(ids: readonly string[]): Promise<{ space: string; refs: StyleRef[] }>;
}

export interface HomesService {
  // Starts loading the inventory before the first question needs it.
  warm(): void;
  // Homes people kept, whatever a ranking says of them now. `found` holds the ones they handed over.
  // The caller decides whose they are.
  saved(refs: readonly CardRef[], found: readonly MemberHome[]): Promise<HomeCard[]>;
  // What pictures are measured in. Null while taste is switched off or no space was made yet.
  tasteSpace(): Promise<TasteSpace | null>;
  // Never opens a website: it ranks what is stored.
  open(session: AgentSession): Promise<OpenHomes>;
}
