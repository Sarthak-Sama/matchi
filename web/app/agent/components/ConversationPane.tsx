import type { ReactNode } from "react";
import type { Agent } from "../lib/useAgent";
import { Chat } from "./Chat";
import { QuestionTurn } from "./QuestionTurn";
import { btn } from "./ui";

function SessionFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="p-5 sm:p-8">
      <h2 className="font-serif text-3xl">Matchi Agent couldn’t connect.</h2>
      <p className="my-4 text-sm text-ink-muted">{message}</p>
      <button className={btn} onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function ConversationPane({
  agent,
  replyHasChoices,
  mobileShortlist,
  mobileSummary,
  onDetails,
}: {
  agent: Agent;
  replyHasChoices: boolean;
  mobileShortlist: ReactNode;
  mobileSummary: ReactNode;
  onDetails: () => void;
}) {
  if (agent.sessionError)
    return (
      <SessionFailure message={agent.sessionError} onRetry={() => void agent.startSession()} />
    );
  return (
    <Chat
      key={agent.sessionId}
      sessionId={agent.sessionId}
      view={agent.view}
      timeline={agent.timeline}
      messages={agent.messages}
      chatStatus={agent.chatStatus}
      chatError={agent.chatError}
      busy={agent.busy}
      turn={agent.chat}
      onAddEvidence={async (items) => {
        const accepted = await agent.addEvidence(items);
        if (accepted && items[0]?.quote)
          agent.addReceipt(`Added “${items[0].quote}” to your brief`);
        return accepted;
      }}
      onRetryChat={agent.retryChat}
      onContinueInNewChat={agent.continueInNewChat}
      onDetails={onDetails}
      onReadPage={
        agent.view?.mode === "homes" ? (html) => void agent.homes.readPage(html) : undefined
      }
      pictures={agent.view?.mode === "homes" && agent.view.homes ? agent.homes.pictures : undefined}
      mobileShortlist={mobileShortlist}
      mobileSummary={mobileSummary}
    >
      <QuestionTurn
        sessionId={agent.sessionId}
        view={agent.view}
        busy={agent.busy}
        streaming={agent.chat.streaming}
        chatStatus={agent.chatStatus}
        onSaveProfile={agent.saveProfile}
        onAddEvidence={agent.addEvidence}
        onResolveConflict={agent.resolveConflict}
        onReceipt={agent.addReceipt}
        onDetails={onDetails}
        homes={agent.homes}
        hideAreaChoices={replyHasChoices}
      />
    </Chat>
  );
}
