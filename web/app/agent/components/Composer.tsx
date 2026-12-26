"use client";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { cheaper, closer, quieter } from "../lib/evidence";
import { looksLikeListing } from "../lib/readPaste";
import type { Evidence } from "../lib/types";
import { NearbyPicker } from "./NearbyPicker";
import { Glyph } from "./JourneyArt";
import { btnPrimary, linkBtn } from "./ui";

const QUICK_ADJUSTMENTS = [
  { label: "Quieter", icon: "calm", make: quieter },
  { label: "Cheaper", icon: "rent", make: cheaper },
  { label: "Closer to work", icon: "time", make: closer },
] as const;

function placeholderFor(connecting: boolean, streaming: boolean): string {
  if (connecting) return "Connecting…";
  if (streaming) return "Replying…";
  return "Message…";
}

function ChatOffNotice({
  message,
  onDetails,
  onRetry,
}: {
  message: string | undefined;
  onDetails: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="py-2 text-sm max-lg:pb-16">
      <p className="text-ink-muted">
        {message ??
          "Chat is unavailable right now. You can still set your details and answer Matchi Agent’s questions."}
      </p>
      <div className="mt-3 flex gap-3">
        <button className={btnPrimary} onClick={onDetails}>
          Enter details
        </button>
        <button className={linkBtn} onClick={onRetry}>
          Try chat again
        </button>
      </div>
    </div>
  );
}

function QuickAdjustments({
  disabled,
  onAdjust,
}: {
  disabled: boolean;
  onAdjust: (evidence: Evidence) => void;
}) {
  return (
    <div className="mb-2 flex gap-1 sm:gap-3">
      {QUICK_ADJUSTMENTS.map(({ label, make, icon }) => (
        <button
          key={label}
          className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl text-xs font-medium transition-colors hover:bg-sage motion-safe:active:scale-95 sm:flex-none sm:gap-2 sm:px-3 sm:text-sm"
          disabled={disabled}
          onClick={() => onAdjust(make())}
        >
          <Glyph name={icon} className="size-4 shrink-0 text-moss" /> {label}
        </button>
      ))}
    </div>
  );
}

interface PageOffer {
  html: string;
  text: string;
  // Where the text would have gone.
  start: number;
  end: number;
}

// A pasted listing page is offered as homes to read, not poured into the message.
function usePageOffer(
  draft: string,
  onDraftChange: (text: string) => void,
  inputRef: RefObject<HTMLTextAreaElement | null>,
  onReadPage: ((html: string) => void) | undefined,
) {
  const [offer, setOffer] = useState<PageOffer | null>(null);

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!onReadPage) return;
    const html = e.clipboardData.getData("text/html");
    if (!html || !looksLikeListing(html)) return;
    e.preventDefault();
    const { selectionStart: start, selectionEnd: end } = e.currentTarget;
    setOffer({ html, text: e.clipboardData.getData("text/plain"), start, end });
  }

  function close() {
    setOffer(null);
    inputRef.current?.focus();
  }

  return {
    offered: offer !== null,
    onPaste,
    readHomes() {
      if (offer) onReadPage?.(offer.html);
      close();
    },
    pasteText() {
      if (offer) onDraftChange(draft.slice(0, offer.start) + offer.text + draft.slice(offer.end));
      close();
    },
  };
}

function PageOfferNotice({ onRead, onPaste }: { onRead: () => void; onPaste: () => void }) {
  return (
    <div role="status" className="mb-2 flex flex-wrap items-center gap-3 text-sm">
      <p>That looks like a listing page.</p>
      <button type="button" className={btnPrimary} onClick={onRead}>
        Read the homes
      </button>
      <button type="button" className={linkBtn} onClick={onPaste}>
        Paste as text
      </button>
    </div>
  );
}

function submitOnPlainEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  const composing = e.nativeEvent.isComposing || e.keyCode === 229;
  if (e.key === "Enter" && !e.shiftKey && !composing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

function useComposerEffects(
  inputRef: RefObject<HTMLTextAreaElement | null>,
  draft: string,
  streaming: boolean,
) {
  const wasStreaming = useRef(false);

  useEffect(() => {
    if (
      wasStreaming.current &&
      !streaming &&
      matchMedia("(pointer:fine)").matches &&
      document.activeElement === document.body &&
      !document.querySelector("dialog[open]")
    ) {
      inputRef.current?.focus();
    }
    wasStreaming.current = streaming;
  }, [streaming, inputRef]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "44px";
    input.style.height = `${draft ? Math.min(input.scrollHeight, 132) : 44}px`;
  }, [draft, inputRef]);
}

export function Composer({
  draft,
  onDraftChange,
  inputRef,
  onSubmit,
  disabled,
  connecting,
  streaming,
  showAdjustments,
  onAdjust,
  chatOff,
  chatOffMessage,
  onDetails,
  onRetryChat,
  onReadPage,
}: {
  draft: string;
  onDraftChange: (text: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit: () => void;
  disabled: boolean;
  connecting: boolean;
  streaming: boolean;
  showAdjustments: boolean;
  onAdjust: (evidence: Evidence) => void;
  chatOff: boolean;
  chatOffMessage: string | undefined;
  onDetails: () => void;
  onRetryChat: () => void;
  onReadPage?: (html: string) => void;
}) {
  useComposerEffects(inputRef, draft, streaming);
  const page = usePageOffer(draft, onDraftChange, inputRef, onReadPage);

  if (chatOff) {
    return <ChatOffNotice message={chatOffMessage} onDetails={onDetails} onRetry={onRetryChat} />;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit();
  }

  return (
    <>
      {showAdjustments && <QuickAdjustments disabled={disabled} onAdjust={onAdjust} />}
      {page.offered && <PageOfferNotice onRead={page.readHomes} onPaste={page.pasteText} />}
      <form
        onSubmit={submit}
        className="relative max-sm:mr-[78px] sm:max-lg:mr-16 flex items-end gap-1 rounded-[2rem] bg-paper-soft p-2 shadow-[0_6px_24px_#102d4014] ring-1 ring-line-strong has-[textarea:focus-visible]:ring-moss motion-safe:transition-shadow"
      >
        {!disabled && (
          <NearbyPicker
            onPick={(sentence) => {
              onDraftChange(draft.trim() ? draft.trimEnd() + "\n" + sentence : sentence);
              inputRef.current?.focus();
            }}
          />
        )}
        <label
          htmlFor="agent-message"
          className={
            draft
              ? "absolute -top-2.5 left-6 rounded-md bg-paper-soft px-1 text-xs font-medium text-moss"
              : "sr-only"
          }
        >
          Message Matchi
        </label>
        <textarea
          ref={inputRef}
          id="agent-message"
          aria-label="Message to Matchi Agent"
          rows={1}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={submitOnPlainEnter}
          onPaste={page.onPaste}
          disabled={disabled}
          placeholder={placeholderFor(connecting, streaming)}
          className="max-h-[132px] min-h-11 min-w-0 flex-1 resize-none px-1 py-2.5 text-base leading-6 placeholder:text-stone rounded-xl focus-visible:outline-2 focus-visible:outline-moss focus-visible:outline-offset-1"
        />
        <button
          type="submit"
          className="grid size-11 shrink-0 place-items-center rounded-full bg-vermilion-deep text-paper-soft transition-[background-color,transform] duration-150 enabled:hover:bg-moss motion-safe:enabled:active:scale-95 disabled:bg-sage disabled:text-stone"
          aria-label="Send message"
          disabled={disabled || !draft.trim()}
        >
          <Glyph name="send" className="size-6" />
        </button>
      </form>
    </>
  );
}
