"use client";

import type { ReadRoom } from "@tokyo/shared";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { ApiClientError } from "../../lib/api";
import { AddListing } from "../agent/components/homes/AddListing";
import { PastePage } from "../agent/components/homes/PastePage";
import { btnPrimary, linkBtn } from "../agent/components/ui";
import { agentApi, homesApi, type AddedHomes } from "../agent/lib/client";
import { messageOf } from "../agent/lib/errors";
import { plural } from "../agent/lib/homes";
import { readPaste, type PasteResult } from "../agent/lib/readPaste";
import { ownSessionId } from "../agent/lib/storage";
import { sharedWith, type Shared } from "./shared";
import { ShortcutSetup } from "./ShortcutSetup";

const TOP = 20;

const NOT_READ = {
  nothing: "I couldn’t find any homes there. Was it a results page? A screenshot works too.",
  wrong_page: "That doesn’t look like a listing page, so I didn’t read it.",
  too_big: "That page is too big to read. A screenshot works too.",
} as const;

// "none" when this phone has no search to add to.
type Session = { id: string } | "none" | "checking" | { failed: string };

async function findSession(): Promise<Session> {
  const id = ownSessionId();
  if (!id) return "none";
  try {
    await agentApi.getSession(id);
    return { id };
  } catch (err) {
    const gone =
      err instanceof ApiClientError && ["SESSION_NOT_FOUND", "SESSION_OUTDATED"].includes(err.code);
    return gone ? "none" : { failed: messageOf(err) };
  }
}

interface Added {
  count: number;
  leftOut: number;
  ranked: number;
}

function addedLine({ count, leftOut, ranked }: Added): string {
  const parts = [`Added ${plural(count, "home")}.`];
  if (leftOut > 0)
    parts.push(`${leftOut} didn’t add up, so I left ${leftOut === 1 ? "it" : "them"} out.`);
  if (ranked > 0)
    parts.push(`${ranked} of them ${ranked === 1 ? "is" : "are"} in your first ${TOP}.`);
  return parts.join(" ");
}

function useAdd(sessionId: string) {
  const [added, setAdded] = useState<Added | null>(null);
  const [error, setError] = useState("");
  const add = useCallback(
    async (homes: AddedHomes): Promise<number | null> => {
      setError("");
      try {
        const res = await homesApi.addHomes(sessionId, homes);
        const count = homes.rooms.length - res.leftOut.length;
        const ranked = (res.ranks ?? []).filter((rank) => rank.rank <= TOP).length;
        setAdded({ count, leftOut: res.leftOut.length, ranked });
        return count;
      } catch (err) {
        setError(messageOf(err));
        return null;
      }
    },
    [sessionId],
  );
  return { added, error, add };
}

// A page the Shortcut sent. Added only on a tap, so a link alone can put nothing in a search.
function SentPage({ read, onAdd }: { read: PasteResult; onAdd: (homes: AddedHomes) => void }) {
  if (read.state !== "read" || read.rooms.length === 0)
    return (
      <p role="status" className="text-sm">
        {NOT_READ[read.state === "read" ? "nothing" : read.state]}
      </p>
    );
  const { via, sourceUrl, seenAt, rooms, unclear } = read;
  const host = sourceUrl ? new URL(sourceUrl).hostname.replace(/^www\./, "") : "your page";
  return (
    <div>
      <p className="text-sm">
        Read {plural(rooms.length, "home")} from {host}.
        {unclear.length > 0 && ` ${unclear.length} unclear, left out.`}
      </p>
      <button
        type="button"
        className={`${btnPrimary} mt-3`}
        onClick={() => onAdd({ via, sourceUrl, seenAt, rooms })}
      >
        Add {rooms.length === 1 ? "it" : "them"} to Matchi
      </button>
    </div>
  );
}

function SentLink({ url }: { url: string }) {
  return (
    <div className="text-sm">
      <p>
        I can’t read a page from its link alone. Send a screenshot of it below, or open it, select
        all, copy, and paste it here.
      </p>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 inline-flex min-h-11 items-center break-all underline underline-offset-[3px]"
      >
        {url}
      </a>
    </div>
  );
}

function Doors({ sessionId, shared }: { sessionId: string; shared: Shared }) {
  const { added, error, add } = useAdd(sessionId);
  const [pasted, setPasted] = useState<PasteResult | null>(null);
  const [sent] = useState(() =>
    shared?.kind === "page" ? readPaste(shared.html, shared.url) : null,
  );

  const addRooms = (from: Extract<PasteResult, { state: "read" }>, rooms: ReadRoom[]) =>
    add({ via: from.via, sourceUrl: from.sourceUrl, seenAt: from.seenAt, rooms });
  const paste = (result: PasteResult) => {
    setPasted(result);
    if (result.state === "read" && result.rooms.length > 0) void addRooms(result, result.rooms);
  };
  const addScreenshot = (rooms: ReadRoom[]) =>
    add({ via: "photo", sourceUrl: null, seenAt: new Date().toISOString(), rooms });

  return (
    <div className="space-y-5">
      {sent && !added && <SentPage read={sent} onAdd={(homes) => void add(homes)} />}
      {shared?.kind === "link" && <SentLink url={shared.url} />}
      {shared?.kind === "broken" && (
        <p role="status" className="text-sm">
          That page didn’t arrive whole. Share it again, or send a screenshot.
        </p>
      )}
      <p role="status" className="text-sm font-semibold empty:hidden">
        {added && addedLine(added)}
        {error}
      </p>
      {added && (
        <Link href="/agent" className={btnPrimary}>
          See them in Matchi
        </Link>
      )}
      <div className="border-t border-line pt-3">
        <AddListing sessionId={sessionId} onAdd={addScreenshot} saysAdded={false} />
      </div>
      <div className="border-t border-line pt-3">
        <PastePage
          result={pasted}
          onResult={paste}
          onCorrect={(room, from) => void addRooms(from, [room])}
        />
      </div>
    </div>
  );
}

export function AddShared() {
  const [shared, setShared] = useState<Shared | undefined>(undefined);
  const [session, setSession] = useState<Session>("checking");

  useEffect(() => {
    let active = true;
    const { hash, search, pathname } = window.location;
    void sharedWith(hash, search).then((found) => {
      if (!active) return;
      setShared(found);
      // The page it carried stays out of the address bar and the history.
      window.history.replaceState(window.history.state, "", pathname);
    });
    void findSession().then((found) => active && setSession(found));
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="mx-auto w-full max-w-xl px-5 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Add a home to Matchi</h1>
      <div className="mt-5 space-y-5">
        {session === "none" && (
          <p className="text-sm">
            Start a search in Matchi in this browser first, then share the page again.{" "}
            <Link href="/agent" className={`${linkBtn} inline-flex min-h-11 items-center`}>
              Open Matchi
            </Link>
          </p>
        )}
        {typeof session === "object" && "failed" in session && (
          <p role="status" className="text-sm">
            {session.failed}
          </p>
        )}
        {typeof session === "object" && "id" in session && shared !== undefined && (
          <Doors sessionId={session.id} shared={shared} />
        )}
        <ShortcutSetup />
      </div>
    </main>
  );
}
