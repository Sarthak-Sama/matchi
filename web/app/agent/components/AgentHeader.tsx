"use client";
import { SkipLink } from "../../components/SkipLink";
import { Brand } from "../../components/Masthead";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SESSION_TTL_DAYS, WATCH_KEEP_DAYS } from "@tokyo/shared";
import { AccountLink } from "./account/AccountLink";
import { useAccount } from "./account/AccountProvider";
import { Glyph } from "./JourneyArt";
import { linkBtn } from "./ui";

const RETENTION_NOTE = `Chats are kept for ${SESSION_TTL_DAYS} days after your last message, or up to ${WATCH_KEEP_DAYS} days while I watch for homes, then deleted.`;
const ACCOUNT_NOTE = `What Matchi remembers from it stays in your account until you forget it there. Chats in your account are kept until you delete them, others for ${SESSION_TTL_DAYS} days after your last message.`;
/** The delete step carries a sentence to read, so it stays open longer than the start-over step. */
const CONFIRM_MS = { restart: 4000, delete: 10_000 };

function DeleteConfirm({
  busy,
  onDelete,
  onCancel,
}: {
  busy: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const signedIn = useAccount().status === "signed_in";
  return (
    <div role="group" aria-label="Delete this conversation" className="p-3 leading-relaxed">
      <p className="font-medium text-ink">Delete this conversation?</p>
      <p className="mt-1 text-ink-muted">
        It is removed from our server now and cannot be restored.{" "}
        {signedIn ? ACCOUNT_NOTE : RETENTION_NOTE}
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
  onDelete: () => void;
  onShare: () => void;
  onCopyShortlist: () => void;
}) {
  const [step, setStep] = useState<"restart" | "delete" | null>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const closeMenu = () => {
    if (menu.current) menu.current.open = false;
    setStep(null);
  };
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (
        menu.current?.open &&
        event.target instanceof Node &&
        !menu.current.contains(event.target)
      )
        closeMenu();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  useEffect(() => {
    if (!step) return;
    const t = setTimeout(() => setStep(null), CONFIRM_MS[step]);
    return () => clearTimeout(t);
  }, [step]);
  return (
    <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-line bg-paper/95 backdrop-blur-sm">
      <SkipLink />
      <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-2 px-3 sm:px-8">
        <div className="flex items-center gap-2">
          <Brand compact />
          <span className="text-lg font-semibold tracking-tight sm:border-l sm:border-line-strong sm:pl-3 sm:text-xl">
            Agent
          </span>
        </div>
        <div className="flex items-center gap-2 text-[13px] font-semibold sm:gap-5 sm:text-sm">
          <button
            aria-expanded={workingOpen}
            aria-haspopup="dialog"
            aria-label="Search controls"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full hover:bg-sage sm:px-3 sm:text-sm motion-safe:active:scale-95"
            onClick={onWorking}
          >
            <Glyph name="tune" />
            <span className="hidden sm:inline">Search controls</span>
          </button>
          <AccountLink className="hidden min-h-11 items-center rounded-full px-3 hover:bg-sage sm:inline-flex" />
          <button
            disabled={busy}
            className="min-h-11 rounded-full bg-ink px-4 text-paper hover:bg-moss disabled:opacity-60 sm:px-6"
            onClick={onShare}
          >
            Share
          </button>
          <details
            ref={menu}
            className="relative"
            onToggle={(e) => {
              if (!e.currentTarget.open) setStep(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                closeMenu();
                menu.current?.querySelector("summary")?.focus();
              }
            }}
          >
            <summary
              aria-label="Conversation options"
              className="grid size-11 cursor-pointer list-none place-items-center rounded-full hover:bg-sage [&::-webkit-details-marker]:hidden"
            >
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 22 22"
                fill="currentColor"
              >
                {[4, 11, 18].map((x) => (
                  <circle key={x} cx={x} cy="11" r="1.8" />
                ))}
              </svg>
            </summary>
            <div className="absolute top-full right-0 mt-1 grid w-[min(20rem,90vw)] origin-top-right rounded-2xl border border-line bg-paper-soft p-2 text-sm font-medium shadow-xl motion-safe:animate-[arrive_.18s_var(--ease-rail)]">
              {step === "delete" ? (
                <DeleteConfirm
                  busy={busy}
                  onDelete={() => {
                    closeMenu();
                    onDelete();
                  }}
                  onCancel={() => setStep(null)}
                />
              ) : step === "restart" ? (
                <div className="flex items-center justify-between gap-2 px-3">
                  <span>Start over?</span>
                  <button
                    disabled={busy}
                    className={`${linkBtn} min-h-11`}
                    onClick={() => {
                      closeMenu();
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
                <>
                  <AccountLink className="flex min-h-11 items-center rounded-xl px-3 hover:bg-sage sm:hidden" />
                  <Link
                    href="/saved"
                    className="flex min-h-11 items-center rounded-xl px-3 hover:bg-sage"
                  >
                    Saved homes
                  </Link>
                  <button
                    className="min-h-11 rounded-xl px-3 text-left hover:bg-sage"
                    onClick={() => {
                      onCopyShortlist();
                      closeMenu();
                    }}
                  >
                    Copy shortlist
                  </button>
                  <button
                    className="min-h-11 rounded-xl px-3 text-left hover:bg-sage"
                    disabled={busy}
                    onClick={() => setStep("restart")}
                  >
                    Start over
                  </button>
                  <button
                    className="min-h-11 rounded-xl px-3 text-left text-brick hover:bg-warning"
                    disabled={busy}
                    onClick={() => setStep("delete")}
                  >
                    Delete chat
                  </button>
                </>
              )}
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
