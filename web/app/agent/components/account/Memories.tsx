import type { Conversation } from "@tokyo/shared";
import Link from "next/link";
import { useState } from "react";

import { accountMessage, forgetMemory, memories, type Memory } from "../../../../lib/account";
import { btn, linkBtn } from "../ui";
import { Confirm } from "./Confirm";
import { LoadFailed } from "./Section";
import { useLoaded } from "./useLoaded";
import { dayOf, titleOf } from "./words";

export const MEMORIES_ID = "remembers";

function Origin({ memory, list }: { memory: Memory; list: readonly Conversation[] | null }) {
  const source = list?.find((conversation) => conversation.id === memory.sourceSession);
  const isDeleted = memory.sourceSession === null || (list !== null && !source);
  return (
    <p className="mt-1 text-[13px] text-ink-muted">
      {memory.quote && <>You said “{memory.quote}”. </>}
      From{" "}
      {source ? (
        <Link
          href={`/agent?s=${encodeURIComponent(source.id)}`}
          className="underline decoration-line-strong underline-offset-[3px] hover:text-ink"
        >
          {source.title ? `“${titleOf(source)}”` : "a conversation"}
        </Link>
      ) : (
        `a conversation${isDeleted ? " you deleted" : ""}`
      )}
      , {dayOf(memory.createdAt)}.
    </p>
  );
}

export function Memories({ list }: { list: readonly Conversation[] | null }) {
  const { data, setData, error, reload } = useLoaded(memories);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  // One at a time, so a failure part of the way leaves the list showing what is still kept.
  async function forget(chosen: readonly Memory[], done: string) {
    setBusy(true);
    setNote("");
    try {
      for (const { id } of chosen) {
        await forgetMemory(id);
        setData((kept) => kept?.filter((memory) => memory.id !== id) ?? null);
      }
      setNote(done);
      setAsking(false);
      document.getElementById(MEMORIES_ID)?.focus();
    } catch (err) {
      setNote(
        chosen.length > 1
          ? `${accountMessage(err)} What is still listed was not forgotten.`
          : accountMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mt-2 text-sm text-ink-muted">
        What you said or chose, kept so that a new conversation starts with it. Forgetting something
        also takes it out of the conversations in your account.
      </p>
      <p role="status" className="mt-2 text-sm font-semibold empty:hidden">
        {note}
      </p>
      {error && <LoadFailed message={error} onRetry={() => void reload()} />}
      {!data && !error && <p className="mt-3 text-sm text-ink-muted">Loading…</p>}
      {data?.length === 0 && <p className="mt-3 text-sm">Nothing at the moment.</p>}
      {data && data.length > 0 && (
        <>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {data.map((memory) => (
              <li key={memory.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0 break-words">
                  <p className="text-[15px] font-semibold">{memory.words}</p>
                  <Origin memory={memory} list={list} />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Forget: ${memory.words}`}
                  className={`${linkBtn} min-h-11 shrink-0 px-2`}
                  onClick={() => void forget([memory], `Forgotten: ${memory.words}.`)}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
          {asking ? (
            <Confirm
              question="Forget everything?"
              action={busy ? "Forgetting…" : "Forget everything"}
              busy={busy}
              onConfirm={() => void forget(data, "Everything is forgotten.")}
              onCancel={() => setAsking(false)}
            >
              <p className="mt-1">
                All of the list above goes and cannot be brought back. Your conversations stay, but
                without these things in them. What you say from now on is remembered again.
              </p>
            </Confirm>
          ) : (
            <button
              type="button"
              className={`${btn} mt-4`}
              disabled={busy}
              onClick={() => setAsking(true)}
            >
              Forget everything
            </button>
          )}
        </>
      )}
    </>
  );
}
