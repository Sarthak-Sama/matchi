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
import { accountsOn, ApiClientError } from "../../../lib/api";
import type { AgentStore } from "./agentState";
import {
  homesApi,
  agentApi,
  tasteApi,
  type AddedHomes,
  type HomeEvidence,
  type HomeListPage,
  type HomeReport,
  type ShownHome,
} from "./client";
import { messageOf } from "./errors";
import { HOMES_PER_PAGE, describeHomeChange, homeOrder, plural, verdictOn } from "./homes";
import { readPaste, type PasteResult } from "./readPaste";
import { resizeImage } from "./resizeImage";
import { engineEntry, type TraceEntry } from "./trace";
import type { AgentStateView } from "./types";
import { useExtension, type ExtensionPage } from "./useExtension";
import { useHomeUpdates } from "./useHomeUpdates";
import type { RunEngine } from "./useSession";
import type { Notify } from "./useToasts";

const MAX_COMPARED = 5;

type ReadPage = Extract<PasteResult, { state: "read" }>;

export type HomeFilterKey = FactKey | "confirmed_today";
export type HomeKindTab = "houses" | "share_houses";

type WordSign = 1 | -1 | 0;

export const spokenWord = (word: string, sign: WordSign) => (sign === -1 ? `not ${word}` : word);

// The last thing they changed about the look they want, while it can still be undone.
interface TasteChange {
  text: string;
  undo: () => Promise<boolean>;
}

function describeWordChange(word: string, before: WordSign, now: WordSign): string {
  if (now === 0) return `Took out “${spokenWord(word, before)}”.`;
  return `${before === 0 ? "Added" : "Changed to"} “${spokenWord(word, now)}”.`;
}

interface HomeActionDeps {
  store: AgentStore;
  run: RunEngine;
  log: (entry: TraceEntry) => void;
  notify: Notify;
}

// Pictures somebody adds to show what they like

const POLL_MS = 1500;
const POLLS = 40;
const UNOPENED = "I can’t open that file. Try a JPEG, PNG or WebP photo.";
const STILL_READING =
  "I’m still reading that photo. It will count the next time the list is worked out.";

export type PictureStep =
  | { at: "chosen" | "sending" | "reading"; image: string }
  | { at: "added"; image: string; kept: boolean }
  | { at: "failed"; message: string };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function usePictures({
  store,
  run,
  show,
}: Pick<HomeActionDeps, "store" | "run"> & { show: (view: AgentStateView) => void }) {
  const { getState } = store;
  const [step, setStep] = useState<PictureStep | null>(null);
  // Counts what was started, so an answer to something since cancelled is ignored.
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );

  const choose = useCallback(async (file: Blob) => {
    const mine = ++latest.current;
    const image = await resizeImage(file);
    if (latest.current !== mine) return;
    setStep(image ? { at: "chosen", image } : { at: "failed", message: UNOPENED });
  }, []);

  const close = useCallback(() => {
    latest.current++;
    setStep(null);
  }, []);

  const send = useCallback(async () => {
    const { sessionId } = getState();
    if (step?.at !== "chosen" || !sessionId) return;
    const { image } = step;
    const mine = ++latest.current;
    const isCurrent = () => latest.current === mine && getState().sessionId === sessionId;
    setStep({ at: "sending", image });
    try {
      let upload = await tasteApi.upload(sessionId, image);
      if (upload.uploadId === null) {
        if (getState().sessionId === sessionId) show(upload.view);
        if (isCurrent()) setStep({ at: "added", image, kept: false });
        return;
      }
      const { uploadId } = upload;
      if (isCurrent()) setStep({ at: "reading", image });
      for (let polls = 0; upload.state === "pending" && polls < POLLS; polls++) {
        await pause(POLL_MS);
        if (!isCurrent()) return;
        upload = await tasteApi.uploadState(uploadId);
      }
      if (!isCurrent()) return;
      if (upload.state === "ready") {
        const res = await run("Update the list", (id) => homesApi.rerank(id));
        if (res) show(res.view);
        if (isCurrent()) setStep({ at: "added", image, kept: true });
        return;
      }
      const message = upload.state === "failed" ? upload.message : STILL_READING;
      setStep({ at: "failed", message: message ?? "I couldn’t read that photo." });
    } catch (err) {
      if (isCurrent()) setStep({ at: "failed", message: messageOf(err) });
    }
  }, [step, getState, run, show]);

  // Takes back a picture and what it taught. One kept in an account is deleted there too.
  const remove = useCallback(
    async (evidenceId: string) => {
      const res = await run("Remove your photo", async (id) => {
        const wasKept = accountsOn() && (await deletedUpload(evidenceId.replace(UPLOAD, "")));
        if (!wasKept) await agentApi.removeEvidence(id, evidenceId);
        return homesApi.rerank(id);
      });
      if (!res) return;
      show(res.view);
      close();
    },
    [run, show, close],
  );

  return useMemo(
    () => ({ step, choose, send, close, remove }),
    [step, choose, send, close, remove],
  );
}

export type PictureActions = ReturnType<typeof usePictures>;

const UPLOAD = /^upload:/;
export const isUpload = ({ id }: { id: string }) => UPLOAD.test(id);

const NOT_KEPT = new Set(["UPLOAD_NOT_FOUND", "SIGN_IN_REQUIRED", "UNAUTHORIZED"]);

// False when no account holds it: it was only ever an answer in this conversation.
async function deletedUpload(uploadId: string): Promise<boolean> {
  try {
    await tasteApi.deleteUpload(uploadId);
    return true;
  } catch (err) {
    if (err instanceof ApiClientError && NOT_KEPT.has(err.code)) return false;
    throw err;
  }
}

export function useHomes({ store, run, log, notify }: HomeActionDeps) {
  const { dispatch, getState } = store;
  const [tasteChange, setTasteChange] = useState<TasteChange | null>(null);
  const [pasted, setPasted] = useState<PasteResult | null>(null);

  const show = useCallback(
    (view: AgentStateView, keepHomeOrder = false) =>
      dispatch({ type: "viewChanged", view, keepHomeOrder }),
    [dispatch],
  );

  const judge = useCallback(
    async (item: Extract<HomeEvidence, { houseId: string }>) => {
      const { homes, evidence = [] } = getState().view ?? {};
      const picks = homes?.recommendation.shortlist ?? [];
      // Asking about one more home says nothing against the others they would ask about.
      const isLiked = (id: string) =>
        item.kind === "choose" && verdictOn(evidence, id)?.type === "choose_home";
      const over = picks
        .map((home) => home.houseId)
        .filter((id) => id !== item.houseId && !isLiked(id))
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
      setTasteChange(null);
      log(engineEntry(`style words: ${words.map((w) => w.word).join(", ")}`));
      return true;
    },
    [run, show, log],
  );

  const sayWord = useCallback(
    async (label: string, word: string, sign: WordSign) => {
      const res = await run(label, (id) => homesApi.addEvidence(id, { kind: "word", word, sign }));
      if (!res) return false;
      show(res.view);
      log(engineEntry(`style word: ${word} ${sign}`));
      return true;
    },
    [run, show, log],
  );

  // Sign 0 takes the word back.
  const setWord = useCallback(
    async (word: string, sign: WordSign) => {
      const { stated = [] } = getState().view?.homes?.recommendation.taste ?? {};
      const before = stated.find((one) => one.word === word)?.sign ?? 0;
      if (!(await sayWord("Save your style", word, sign))) return;
      setTasteChange({
        text: describeWordChange(word, before, sign),
        undo: () => sayWord("Undo", word, before),
      });
    },
    [getState, sayWord],
  );

  const pickStyle = useCallback(
    async (chosen: string[], over: string[]) => {
      const known = new Set(getState().view?.evidence.map(({ id }) => id));
      const res = await run("Save your choice", (id) =>
        homesApi.addEvidence(id, { kind: "style", chosen, over }),
      );
      if (!res) return false;
      show(res.view);
      log(engineEntry(`style photos: ${chosen.length} of ${chosen.length + over.length}`));
      const pick = res.view.evidence.find(
        ({ id, type }) => type === "pick_style" && !known.has(id),
      );
      setTasteChange(
        pick
          ? {
              text: `Counted the ${chosen.length === 1 ? "photo" : `${chosen.length} photos`} you picked.`,
              undo: async () => {
                const undone = await run("Undo", async (id) => {
                  await agentApi.removeEvidence(id, pick.id);
                  return homesApi.rerank(id);
                });
                if (undone) show(undone.view);
                return undone !== null;
              },
            }
          : null,
      );
      return true;
    },
    [getState, run, show, log],
  );

  const undoTaste = useCallback(async () => {
    if (tasteChange && (await tasteChange.undo())) setTasteChange(null);
  }, [tasteChange]);

  const pictures = usePictures({ store, run, show });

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
      setWord,
      tasteChange,
      undoTaste,
      pickStyle,
      pictures,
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
      setWord,
      tasteChange,
      undoTaste,
      pickStyle,
      pictures,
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
  kind,
  goal,
  frozen,
}: {
  sessionId: string;
  homes: HomesView;
  sort: HomeSort;
  only: readonly HomeFilterKey[];
  kind?: HomeKindTab | undefined;
  goal: number;
  frozen: boolean;
}) {
  const plain = sort === "best" && only.length === 0 && !kind;
  const order = homeOrder(homes).join("|");
  const filters = only.join(",");
  const key = `${sessionId}/${order}/${sort}/${filters}/${kind ?? ""}`;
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
      .list(sessionId, {
        sort,
        only: filters ? (filters.split(",") as HomeFilterKey[]) : [],
        from,
        kind,
      })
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
  const [kind, setKind] = useState<HomeKindTab>();
  const [mapOpen, setMapOpen] = useState(false);
  const [shown, setShown] = useState({ key: "", count: HOMES_PER_PAGE });

  const picks = homes.recommendation.shortlist;
  const plain = sort === "best" && only.length === 0 && !kind;
  const listKey = `${homeOrder(homes).join("|")}/${sort}/${only.join(",")}/${kind ?? ""}`;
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
    kind,
    goal: plain ? 0 : Math.max(count, kind && mapOpen ? MAX_DOTS : 0),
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
    kind,
    setKind,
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
    // The map shows the tab's homes only.
    dots: (kind ? sorted : everything).current?.rows ?? [],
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
