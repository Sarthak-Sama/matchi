"use client";
import { useMemo, useState } from "react";
import type { ShortlistItem } from "./lib/types";
import { presentReply } from "./lib/reply";
import { useAgent } from "./lib/useAgent";
import { useRankChanges } from "./lib/useRankChanges";
import { hasBrief } from "./lib/derive";
import { makeShareActions } from "./lib/shareActions";
import { useMediaQuery } from "./lib/useMediaQuery";
import { usePersistedFlag } from "./lib/usePersistedFlag";
import { useToasts } from "./lib/useToasts";
import { useViewportHeight } from "./lib/useViewportHeight";
import { AgentHeader } from "./components/AgentHeader";
import { AreaSheet } from "./components/AreaSheet";
import { Chat } from "./components/Chat";
import { DetailsSheet } from "./components/DetailsSheet";
import { QuestionTurn } from "./components/QuestionTurn";
import { Sheet } from "./components/Sheet";
import { ShortlistPane } from "./components/ShortlistPane";
import { ShortlistPill } from "./components/ShortlistPill";
import { Toasts } from "./components/Toasts";
import { WorkingDrawer } from "./components/WorkingDrawer";
import { btn } from "./components/ui";

const NO_ITEMS: ShortlistItem[] = [];

export default function AgentPage() {
  const toasts = useToasts();
  const agent = useAgent((text, options) =>
    toasts.show(text, { ...options, notice: !options?.undo }),
  );
  const viewportHeight = useViewportHeight();
  const mobile = useMediaQuery("(max-width: 1023px)");
  const [workingOpen, setWorkingOpen] = usePersistedFlag("matchi.agent.working");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [area, setArea] = useState<ShortlistItem | null>(null);
  const [shortlistOpen, setShortlistOpen] = useState(false);

  const shortlistItems = agent.view?.recommendation?.shortlist ?? NO_ITEMS;
  const ranks = useRankChanges(shortlistItems);
  const { share, copyShortlist } = makeShareActions(agent.shareLink, shortlistItems, toasts.show);

  const lastMessage = agent.messages.at(-1);
  const replyHasChoices = useMemo(
    () =>
      lastMessage?.role === "assistant" &&
      presentReply(lastMessage.text, lastMessage.choices).choices.length > 0,
    [lastMessage],
  );

  function restart() {
    setArea(null);
    setDetailsOpen(false);
    setShortlistOpen(false);
    toasts.clearLocal();
    void agent.startSession();
  }

  const shortlist = (
    <ShortlistPane
      view={agent.view}
      sessionId={agent.sessionId}
      pinned={agent.pinned}
      hiddenIds={agent.hiddenIds}
      engineBusy={agent.busy}
      streaming={agent.streaming}
      actions={agent}
      deltas={ranks.deltas}
      summary={ranks.summary}
      onDetails={() => setDetailsOpen(true)}
      onArea={(id) => setArea(shortlistItems.find((s) => s.localityId === id) ?? null)}
    />
  );
  const pill = (
    <ShortlistPill
      count={hasBrief(agent.view?.profile) ? shortlistItems.length : 0}
      newTop={ranks.newTop}
      onOpen={() => setShortlistOpen(true)}
    />
  );

  return (
    <div
      className="relative flex h-dvh flex-col overflow-hidden"
      style={{ height: viewportHeight }}
    >
      <AgentHeader
        busy={agent.busy || agent.streaming}
        workingOpen={workingOpen}
        onWorking={() => setWorkingOpen(!workingOpen)}
        onRestart={restart}
        onShare={() => void share()}
        onCopyShortlist={copyShortlist}
      />
      <main className="mx-auto grid min-h-0 w-full max-w-[1360px] flex-1 grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <h1 className="sr-only">Matchi guide</h1>
        <section aria-label="Conversation" className="min-h-0">
          {agent.sessionError ? (
            <div role="alert" className="p-5 sm:p-8">
              <h2 className="font-serif text-3xl">I couldn’t reach the guide.</h2>
              <p className="my-4 text-sm text-ink-muted">{agent.sessionError}</p>
              <button className={btn} onClick={() => void agent.startSession()}>
                Try again
              </button>
            </div>
          ) : (
            <Chat
              key={agent.sessionId}
              agent={agent}
              onDetails={() => setDetailsOpen(true)}
              mobileShortlist={pill}
            >
              <QuestionTurn
                agent={agent}
                onDetails={() => setDetailsOpen(true)}
                hideAreaChoices={replyHasChoices}
              />
            </Chat>
          )}
        </section>
        <section
          aria-label="Your shortlist"
          className={`hidden min-h-0 overflow-y-auto overscroll-contain border-l border-line p-5 sm:p-8 lg:block ${agent.sessionError ? "opacity-40" : ""}`}
        >
          {!mobile && shortlist}
        </section>
      </main>
      <Sheet
        open={mobile && shortlistOpen}
        onClose={() => setShortlistOpen(false)}
        title="Your shortlist"
        shortlist
      >
        {mobile && shortlist}
      </Sheet>
      <DetailsSheet
        key={agent.sessionId}
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        profile={agent.view?.profile}
        profileResult={agent.profileResult}
        disabled={agent.busy || agent.streaming || !agent.sessionId}
        onSave={agent.saveProfile}
        onSaved={(result) => {
          setDetailsOpen(false);
          toasts.show(`${result.feasibleCount} areas fit your limits.`);
        }}
      />
      <AreaSheet
        key={`${agent.sessionId}-${area?.localityId}`}
        agent={agent}
        item={area}
        onClose={() => setArea(null)}
      />
      <WorkingDrawer agent={agent} open={workingOpen} onClose={() => setWorkingOpen(false)} />
      <Toasts toasts={toasts.toasts} dismiss={toasts.dismiss} />
    </div>
  );
}
