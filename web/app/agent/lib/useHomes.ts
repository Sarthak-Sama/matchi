"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FactKey,
  HomeCard,
  HomeRanked,
  HomeSort,
  HomesView,
  ReadRoom,
  RejectReason,
} from "@tokyo/shared";
import type { AgentStore } from "./agentState";
import {
  homesApi,
  agentApi,
  type AddedHomes,
  type HomeEvidence,
  type HomeListPage,
  type HomeReport,
  type ShownHome,
} from "./client";
import { messageOf } from "./errors";
import { withoutId } from "./evidence";
import { HOMES_PER_PAGE, describeHomeChange, homeOrder, plural, verdictOn } from "./homes";
import { readPaste, type PasteResult } from "./readPaste";
import { engineEntry, type TraceEntry } from "./trace";
import type { AgentStateView, LoggedEvidence } from "./types";
import { useExtension, type ExtensionPage } from "./useExtension";
import { useHomeUpdates } from "./useHomeUpdates";
import type { RunEngine } from "./useSession";
import type { Notify } from "./useToasts";

const MAX_COMPARED = 5;

type ReadPage = Extract<PasteResult, { state: "read" }>;

export type HomeFilterKey = FactKey | "confirmed_today";

interface HomeActionDeps {
  store: AgentStore;
  run: RunEngine;
  log: (entry: TraceEntry) => void;
  notify: Notify;
}

export function useHomes({ store, run, log, notify }: HomeActionDeps) {
  const { dispatch, getState } = store;
  const [removedWord, setRemovedWord] = useState<LoggedEvidence | null>(null);
  const [pasted, setPasted] = useState<PasteResult | null>(null);

  const show = useCallback(
    (view: AgentStateView, keepHomeOrder = false) =>
      dispatch({ type: "viewChanged", view, keepHomeOrder }),
    [dispatch],
  );

  const judge = useCallback(
    async (item: Extract<HomeEvidence, { houseId: string }>) => {
      const picks = getState().view?.homes?.recommendation.shortlist ?? [];
      const over = picks
        .map((home) => home.houseId)
        .filter((id) => id !== item.houseId)
        .slice(0, MAX_COMPARED);
      const res = await run("Save your answer", (id) =>
        homesApi.addEvidence(id, over.length > 0 ? { ...item, over } : item),
      );
      if (!res) return;
      show(res.view, true);
      log(engineEntry(`home ${item.kind}: ${item.houseId}`));
    },
    [getState, run, show, log],
  );

  const choose = useCallback((houseId: string) => judge({ kind: "choose", houseId }), [judge]);

  const reject = useCallback(
    (houseId: string, reason?: RejectReason) => judge({ kind: "reject", houseId, reason }),
    [judge],
  );

  const prefer = useCallback(
    async (houseId: string, overId: string) => {
      const res = await run("Save your answer", (id) =>
        homesApi.addEvidence(id, { kind: "choose", houseId, over: [overId] }),
      );
      if (res) show(res.view, true);
      return res !== null;
    },
    [run, show],
  );

  const undoVerdict = useCallback(
    async (houseId: string) => {
      const item = verdictOn(getState().view?.evidence ?? [], houseId);
      if (!item) return;
      const res = await run("Undo", (id) => agentApi.removeEvidence(id, item.id));
      if (res) show(res.view, true);
    },
    [getState, run, show],
  );

  const addWords = useCallback(
    async (words: { word: string; sign: 1 | -1 }[]) => {
      const res = await run("Save your style", async (id) => {
        let saved: { view: AgentStateView } | null = null;
        for (const word of words) saved = await homesApi.addEvidence(id, { kind: "word", ...word });
        return saved;
      });
      if (!res) return false;
      show(res.view);
      log(engineEntry(`style words: ${words.map((w) => w.word).join(", ")}`));
      return true;
    },
    [run, show, log],
  );

  const removeWord = useCallback(
    async (item: LoggedEvidence) => {
      const res = await run("Remove a style word", async (id) => {
        await agentApi.removeEvidence(id, item.id);
        return homesApi.rerank(id);
      });
      if (!res) return;
      show(res.view);
      setRemovedWord(item);
    },
    [run, show],
  );

  const putWordBack = useCallback(async () => {
    if (!removedWord) return;
    const res = await run("Put the word back", (id) =>
      agentApi.addEvidence(id, [withoutId(removedWord)]),
    );
    if (!res) return;
    show(res.view);
    setRemovedWord(null);
  }, [removedWord, run, show]);

  const updates = useHomeUpdates(store);
  const { askNow } = updates;

  const report = useCallback(
    async (home: ShownHome, what: HomeReport) => {
      const res = await run("Save what you saw", (id) => homesApi.report(id, home, what));
      if (!res) return false;
      show(res.view, true);
      askNow();
      return true;
    },
    [run, show, askNow],
  );

  const updateOrder = useCallback(async () => {
    const res = await run("Update the list", (id) => homesApi.rerank(id));
    if (res) show(res.view);
    return res !== null;
  }, [run, show]);

  // Counts pages handed over, so "where I looked" knows to look again.
  const [handedOver, setHandedOver] = useState(0);

  const sendHomes = useCallback(
    async (homes: AddedHomes) => {
      const res = await run("Add the homes you found", (id) => homesApi.addHomes(id, homes));
      if (!res) return null;
      show(res.view);
      setHandedOver((pages) => pages + 1);
      log(engineEntry(`added ${homes.rooms.length - res.leftOut.length} homes from a page`));
      return res;
    },
    [run, show, log],
  );

  const addRooms = useCallback(
    async ({ via, sourceUrl, seenAt }: ReadPage, rooms: ReadRoom[]) =>
      (await sendHomes({ via, sourceUrl, seenAt, rooms }))?.leftOut ?? null,
    [sendHomes],
  );

  const addFromExtension = useCallback(
    async ({ unclear, ...page }: ExtensionPage) => {
      const res = await sendHomes({ via: "extension", ...page });
      if (!res) return null;
      const read = `Read ${plural(page.rooms.length - res.leftOut.length, "home")}.`;
      const left = unclear + res.leftOut.length;
      const were = left === 1 ? "was unclear, so I left it" : "were unclear, so I left them";
      notify(left > 0 ? `${read} ${left} ${were} out.` : read);
      return { leftOut: res.leftOut.length, ranks: res.ranks ?? [], homes: res.homes ?? [] };
    },
    [sendHomes, notify],
  );

  // Quietly: the page it came from says what happened, and a new order is only offered.
  const addPhotos = useCallback(
    async (homeId: string, crops: string[]) => {
      const { sessionId } = getState();
      if (!sessionId) return false;
      try {
        const res = await homesApi.addPhotos(sessionId, homeId, crops);
        if (res.state !== "looked") return false;
        show(res.view, true);
        return true;
      } catch {
        return false;
      }
    },
    [getState, show],
  );

  // Rooms the person confirmed off a screenshot. The count of those added, or null on failure.
  const addScreenshot = useCallback(
    async (rooms: ReadRoom[]) => {
      const res = await sendHomes({
        via: "photo",
        sourceUrl: null,
        seenAt: new Date().toISOString(),
        rooms,
      });
      return res && rooms.length - res.leftOut.length;
    },
    [sendHomes],
  );

  const view = getState().view;
  const search = view?.mode === "homes" ? view.homes : null;
  const hasExtension = useExtension({
    homes: view ? search : undefined,
    add: addFromExtension,
    addPhotos,
  });

  const addPage = useCallback(
    async (result: PasteResult) => {
      if (result.state !== "read" || result.rooms.length === 0) {
        setPasted(result);
        return 0;
      }
      const leftOut = await addRooms(result, result.rooms);
      if (!leftOut) return 0;
      // Rows the API turned down join the ones the reader was unsure of. Only the count is shown.
      const rooms = result.rooms.slice(leftOut.length);
      setPasted({ ...result, rooms, unclear: [...result.unclear, ...leftOut] });
      return rooms.length;
    },
    [addRooms],
  );

  const addCorrected = useCallback(
    async (room: ReadRoom, from: ReadPage) => (await addRooms(from, [room]))?.length === 0,
    [addRooms],
  );

  const readPage = useCallback(
    async (html: string) => {
      const result = readPaste(html);
      const added = await addPage(result);
      notify(
        added > 0
          ? `Added ${plural(added, "home")} from that page.`
          : "I couldn’t find any homes on that page.",
      );
    },
    [addPage, notify],
  );

  return useMemo(
    () => ({
      pasted,
      addPage,
      addCorrected,
      readPage,
      addScreenshot,
      choose,
      reject,
      prefer,
      undoVerdict,
      addWords,
      removeWord,
      removedWord,
      putWordBack,
      updateOrder,
      report,
      updates,
      hasExtension,
      handedOver,
    }),
    [
      pasted,
      addPage,
      addCorrected,
      readPage,
      addScreenshot,
      choose,
      reject,
      prefer,
      undoVerdict,
      addWords,
      removeWord,
      removedWord,
      putWordBack,
      updateOrder,
      report,
      updates,
      hasExtension,
      handedOver,
    ],
  );
}

export type HomeActions = ReturnType<typeof useHomes>;

// The list and the map

type Loaded = HomeListPage & { key: string };

function firstPage(homes: HomesView, key: string): Loaded {
  const { total, silent, shortlist } = homes.recommendation;
  const picked = new Set(shortlist.map((home) => home.houseId));
  const rows = [...shortlist, ...homes.rows.filter((home) => !picked.has(home.houseId))];
  const next = rows.length < total ? HOMES_PER_PAGE : null;
  return { key, rows, cards: homes.cards, total, silent, next };
}

function addPage(loaded: Loaded | null, page: HomeListPage, key: string): Loaded {
  const known = new Set(loaded?.rows.map((home) => home.houseId));
  const fresh = page.rows.filter((home) => !known.has(home.houseId));
  return {
    ...page,
    key,
    rows: [...(loaded?.rows ?? []), ...fresh],
    cards: { ...loaded?.cards, ...page.cards },
    total: loaded?.total ?? page.total,
  };
}

/**
 * Loads pages until `goal` homes are known. The first page of "Best for you" is already in the view.
 * `frozen` stops it while the order on screen is older than the server's, so pages never overlap.
 */
function useHomePages({
  sessionId,
  homes,
  sort,
  only,
  goal,
  frozen,
}: {
  sessionId: string;
  homes: HomesView;
  sort: HomeSort;
  only: readonly HomeFilterKey[];
  goal: number;
  frozen: boolean;
}) {
  const plain = sort === "best" && only.length === 0;
  const order = homeOrder(homes).join("|");
  const filters = only.join(",");
  const key = `${sessionId}/${order}/${sort}/${filters}`;
  const start = useMemo(() => (plain ? firstPage(homes, key) : null), [plain, homes, key]);
  const [pages, setPages] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const current = pages?.key === key ? pages : start;
  const error = failed?.key === key ? failed.message : null;
  const from = current ? current.next : 0;
  const wanted = from !== null && !error && !frozen && (current?.rows.length ?? 0) < goal;

  useEffect(() => {
    if (!wanted || from === null) return;
    let active = true;
    homesApi
      .list(sessionId, { sort, only: filters ? (filters.split(",") as HomeFilterKey[]) : [], from })
      .then((page) => {
        if (active) setPages((old) => addPage(old?.key === key ? old : start, page, key));
      })
      .catch((err: unknown) => {
        if (active) setFailed({ key, message: messageOf(err) });
      });
    return () => {
      active = false;
    };
    // `start` changes with every new fact on a card, which is no reason to ask again.
  }, [wanted, from, key]);

  const cards = useMemo(() => ({ ...current?.cards, ...homes.cards }), [current, homes]);
  return { current, cards, loading: wanted, error, retry: () => setFailed(null) };
}

const MAX_DOTS = 200;

export function useHomeList(sessionId: string, homes: HomesView, orderChanged: boolean) {
  const [sort, setSort] = useState<HomeSort>("best");
  const [only, setOnly] = useState<HomeFilterKey[]>([]);
  const [mapOpen, setMapOpen] = useState(false);
  const [shown, setShown] = useState({ key: "", count: HOMES_PER_PAGE });

  const picks = homes.recommendation.shortlist;
  const plain = sort === "best" && only.length === 0;
  const listKey = `${homeOrder(homes).join("|")}/${sort}/${only.join(",")}`;
  const count = shown.key === listKey ? shown.count : HOMES_PER_PAGE;
  const picksAbove = plain ? picks.length : 0;

  const everything = useHomePages({
    sessionId,
    homes,
    sort: "best",
    only: [],
    goal: Math.max(mapOpen ? MAX_DOTS : 0, plain ? count + picksAbove : 0),
    frozen: orderChanged,
  });
  const sorted = useHomePages({
    sessionId,
    homes,
    sort,
    only,
    goal: plain ? 0 : count,
    frozen: false,
  });
  const source = plain ? everything : sorted;

  // The last answer stays on screen while a new sort loads.
  const settled = useRef<{ rows: HomeRanked[]; total: number }>({ rows: [], total: 0 });
  if (source.current)
    settled.current = {
      rows: source.current.rows.slice(picksAbove),
      total: source.current.total - picksAbove,
    };
  const { rows, total } = settled.current;

  const cards = useMemo<Record<string, HomeCard>>(
    () => ({ ...sorted.cards, ...everything.cards }),
    [sorted.cards, everything.cards],
  );
  return {
    sort,
    setSort,
    only,
    toggleOnly: (key: HomeFilterKey) =>
      setOnly((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key])),
    clearOnly: () => setOnly([]),
    plain,
    rows: rows.slice(0, count),
    total,
    cards,
    dots: everything.current?.rows ?? [],
    pending: !source.current,
    loading: source.loading && rows.length < count,
    error: source.error,
    retry: source.retry,
    blocked: plain && orderChanged && rows.length <= count,
    showMore: () => setShown({ key: listKey, count: count + HOMES_PER_PAGE }),
    mapOpen,
    setMapOpen,
  };
}

export type HomeListState = ReturnType<typeof useHomeList>;

// Order changes are said once, in the pane's live region.
export function useHomeOrderNews(sessionId: string, homes: HomesView): string {
  const previous = useRef({ sessionId, homes });
  const [news, setNews] = useState("");
  const order = homeOrder(homes).join("|");
  useEffect(() => {
    const old = previous.current;
    previous.current = { sessionId, homes };
    if (old.sessionId !== sessionId || homeOrder(old.homes).join("|") === order) return;
    setNews(describeHomeChange(old.homes, homes));
  }, [order, sessionId]);
  return news;
}

export function useHomeDetail(sessionId: string | null, houseId: string | undefined) {
  const [state, setState] = useState<{
    detail: Awaited<ReturnType<typeof homesApi.detail>> | null;
    error: string | null;
  }>({ detail: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setState({ detail: null, error: null });
    if (!sessionId || !houseId) return;
    let active = true;
    homesApi
      .detail(sessionId, houseId)
      .then((detail) => active && setState({ detail, error: null }))
      .catch((err: unknown) => active && setState({ detail: null, error: messageOf(err) }));
    return () => {
      active = false;
    };
  }, [sessionId, houseId, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
