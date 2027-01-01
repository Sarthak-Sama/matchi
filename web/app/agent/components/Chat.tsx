"use client";
import { PendingBrief } from "../../components/ExperienceFrame";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { ChatErrorInfo } from "../lib/errors";
import type { ChatMessage, ChatStatus, TimelineItem } from "../lib/agentState";
import { hasBrief } from "../lib/derive";
import { spokenText } from "../lib/markdown";
import type { AgentStateView, Evidence } from "../lib/types";
import type { PictureActions } from "../lib/useHomes";
import type { ChatTurn } from "../lib/useChatTurn";
import { replyStatesFor, type ReplyState } from "../lib/replyState";
import { useStickyScroll } from "../lib/useStickyScroll";
import { DayTrip } from "./DayTrip";
import { SearchTicket } from "./SearchTicket";
import { Composer } from "./Composer";
import { ExplanationBody } from "./ExplanationTurn";
import { GroundingNote, GuideTurn } from "./GuideTurn";
import { GuideReply } from "./GuideReply";
import { PicksMoved } from "./homes/HomesNotice";
import { ExactFigures } from "./InlineNodes";
import { StreamingIndicator } from "./StreamingIndicator";
import { Welcome } from "./Welcome";
import { btn } from "./ui";

type StickyScroll = ReturnType<typeof useStickyScroll>;

function MessageBody({
  message,
  replyState,
  disabled,
  onChoose,
}: {
  message: ChatMessage;
  replyState: ReplyState | undefined;
  disabled: boolean;
  onChoose: (text: string) => void;
}) {
  if (message.role === "user") return <p className="whitespace-pre-wrap">{message.text}</p>;
  return (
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
  );
}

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
    return (
      <p className="ml-auto rounded-xl bg-sage px-4 py-2 text-sm font-medium text-moss">
        ✓ {item.label}
      </p>
    );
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
      data-reply={isUser ? undefined : message.id}
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.24, ease: [0.22, 0.61, 0.36, 1] }}
      className={
        isUser
          ? "ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-moss px-5 py-3 text-paper-soft wrap-anywhere text-[15px] leading-relaxed"
          : ""
      }
    >
      <MessageBody
        message={message}
        replyState={replyState}
        disabled={disabled}
        onChoose={onChoose}
      />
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

function ComposerDock({
  mobileShortlist,
  children,
}: {
  mobileShortlist: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="shrink-0 bg-paper px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8">
      <div className="mx-auto max-w-[68ch]">
        {mobileShortlist}
        {children}
      </div>
    </div>
  );
}

function ConnectingSkeleton() {
  return (
    <div role="status" aria-label="Connecting to Matchi Agent" className="space-y-5">
      <div className="skeleton h-9 w-3/4" />
      <div className="skeleton h-16 w-full" />
      <div className="skeleton h-20 w-full" />
    </div>
  );
}

function useFinishedReplyAnnouncement(streaming: boolean, messages: ChatMessage[]): string {
  const lastGuideText = messages.filter((m) => m.role === "assistant").at(-1)?.text ?? "";
  const [announcement, setAnnouncement] = useState("");
  const wasStreaming = useRef(false);

  useEffect(() => {
    if (wasStreaming.current && !streaming) setAnnouncement(spokenText(lastGuideText));
    wasStreaming.current = streaming;
  }, [streaming, lastGuideText]);

  return announcement;
}

function useChatDraft(disabled: boolean, scroll: StickyScroll, turn: ChatTurn) {
  const [draft, setDraft] = useState("");
  const pending = useContext(PendingBrief);
  useEffect(() => {
    if (disabled || !pending?.current) return;
    setDraft(pending.current);
    pending.current = "";
  }, [disabled, pending]);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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
    const next = draft.trim() ? draft.trimEnd() + "\n" + text : text;
    setDraft(next);
    const input = inputRef.current;
    input?.focus();
    const placeCaretAtEnd = () => input?.setSelectionRange(next.length, next.length);
    requestAnimationFrame(placeCaretAtEnd);
  }

  return { draft, setDraft, inputRef, send, submitDraft, fillDraft };
}

interface ChatLogProps {
  scroll: StickyScroll;
  fresh: boolean;
  sessionId: string | null;
  disabled: boolean;
  chatOff: boolean;
  chatError: ChatErrorInfo | null;
  timeline: TimelineItem[];
  replyStates: Map<number, ReplyState>;
  turn: ChatTurn;
  onStarter: (text: string) => void;
  onChoose: (text: string) => void;
  onDetails: () => void;
  onNewChat: () => void;
  mobileSummary: ReactNode;
  children: ReactNode;
}

function ChatLog({
  scroll,
  fresh,
  sessionId,
  disabled,
  chatOff,
  chatError,
  timeline,
  replyStates,
  turn,
  onStarter,
  onChoose,
  onDetails,
  onNewChat,
  mobileSummary,
  children,
}: ChatLogProps) {
  const last = timeline.at(-1);
  return (
    <div
      ref={scroll.logRef}
      onScroll={scroll.onScroll}
      data-testid="chat-log"
      aria-label="Conversation messages"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-8"
    >
      <div
        className={`mx-auto flex min-h-full max-w-[68ch] flex-col gap-5 py-5 sm:py-8 ${fresh ? "justify-center-safe" : ""}`}
      >
        {!sessionId && <ConnectingSkeleton />}
        {sessionId && fresh && (
          <Welcome
            disabled={disabled}
            chatOff={chatOff}
            onStarter={onStarter}
            onDetails={onDetails}
          />
        )}
        {timeline.map((item) => (
          <TimelineEntry
            key={item.seq}
            item={item}
            replyState={item.kind === "message" ? replyStates.get(item.message.id) : undefined}
            disabled={disabled}
            onChoose={onChoose}
          />
        ))}
        {!turn.streaming && mobileSummary}
        {children}
        {turn.streaming && (
          <StreamingIndicator
            showScene={last?.kind === "message" && last.message.role === "user"}
            step={turn.step}
            onStop={turn.stop}
          />
        )}
        {chatError && !chatOff && (
          <ChatErrorNotice
            error={chatError}
            disabled={disabled}
            onResend={() => {
              scroll.pinToBottom();
              void turn.resend();
            }}
            onNewChat={onNewChat}
          />
        )}
      </div>
    </div>
  );
}

interface ChatProps {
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
  onReadPage?: (html: string) => void;
  pictures?: PictureActions;
  children?: ReactNode;
  mobileShortlist?: ReactNode;
  mobileSummary?: ReactNode;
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
  onReadPage,
  pictures,
  children,
  mobileShortlist,
  mobileSummary,
}: ChatProps) {
  const homesMode = view?.mode === "homes";
  const recommendation = homesMode ? null : view?.recommendation;
  const openQuestion = homesMode
    ? view.homes?.recommendation.nextQuestion
    : recommendation?.nextQuestion && !recommendation.shouldStop;
  const briefed = hasBrief(view?.profile);
  const fresh = messages.length === 0 && !briefed;
  const scroll = useStickyScroll(
    timeline,
    homesMode ? view.homes : recommendation,
    chatError,
    fresh,
    turn.streaming,
  );
  const chatOff = chatStatus === "off";
  const disabled = !sessionId || turn.streaming || busy || chatOff;
  // An area question left over from before must not swallow the last line of a reply about homes.
  const replyStates = useMemo(
    () => replyStatesFor(messages, view && homesMode ? { ...view, recommendation: null } : view),
    [messages, view, homesMode],
  );
  const announcement = useFinishedReplyAnnouncement(turn.streaming, messages);
  const { draft, setDraft, inputRef, send, submitDraft, fillDraft } = useChatDraft(
    disabled,
    scroll,
    turn,
  );

  return (
    <ExactFigures value={homesMode}>
      <div className="flex h-full min-h-0 flex-col">
        <h2 className="sr-only">Conversation</h2>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <ChatLog
          scroll={scroll}
          fresh={fresh}
          sessionId={sessionId}
          disabled={disabled}
          chatOff={chatOff}
          chatError={chatError}
          timeline={timeline}
          replyStates={replyStates}
          turn={turn}
          onStarter={fillDraft}
          onChoose={send}
          onDetails={onDetails}
          onNewChat={() => void onContinueInNewChat()}
          mobileSummary={
            <>
              {homesMode && view.homes && <PicksMoved homes={view.homes} />}
              {!openQuestion && mobileSummary}
            </>
          }
        >
          {briefed && view && !turn.streaming && (
            <SearchTicket profile={view.profile} onDetails={onDetails} />
          )}
          {children}
          {!turn.streaming &&
            !chatOff &&
            recommendation?.shortlist[0] &&
            (recommendation.shouldStop || !recommendation.nextQuestion) && (
              <DayTrip
                area={recommendation.shortlist[0]}
                onDraft={fillDraft}
                disabled={disabled || !!draft.trim()}
              />
            )}
        </ChatLog>
        {scroll.newReply && (
          <button className={`${btn} mx-auto mb-2`} onClick={scroll.scrollToBottom}>
            ↓ New reply
          </button>
        )}
        <ComposerDock mobileShortlist={mobileShortlist}>
          <Composer
            draft={draft}
            onDraftChange={setDraft}
            onReadPage={onReadPage}
            pictures={pictures}
            inputRef={inputRef}
            onSubmit={submitDraft}
            disabled={disabled}
            connecting={!sessionId}
            streaming={turn.streaming}
            showAdjustments={
              briefed && !!(homesMode ? view.homes : recommendation?.shortlist.length)
            }
            onAdjust={(evidence) => {
              scroll.pinToBottom();
              void onAddEvidence([evidence]);
            }}
            chatOff={chatOff}
            chatOffMessage={chatError?.message}
            onDetails={onDetails}
            onRetryChat={onRetryChat}
          />
        </ComposerDock>
      </div>
    </ExactFigures>
  );
}
