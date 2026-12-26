"use client";

import { useEffect, useRef, useState } from "react";
import type { HomesView, ReadRoom } from "@tokyo/shared";

import { homeOrder } from "./homes";

// The other end is extension/src/matchi.ts, which talks to Matchi's own page only.
const RANKED = 20;
const MAX_ROOMS = 200;

export interface ExtensionPage {
  sourceUrl: string;
  seenAt: string;
  rooms: ReadRoom[];
  // Rows on the page the reader couldn't make out. Only their number leaves it.
  unclear: number;
}

export interface AddedRank {
  url: string;
  rank: number;
  // With it, the label follows the home when the order changes.
  houseId?: string;
}

interface Deps {
  // Null while there is no home search; undefined while the session is still loading.
  homes: HomesView | null | undefined;
  add: (page: ExtensionPage) => Promise<{ leftOut: number; ranks: AddedRank[] } | null>;
}

const send = (message: object): void =>
  window.postMessage({ from: "matchi-web", ...message }, window.location.origin);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function pageIn(value: unknown): ExtensionPage | null {
  if (!isObject(value)) return null;
  const { sourceUrl, seenAt, rooms, unclear } = value;
  if (typeof sourceUrl !== "string" || !/^https?:\/\//i.test(sourceUrl)) return null;
  if (typeof seenAt !== "string" || !Array.isArray(rooms)) return null;
  const read = rooms.filter(
    (room): room is ReadRoom => isObject(room) && typeof room.rentYen === "number",
  );
  if (read.length === 0 || read.length > MAX_ROOMS) return null;
  return { sourceUrl, seenAt, rooms: read, unclear: Number(unclear) || 0 };
}

// The ranks on screen, by each home's link and by the links its own browser handed over.
function ranksFor(homes: HomesView, handedOver: ReadonlyMap<string, string>) {
  const order = homeOrder(homes).slice(0, RANKED);
  const ranks = new Map<string, number>();
  order.forEach((houseId, i) => {
    const url = homes.cards[houseId]?.sourceUrl;
    if (url && !ranks.has(url)) ranks.set(url, i + 1);
  });
  for (const [url, houseId] of handedOver) {
    const at = order.indexOf(houseId);
    if (at >= 0) ranks.set(url, at + 1);
  }
  return [...ranks].map(([url, rank]) => ({ url, rank }));
}

export function useExtension({ homes, add }: Deps): boolean {
  const [installed, setInstalled] = useState(false);
  const [handedOver, setHandedOver] = useState<ReadonlyMap<string, string>>(new Map());
  const latest = useRef({ homes, add });
  latest.current = { homes, add };

  useEffect(() => {
    async function addPage(id: string, data: unknown) {
      const page = pageIn(data);
      const { homes, add } = latest.current;
      const fail = (state: string) => send({ type: "added", id, state });
      if (!page) return fail("failed");
      if (!homes) return fail("no_search");
      const added = await add(page);
      if (!added) return fail("failed");
      setHandedOver((old) => {
        const next = new Map(old);
        for (const { url, houseId } of added.ranks) if (houseId) next.set(url, houseId);
        return next;
      });
      send({
        type: "added",
        id,
        state: "added",
        count: page.rooms.length - added.leftOut,
        unclear: added.leftOut,
        ranks: added.ranks.map(({ url, rank }) => ({ url, rank })),
      });
    }

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data: unknown = event.data;
      if (!isObject(data) || data.from !== "matchi-extension") return;
      if (data.type === "here") setInstalled(true);
      if (data.type === "homes" && typeof data.id === "string") void addPage(data.id, data.page);
    }

    window.addEventListener("message", onMessage);
    send({ type: "hello" });
    return () => {
      window.removeEventListener("message", onMessage);
      send({ type: "search", ranks: null });
    };
  }, []);

  const ranks = homes ? JSON.stringify(ranksFor(homes, handedOver)) : homes;
  useEffect(() => {
    if (!installed || ranks === undefined) return;
    send({ type: "search", ranks: ranks === null ? null : JSON.parse(ranks) });
  }, [installed, ranks]);

  return installed;
}
