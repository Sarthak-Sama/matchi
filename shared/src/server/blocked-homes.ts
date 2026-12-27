// What may not be stored, because someone asked for it to be taken down. Every writer of homes
// asks here.
import { roomNumberKey } from "../homes/same-home.js";
import { pageKey, type HouseDraft } from "./home-drafts.js";
import type { Db } from "./open-page.js";

// Held shared while homes are saved and alone while one is blocked, so a save already under way
// cannot write it back.
export const BLOCK_LOCK = "hashtext('matchi-blocked-homes')";

// One page, whether it was written with http, https or www.
export function addressKey(address: string): string {
  return `${new URL(address).hostname.replace(/^www\./, "")}${pageKey(address)}`;
}

// A room has its own page only when its key is a path.
export const roomAddress = (houseUrl: string, roomKey: string): string | null =>
  roomKey.startsWith("/") ? addressKey(new URL(roomKey, houseUrl).href) : null;

interface Block {
  addressKeys: string[];
  sourceId: string | null;
  houseKey: string | null;
  roomKey: string | null;
}

export class Blocks {
  private readonly addresses: Set<string>;

  constructor(private readonly blocks: readonly Block[]) {
    this.addresses = new Set(blocks.flatMap((block) => block.addressKeys));
  }

  hasAddress(url: string | null): boolean {
    return url !== null && URL.canParse(url) && this.addresses.has(addressKey(url));
  }

  // Without a room key, whether the whole house is blocked.
  has(sourceId: string | null, houseKey: string, roomKey?: string): boolean {
    return this.blocks.some(
      (block) =>
        block.sourceId === sourceId &&
        block.houseKey === houseKey &&
        (block.roomKey === null || block.roomKey === roomKey),
    );
  }

  // A home somebody handed over has no stored keys, only the pages and number it was read with.
  hasHandedOver(
    site: string | null,
    pageUrl: string | null,
    room: { url: string | null; label: string | null },
  ): boolean {
    if (this.hasAddress(pageUrl) || this.hasAddress(room.url)) return true;
    const url = room.url ?? pageUrl;
    if (url === null || !URL.canParse(url)) return false;
    const number = roomNumberKey(room.label);
    return this.has(site, pageKey(url), number ? `no:${number}` : undefined);
  }

  // The houses of a read without what is blocked.
  allowed(sourceId: string, houses: readonly HouseDraft[]): HouseDraft[] {
    return houses.flatMap((house) => {
      if (this.hasAddress(house.url) || this.has(sourceId, house.key)) return [];
      const rooms = house.rooms.filter((room) => {
        const address = roomAddress(house.url, room.key);
        if (address !== null && this.addresses.has(address)) return false;
        return !this.has(sourceId, house.key, room.key);
      });
      return [{ ...house, rooms }];
    });
  }
}

export async function loadBlocks(db: Db): Promise<Blocks> {
  const { rows } = await db.query(
    `SELECT address_keys AS "addressKeys", source_id AS "sourceId", house_key AS "houseKey",
       room_key AS "roomKey" FROM public.blocked_homes`,
  );
  return new Blocks(rows as Block[]);
}
