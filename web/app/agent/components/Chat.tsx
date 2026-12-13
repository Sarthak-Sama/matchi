"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { ChatErrorInfo } from "../lib/errors";
import type { ChatMessage, ChatStatus, TimelineItem } from "../lib/agentState";
import { hasBrief } from "../lib/derive";
import type { AgentStateView, Evidence } from "../lib/types";
import type { ChatTurn } from "../lib/useChatTurn";
import { replyStatesFor, type ReplyState } from "../lib/replyState";
import { useStickyScroll } from "../lib/useStickyScroll";
import { Composer } from "./Composer";
import { ExplanationBody } from "./ExplanationTurn";
import { GroundingNote, GuideTurn } from "./GuideTurn";
import { GuideReply } from "./GuideReply";
import { StreamingIndicator } from "./StreamingIndicator";
import { Welcome } from "./Welcome";
import { btn } from "./ui";

function TimelineEntry({
  item,
  replyState,
  disabled,
  onChoose,
}: {
  item: TimelineItem;
  replyState: ReplyState | undefined;
  disabled: boolean;
  onChoose: (text: string) => void;
}) {
  const reduced = useReducedMotion();
  if (item.kind === "receipt")
    return <p className="border-l border-line pl-3 text-xs text-ink-muted">✓ {item.label}</p>;
  if (item.kind === "explanation")
    return (
      <GuideTurn>
        <ExplanationBody ex={item.explanation} names={item.names} />
      </GuideTurn>
    );
  const message: ChatMessage = item.message;
  const isUser = message.role === "user";
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.24, ease: [0.22, 0.61, 0.36, 1] }}
      className={
        isUser
          ? "ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-sage px-4 py-3 text-[14.5px] leading-relaxed"
          : ""
      }
    >
      {isUser ? (
        <p className="whitespace-pre-wrap">{message.text}</p>
      ) : (
        <GuideTurn>
          <GuideReply
            text={message.text}
            choices={message.choices}
            selected={replyState?.selected}
            inactive={replyState?.inactive}
            hasInlineQuestion={replyState?.hasInlineQuestion}
            onChoose={onChoose}
            disabled={disabled}
          />
          {message.grounding && <GroundingNote pass={message.grounding.pass} />}
        </GuideTurn>
      )}
    </motion.div>
  );
}

function useCountdown(seconds: number | undefined): number {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    setLeft(seconds ?? 0);
    if (!seconds) return;
    const timer = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(timer);
  }, [seconds]);
  return left;
}

function ChatErrorNotice({
  error,
  disabled,
  onResend,
  onNewChat,
}: {
  error: ChatErrorInfo;
  disabled: boolean;
  onResend: () => void;
  onNewChat: () => void;
}) {
  const left = useCountdown(error.waitSeconds);
  return (
    <div role="alert" className="border-l-2 border-brick pl-3 text-sm">
      <p>{error.message}</p>
      {error.action === "resend" && (
        <button className={`${btn} mt-2`} disabled={disabled || left > 0} onClick={onResend}>
          {left > 0 ? `Resend in ${left} s` : "Resend"}
        </button>
      )}
      {error.action === "new_chat" && (
        <button className={`${btn} mt-2`} disabled={disabled} onClick={onNewChat}>
          Continue in a new chat (keeps your brief)
        </button>
      )}
    </div>
  );
}

export function Chat({
  sessionId,
  view,
  timeline,
  messages,
  chatStatus,
  chatError,
  busy,
  turn,
  onAddEvidence,
  onRetryChat,
  onContinueInNewChat,
  onDetails,
  children,
  mobileShortlist,
  mobileSummary,
}: {
  sessionId: string | null;
  view: AgentStateView | null;
  timeline: TimelineItem[];
  messages: ChatMessage[];
  chatStatus: ChatStatus;
  chatError: ChatErrorInfo | null;
  busy: boolean;
  turn: ChatTurn;
  onAddEvidence: (items: Evidence[]) => Promise<boolean>;
  onRetryChat: () => void;
  onContinueInNewChat: () => Promise<void>;
  onDetails: () => void;
  children?: ReactNode;
  mobileShortlist?: ReactNode;
  /** Top of the shortlist for phones, shown under the latest reply. */
  mobileSummary?: ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const wasStreaming = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recommendation = view?.recommendation;

  // Only errors that make chat unusable (no model, daily limit) turn it off.
  const chatOff = chatStatus === "off";
  const disabled = !sessionId || turn.streaming || busy || chatOff;
  const fresh = messages.length === 0 && !hasBrief(view?.profile);
  const scroll = useStickyScroll(timeline, recommendation, chatError, fresh);
  const replyStates = useMemo(() => replyStatesFor(messages, view), [messages, view]);
  const lastGuideText = messages.filter((m) => m.role === "assistant").at(-1)?.text ?? "";

  useEffect(() => {
    // Screen readers hear one finished reply, not every streamed fragment of the log.
    if (wasStreaming.current && !turn.streaming) setAnnouncement(lastGuideText);
    wasStreaming.current = turn.streaming;
  }, [turn.streaming, lastGuideText]);

  function send(text: string) {
    if (disabled || !text.trim()) return;
    scroll.pinToBottom();
    void turn.sendMessage(text);
  }

  function submitDraft() {
    if (disabled || !draft.trim()) return;
    setDraft("");
    send(draft);
  }

  function fillDraft(text: string) {
    setDraft(text);
    const input = inputRef.current;
    input?.focus();
    // The caret goes after the starter once React has put the text in the box.
    requestAnimationFrame(() => input?.setSelectionRange(text.length, text.length));
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="sr-only">Conversation</h2>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div
        ref={scroll.logRef}
        onScroll={scroll.onScroll}
        data-testid="chat-log"
        aria-label="Conversation messages"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-8"
      >
        <div
          className={`mx-auto flex min-h-full max-w-[68ch] flex-col gap-7 py-7 sm:py-10 ${fresh ? "justify-center" : ""}`}
        >
          {!sessionId && (
            <div role="status" aria-label="Connecting to Matchi Agent" className="space-y-5">
              <div className="skeleton h-9 w-3/4" />
              <div className="skeleton h-16 w-full" />
              <div className="skeleton h-20 w-full" />
            </div>
          )}
          {sessionId && fresh && (
            <Welcome
              disabled={disabled}
              chatOff={chatOff}
              onStarter={fillDraft}
              onDetails={onDetails}
            />
          )}
          {timeline.map((item) => (
            <TimelineEntry
              key={item.seq}
              item={item}
              replyState={item.kind === "message" ? replyStates.get(item.message.id) : undefined}
              disabled={disabled}
              onChoose={send}
            />
          ))}
          {!turn.streaming && mobileSummary}
          {children}
          {turn.streaming && <StreamingIndicator step={turn.step} onStop={turn.stop} />}
          {chatError && !chatOff && (
            <ChatErrorNotice
              error={chatError}
              disabled={disabled}
              onResend={() => {
                scroll.pinToBottom();
                void turn.resend();
              }}
              onNewChat={() => void onContinueInNewChat()}
            />
          )}
        </div>
      </div>
      {scroll.newReply && (
        <button className={`${btn} mx-auto mb-2`} onClick={scroll.scrollToBottom}>
          ↓ New reply
        </button>
      )}
      <div className="shrink-0 border-t border-line bg-paper px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8">
        <div className="mx-auto max-w-[68ch]">
          {mobileShortlist}
          <Composer
            draft={draft}
            onDraftChange={setDraft}
            inputRef={inputRef}
            onSubmit={submitDraft}
            disabled={disabled}
            connecting={!sessionId}
            streaming={turn.streaming}
            showAdjustments={hasBrief(view?.profile) && !!recommendation?.shortlist.length}
            onAdjust={(evidence) => void onAddEvidence([evidence])}
            chatOff={chatOff}
            chatOffMessage={chatError?.message}
            onDetails={onDetails}
            onRetryChat={onRetryChat}
          />
        </div>
      </div>
    </div>
  );
}
