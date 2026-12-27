"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HomesView, LookView } from "@tokyo/shared";
import { ApiClientError } from "../../../lib/api";
import type { AgentStore } from "./agentState";
import { homesApi, type ShownHome } from "./client";
import { homeOrder } from "./homes";

const FIRST_WAITS_MS = [2_000, 3_000, 5_000];
const WAIT_MS = 8_000;
// How many rounds to leave a search alone that nothing can run now.
const ROUNDS_OFF = 4;
const MAX_SHOWN = 100;

const isFinished = ({ state, pending }: LookView): boolean => state === "done" && pending === 0;

function shownHomes(homes: HomesView, more: readonly ShownHome[]): ShownHome[] {
  const rows = [...homes.recommendation.shortlist, ...homes.rows];
  const rooms = new Map(rows.map((home) => [home.houseId, home.roomId]));
  const first = homeOrder(homes).map((houseId) => ({ houseId, roomId: rooms.get(houseId)! }));
  return [...first, ...more.filter((home) => !rooms.has(home.houseId))].slice(0, MAX_SHOWN);
}

/**
 * Keeps an open page up to date. Asking for the look is also what keeps it going: once the page is
 * closed or hidden nobody asks, and the worker stops by itself. New facts land on the cards; a new
 * order is only offered.
 */
export function useHomeUpdates({ dispatch, getState }: AgentStore) {
  const { sessionId, view } = getState();
  const homes = view?.mode === "homes" ? view.homes : null;
  // A new answer from the server brings a new cursor. Facts added here keep the old one.
  const answer = sessionId && homes ? `${sessionId} ${homes.cursor}` : null;
  const [look, setLook] = useState<LookView | null>(null);
  const [news, setNews] = useState({ answer: "", newHomes: 0, total: 0 });
  const alsoShown = useRef<readonly ShownHome[]>([]);
  const wake = useRef<((readMore: boolean) => void) | null>(null);

  useEffect(() => setLook(null), [sessionId]);

  useEffect(() => {
    if (!sessionId || !answer) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let again: { readMore: boolean } | null = null;
    let round = 0;
    let quietUntil = 0;
    let cursor = getState().view?.homes?.cursor ?? "";
    const since = cursor;

    const askForLook = async (readMore: boolean) => {
      if (!readMore && round < quietUntil) return;
      const next = await homesApi.look(sessionId, readMore);
      if (!active) return;
      setLook(next);
      if (next.state === "off") quietUntil = round + ROUNDS_OFF;
      else quietUntil = isFinished(next) ? Infinity : 0;
    };

    const askForUpdates = async () => {
      const shown = getState().view?.homes;
      if (!shown) return;
      const { total } = shown.recommendation;
      const next = await homesApi.updates(sessionId, {
        cursor,
        since,
        shown: shownHomes(shown, alsoShown.current),
        total,
      });
      if (!active || !next) return;
      cursor = next.cursor;
      dispatch({ type: "homesUpdated", cards: next.cards, orderChanged: next.orderChanged });
      setNews({ answer, newHomes: next.orderChanged ? next.newHomes : 0, total: next.total });
    };

    const tick = async (readMore = false) => {
      clearTimeout(timer);
      if (running) {
        again = { readMore: readMore || (again?.readMore ?? false) };
        return;
      }
      if (!active || document.hidden) return;
      running = true;
      // One that fails is asked again in the next round. A chat that is gone is not.
      const results = await Promise.allSettled([askForLook(readMore), askForUpdates()]);
      running = false;
      if (!active || results.some(isLostChat)) return;
      const wait = FIRST_WAITS_MS[round] ?? WAIT_MS;
      round += 1;
      if (again) {
        const { readMore: more } = again;
        again = null;
        void tick(more);
      } else timer = setTimeout(() => void tick(), wait);
    };

    const restart = (readMore = false) => {
      round = 0;
      quietUntil = 0;
      void tick(readMore);
    };
    const onVisible = () => {
      if (document.hidden) clearTimeout(timer);
      else restart();
    };
    wake.current = restart;
    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => {
      active = false;
      clearTimeout(timer);
      wake.current = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionId, answer, dispatch, getState]);

  const readMore = useCallback(() => wake.current?.(true), []);
  const askNow = useCallback(() => wake.current?.(false), []);
  const alsoWatch = useCallback((rows: readonly ShownHome[]) => {
    alsoShown.current = rows.map(({ houseId, roomId }) => ({ houseId, roomId }));
  }, []);

  const isCurrent = news.answer === answer;
  const newHomes = isCurrent ? news.newHomes : 0;
  const fitting = isCurrent ? news.total : (homes?.recommendation.total ?? 0);
  return useMemo(
    () => ({ look, newHomes, fitting, readMore, askNow, alsoWatch }),
    [look, newHomes, fitting, readMore, askNow, alsoWatch],
  );
}

function isLostChat(result: PromiseSettledResult<void>): boolean {
  return (
    result.status === "rejected" &&
    result.reason instanceof ApiClientError &&
    ["SESSION_NOT_FOUND", "HOMES_DISABLED"].includes(result.reason.code)
  );
}
