"use client";
import { useEffect, useRef, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { cheaper, closer, quieter } from "../lib/evidence";
import type { Evidence } from "../lib/types";
import { btn, btnPrimary, linkBtn } from "./ui";

const QUICK_ADJUSTMENTS: { label: string; make: () => Evidence }[] = [
  { label: "Quieter", make: quieter },
  { label: "Cheaper", make: cheaper },
  { label: "Closer to work", make: closer },
];

function placeholderFor(connecting: boolean, streaming: boolean): string {
  if (connecting) return "Connecting…";
  if (streaming) return "Matchi Agent is answering…";
  return "Tell Matchi…";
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
    <div className="py-2 text-sm">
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
    <div className="mb-3 flex gap-2 overflow-x-auto sm:flex-wrap">
      {QUICK_ADJUSTMENTS.map(({ label, make }) => (
        <button
          key={label}
          className={`${btn} shrink-0 bg-transparent`}
          disabled={disabled}
          onClick={() => onAdjust(make())}
        >
          {label}
        </button>
      ))}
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
    if (wasStreaming.current && !streaming && !document.querySelector("dialog[open]")) {
      inputRef.current?.focus();
    }
    wasStreaming.current = streaming;
  }, [streaming, inputRef]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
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
}) {
  useComposerEffects(inputRef, draft, streaming);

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
      <form onSubmit={submit} className="flex items-end gap-2">
        <label htmlFor="agent-message" className="sr-only">
          Message to Matchi Agent
        </label>
        <textarea
          ref={inputRef}
          id="agent-message"
          rows={1}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={submitOnPlainEnter}
          disabled={disabled}
          placeholder={placeholderFor(connecting, streaming)}
          className="field-control rounded-3xl max-h-[132px] min-h-12 min-w-0 flex-1 resize-none px-5 py-3 text-base leading-[22px] disabled:opacity-60 sm:text-sm"
        />
        <button
          type="submit"
          className={`${btnPrimary} size-12 shrink-0 p-0 text-xl`}
          aria-label="Send message"
          disabled={disabled || !draft.trim()}
        >
          <span aria-hidden="true">↑</span>
        </button>
      </form>
    </>
  );
}
