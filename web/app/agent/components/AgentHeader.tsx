"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SESSION_TTL_DAYS } from "@tokyo/shared";
import { linkBtn } from "./ui";

const RETENTION_NOTE = `Chats are kept for ${SESSION_TTL_DAYS} days after your last message, then deleted.`;
/** The delete step carries a sentence to read, so it stays open longer than the start-over step. */
const CONFIRM_MS = { restart: 4000, delete: 10_000 };
const headerButton = `${linkBtn} min-h-11 text-xs sm:text-[12.5px]`;
const hiddenWhileConfirming = "hidden sm:inline-flex";

function DeleteConfirm({
  busy,
  onDelete,
  onCancel,
}: {
  busy: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="group"
      aria-label="Delete this conversation"
      className="absolute right-5 top-full mt-1 w-[min(22rem,calc(100vw-2.5rem))] border border-line-strong bg-paper p-4 text-xs sm:right-8"
    >
      <p className="font-medium text-ink">Delete this conversation?</p>
      <p className="mt-1 text-ink-muted">
        It is removed from our server now and cannot be restored. {RETENTION_NOTE}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <button disabled={busy} className={`${linkBtn} min-h-11`} onClick={onDelete}>
          Delete this conversation
        </button>
        <button className={`${linkBtn} min-h-11`} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function AgentHeader({
  busy,
  workingOpen,
  onWorking,
  onRestart,
  onDelete,
  onShare,
  onCopyShortlist,
}: {
  busy: boolean;
  workingOpen: boolean;
  onWorking: () => void;
  onRestart: () => void;
  /** Deletes this conversation on the server, then starts over. */
  onDelete: () => void;
  /** Copies a link to a private copy of this session. */
  onShare: () => void;
  onCopyShortlist: () => void;
}) {
  const [step, setStep] = useState<"restart" | "delete" | null>(null);
  const confirm = step === "restart";
  useEffect(() => {
    if (!step) return;
    const t = setTimeout(() => setStep(null), CONFIRM_MS[step]);
    return () => clearTimeout(t);
  }, [step]);
  function toggleDelete() {
    setStep(step === "delete" ? null : "delete");
  }
  return (
    <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-line bg-paper/95 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-2 px-5 sm:px-8">
        <div className="flex items-center gap-3">
          <Link href="/" aria-label="Matchi home" className="flex min-h-11 items-center gap-2">
            <Image src="/matchi-logo.png" alt="" width={28} height={28} />
            <span className="font-serif text-lg font-semibold">Matchi</span>
            <span lang="ja" className="hidden text-vermilion-deep sm:inline">
              街
            </span>
          </Link>
          <span className="label-utility hidden border-l border-line pl-3 sm:block">Guide</span>
        </div>
        <div className="flex items-center gap-2 sm:gap-5">
          <button
            aria-pressed={workingOpen}
            className={`${headerButton} ${confirm ? hiddenWhileConfirming : ""}`}
            onClick={onWorking}
          >
            Show the working
          </button>
          <button
            disabled={busy}
            className={`${headerButton} ${confirm ? hiddenWhileConfirming : ""}`}
            onClick={onShare}
          >
            Share
          </button>
          <button
            className={`${linkBtn} hidden min-h-11 text-[12.5px] sm:inline-flex`}
            onClick={onCopyShortlist}
          >
            Copy shortlist
          </button>
          {confirm ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-xs text-ink-muted">Start over?</span>
              <button
                disabled={busy}
                className={`${linkBtn} min-h-11`}
                onClick={() => {
                  setStep(null);
                  onRestart();
                }}
              >
                Yes
              </button>
              <button className={`${linkBtn} min-h-11`} onClick={() => setStep(null)}>
                Cancel
              </button>
            </div>
          ) : (
            <button disabled={busy} className={headerButton} onClick={() => setStep("restart")}>
              Start over
            </button>
          )}
          <button
            disabled={busy}
            aria-expanded={step === "delete"}
            className={`${headerButton} ${confirm ? hiddenWhileConfirming : ""}`}
            onClick={toggleDelete}
          >
            Delete chat
          </button>
        </div>
      </div>
      {step === "delete" && (
        <DeleteConfirm
          busy={busy}
          onDelete={() => {
            setStep(null);
            onDelete();
          }}
          onCancel={() => setStep(null)}
        />
      )}
    </header>
  );
}
