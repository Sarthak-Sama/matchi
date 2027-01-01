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
import type { PictureActions, PictureStep } from "../lib/useHomes";
import { cheaper, closer, quieter } from "../lib/evidence";
import { looksLikeListing } from "../lib/readPaste";
import type { Evidence } from "../lib/types";
import { useAccount } from "./account/AccountProvider";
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
  onPicture,
}: {
  disabled: boolean;
  onAdjust: (evidence: Evidence) => void;
  onPicture: ((file: File) => void) | null;
}) {
  return (
    <div className="mb-2 flex gap-1 sm:gap-3">
      {QUICK_ADJUSTMENTS.map(({ label, make, icon }) => (
        <button
          key={label}
          className="flex min-h-11 flex-auto items-center justify-center gap-1 rounded-xl text-xs font-medium transition-colors hover:bg-sage motion-safe:active:scale-95 sm:flex-none sm:gap-2 sm:px-3 sm:text-sm"
          disabled={disabled}
          onClick={() => onAdjust(make())}
        >
          <Glyph name={icon} className="size-4 shrink-0 text-moss" /> {label}
        </button>
      ))}
      {onPicture && <PictureButton disabled={disabled} onPicture={onPicture} />}
    </div>
  );
}

const PICTURE_TYPES = "image/jpeg,image/png,image/webp";

function PictureButton({
  disabled,
  onPicture,
}: {
  disabled: boolean;
  onPicture: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        title="Add a photo of a room you like"
        aria-label="Add a photo of a room you like"
        className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl text-sm font-medium transition-colors hover:bg-sage motion-safe:active:scale-95 sm:px-3"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-4 shrink-0 text-moss max-sm:size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 5h16v14H4zm0 11 5-5 4 4 3-3 4 4M15 9h.01" />
        </svg>
        <span className="max-sm:hidden">Add a photo</span>
      </button>
      <input
        ref={input}
        type="file"
        accept={PICTURE_TYPES}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same file can then be chosen again.
          e.target.value = "";
          if (file) onPicture(file);
        }}
      />
    </>
  );
}

// A photo may be dropped anywhere on the page. Missing the box would otherwise open the file.
function usePictureDrop(isOn: boolean, onPicture: ((file: File) => void) | null): boolean {
  const [isOver, setIsOver] = useState(false);
  const latest = useRef(onPicture);
  useEffect(() => {
    latest.current = onPicture;
  }, [onPicture]);
  useEffect(() => {
    if (!isOn) return;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIsOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setIsOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIsOver(false);
      const file = e.dataTransfer?.files[0];
      if (file) latest.current?.(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      setIsOver(false);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [isOn]);
  return isOver;
}

function pictureLine(step: PictureStep, signedIn: boolean): string {
  switch (step.at) {
    case "chosen":
      return signedIn
        ? "I’ll learn the style of this room from it. Your account keeps this small copy until you remove it. The original, and where and when it was taken, stay on your device."
        : "I’ll learn the style of this room from it. I look at this small copy once and don’t keep it, only what it says about style. The original, and where and when it was taken, stay on your device.";
    case "sending":
    case "reading":
      return "Looking at your photo…";
    case "added":
      return step.kept
        ? "Your list now counts this photo. You can remove it under “What I think you like”."
        : "Your list now counts this photo, and I haven’t kept it. You can take it back under “What I think you like”.";
    case "failed":
      return step.message;
  }
}

function PictureNotice({
  step,
  disabled,
  pictures,
}: {
  step: PictureStep;
  disabled: boolean;
  pictures: PictureActions;
}) {
  const signedIn = useAccount().status === "signed_in";
  const isWorking = step.at === "sending" || step.at === "reading";
  return (
    <section
      aria-label="Your photo"
      className="mb-3 flex items-start gap-3 rounded-2xl border border-line bg-paper-soft p-3"
    >
      {step.at !== "failed" && (
        <img
          src={`data:image/jpeg;base64,${step.image}`}
          alt="The photo you chose"
          className="size-20 shrink-0 rounded-lg border border-line object-cover"
        />
      )}
      <div className="min-w-0 flex-1">
        <p role={step.at === "failed" ? "alert" : "status"} className="text-[13px] leading-snug">
          {pictureLine(step, signedIn)}
        </p>
        {!isWorking && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            {step.at === "chosen" && (
              <button
                type="button"
                autoFocus
                className={btnPrimary}
                disabled={disabled}
                onClick={() => void pictures.send()}
              >
                Use this photo
              </button>
            )}
            <button type="button" className={`${linkBtn} min-h-11`} onClick={pictures.close}>
              {step.at === "chosen" ? "Cancel" : "Close"}
            </button>
          </div>
        )}
      </div>
    </section>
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
  pictures,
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
  pictures?: PictureActions;
}) {
  useComposerEffects(inputRef, draft, streaming);
  const pictureStep = pictures?.step ?? null;
  const isSending = pictureStep?.at === "sending" || pictureStep?.at === "reading";
  const onPicture =
    pictures && !disabled && !isSending ? (file: File) => void pictures.choose(file) : null;
  const isPictureOver = usePictureDrop(pictures !== undefined, onPicture);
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
      {pictures && pictureStep && (
        <PictureNotice step={pictureStep} disabled={disabled} pictures={pictures} />
      )}
      {showAdjustments && (
        <QuickAdjustments
          disabled={disabled}
          onAdjust={onAdjust}
          onPicture={pictures ? (file) => onPicture?.(file) : null}
        />
      )}
      {page.offered && <PageOfferNotice onRead={page.readHomes} onPaste={page.pasteText} />}
      <form
        onSubmit={submit}
        className="relative max-sm:mr-[78px] sm:max-lg:mr-16 flex items-end gap-1 rounded-[2rem] bg-paper-soft p-2 shadow-[0_6px_24px_#102d4014] ring-1 ring-line-strong has-[textarea:focus-visible]:ring-moss motion-safe:transition-shadow"
      >
        {isPictureOver && onPicture && (
          <p className="absolute inset-0 z-10 grid place-items-center rounded-[2rem] border-2 border-dashed border-vermilion bg-paper-soft text-sm font-semibold">
            Drop a photo of a room you like
          </p>
        )}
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
