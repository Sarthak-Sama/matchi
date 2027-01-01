"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ShortlistItem } from "./lib/types";
import { presentReply } from "./lib/reply";
import { homesApi } from "./lib/client";
import { messageOf } from "./lib/errors";
import { useAgent, type Agent } from "./lib/useAgent";
import { useRankChanges } from "./lib/useRankChanges";
import { hasBrief } from "./lib/derive";
import { makeShareActions } from "./lib/shareActions";
import { useMediaQuery } from "./lib/useMediaQuery";
import { usePersistedFlag } from "./lib/usePersistedFlag";
import { useToasts } from "./lib/useToasts";
import { useViewportHeight } from "./lib/useViewportHeight";
import { AgentHeader } from "./components/AgentHeader";
import { AgentOverlays } from "./components/AgentOverlays";
import { ChatShortlistCard } from "./components/ChatShortlistCard";
import { ConversationPane } from "./components/ConversationPane";
import { HomeSheet, type OpenHome } from "./components/homes/HomeSheet";
import { WatchesProvider } from "./components/homes/WatchButton";
import { HomesSummary } from "./components/homes/HomesSummary";
import { Sheet } from "./components/Sheet";
import { ShortlistPane, type ShortlistTab } from "./components/ShortlistPane";
import { ShortlistPill } from "./components/ShortlistPill";
import { Toasts } from "./components/Toasts";

const NO_ITEMS: ShortlistItem[] = [];

function useReplyHasChoices(messages: Agent["messages"]): boolean {
  const lastMessage = messages.at(-1);
  return useMemo(
    () =>
      lastMessage?.role === "assistant" &&
      presentReply(lastMessage.text, lastMessage.choices).choices.length > 0,
    [lastMessage],
  );
}

function AgentShortlist({
  agent,
  ranks,
  tab,
  onTab,
  onDetails,
  onArea,
  onHome,
  onHomeToAsk,
  onAsk,
}: {
  agent: Agent;
  ranks: ReturnType<typeof useRankChanges>;
  tab: ShortlistTab | null;
  onTab: (tab: ShortlistTab) => void;
  onDetails: () => void;
  onArea: (localityId: string) => void;
  onHome: (open: OpenHome) => void;
  onHomeToAsk: (houseId: string) => void;
  onAsk: (text: string) => void;
}) {
  const canAsk = agent.chatStatus !== "off" && !agent.busy && !agent.chat.streaming;
  return (
    <ShortlistPane
      view={agent.view}
      sessionId={agent.sessionId}
      pinned={agent.pinned}
      hiddenIds={agent.hiddenIds}
      engineBusy={agent.busy}
      streaming={agent.chat.streaming}
      actions={{
        onFeedback: agent.giveFeedback,
        onUnhide: agent.unhide,
        onSaveProfile: agent.saveProfile,
        onRemoveEvidence: agent.removeEvidence,
        onSetStrength: agent.setEvidenceStrength,
      }}
      deltas={ranks.deltas}
      summary={ranks.summary}
      onDetails={onDetails}
      onArea={onArea}
      tab={tab}
      onTab={onTab}
      homes={{
        actions: agent.homes,
        orderChanged: agent.homesOrderChanged,
        step: agent.chat.step,
        onOpen: onHome,
        onOpenToAsk: onHomeToAsk,
        onAsk: canAsk ? onAsk : null,
      }}
    />
  );
}

function AgentMain({
  agent,
  replyHasChoices,
  mobileShortlist,
  mobileSummary,
  onDetails,
  shortlist,
}: {
  agent: Agent;
  replyHasChoices: boolean;
  mobileShortlist: ReactNode;
  mobileSummary: ReactNode;
  onDetails: () => void;
  shortlist: ReactNode;
}) {
  return (
    <main
      id="main"
      className="mx-auto grid min-h-0 w-full max-w-[1360px] flex-1 grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
    >
      <h1 className="sr-only">Matchi Agent</h1>
      <section aria-label="Conversation" className="min-h-0">
        <ConversationPane
          agent={agent}
          replyHasChoices={replyHasChoices}
          mobileShortlist={mobileShortlist}
          mobileSummary={mobileSummary}
          onDetails={onDetails}
        />
      </section>
      <section
        aria-label="Your shortlist"
        className="hidden min-h-0 overflow-y-auto overscroll-contain border-l border-line bg-sage/35 p-5 sm:p-8 lg:block lg:pb-28"
      >
        {agent.sessionError ? (
          <p className="text-sm text-ink-muted">
            Your shortlist will appear here when you reconnect.
          </p>
        ) : (
          shortlist
        )}
      </section>
    </main>
  );
}

function useOverlays(agent: Agent, toasts: ReturnType<typeof useToasts>) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [area, setArea] = useState<ShortlistItem | null>(null);
  const [home, setHome] = useState<OpenHome | null>(null);
  const [shortlistOpen, setShortlistOpen] = useState(false);

  function restart() {
    setArea(null);
    setHome(null);
    setDetailsOpen(false);
    setShortlistOpen(false);
    toasts.clearLocal();
    void agent.startSession();
  }

  return {
    detailsOpen,
    setDetailsOpen,
    area,
    setArea,
    home,
    setHome,
    shortlistOpen,
    setShortlistOpen,
    restart,
  };
}

const ASK_PARAM = "ask";

// Opens one home at its message, from the news of a watch or from an address with ?ask=<home>.
function useHomeToAsk(agent: Agent, open: (home: OpenHome) => void, say: (text: string) => void) {
  const { sessionId } = agent;
  const openToAsk = async (houseId: string) => {
    if (!sessionId) return;
    try {
      const { card, ranked } = await homesApi.detail(sessionId, houseId);
      if (ranked) open({ card, home: ranked, toAsk: true });
      else
        say(
          `${card.name} doesn’t fit this search any more. Its message is on your saved homes page if you saved it.`,
        );
    } catch (err) {
      say(messageOf(err));
    }
  };
  const isReady = agent.view !== null;
  useEffect(() => {
    const url = new URL(window.location.href);
    const asked = url.searchParams.get(ASK_PARAM);
    if (!isReady || !asked) return;
    url.searchParams.delete(ASK_PARAM);
    window.history.replaceState(window.history.state, "", url);
    void openToAsk(asked);
    // Once, when the conversation has loaded.
  }, [isReady]);
  return openToAsk;
}

// The pane follows the search when it moves from areas to homes, and the person's choice after that.
function useShortlistTab(agent: Agent) {
  const mode = agent.view?.mode ?? "areas";
  const [tab, setTab] = useState<ShortlistTab>(mode);
  useEffect(() => setTab(mode), [mode, agent.sessionId]);
  const available = mode === "homes" || !!agent.view?.homes;
  return { tab: available ? tab : null, setTab };
}

export default function AgentPage() {
  const toasts = useToasts();
  const agent = useAgent((text, options) =>
    toasts.show(text, { ...options, notice: !options?.undo }),
  );
  const viewportHeight = useViewportHeight();
  const mobile = useMediaQuery("(max-width: 1023px)");
  const [workingOpen, setWorkingOpen] = usePersistedFlag("matchi.agent.working");
  const {
    detailsOpen,
    setDetailsOpen,
    area,
    setArea,
    home,
    setHome,
    shortlistOpen,
    setShortlistOpen,
    restart,
  } = useOverlays(agent, toasts);
  const { tab, setTab } = useShortlistTab(agent);
  const homes = agent.view?.mode === "homes" ? agent.view.homes : null;
  const openToAsk = useHomeToAsk(agent, setHome, toasts.show);

  const shortlistItems = agent.view?.recommendation?.shortlist ?? NO_ITEMS;
  const ranks = useRankChanges(shortlistItems, agent.sessionId);
  const { share, copyShortlist } = makeShareActions(agent.shareLink, shortlistItems, toasts.show);
  const replyHasChoices = useReplyHasChoices(agent.messages);

  async function deleteChat() {
    if (await agent.deleteConversation()) restart();
  }
  const openDetails = () => setDetailsOpen(true);
  const openShortlist = () => setShortlistOpen(true);
  const areaCount = hasBrief(agent.view?.profile) ? shortlistItems.length : 0;
  const count = homes ? homes.recommendation.total : areaCount;
  const shortlist = (
    <AgentShortlist
      agent={agent}
      ranks={ranks}
      tab={tab}
      onTab={setTab}
      onHome={setHome}
      onHomeToAsk={(houseId) => void openToAsk(houseId)}
      onAsk={(text) => {
        setShortlistOpen(false);
        void agent.chat.sendMessage(text);
      }}
      onDetails={openDetails}
      onArea={(id) => setArea(shortlistItems.find((s) => s.localityId === id) ?? null)}
    />
  );
  const pill = (
    <ShortlistPill count={count} newTop={!homes && ranks.newTop} onOpen={openShortlist} />
  );
  const areaSummary = areaCount > 0 && (
    <ChatShortlistCard shortlist={shortlistItems} onSeeAll={openShortlist} />
  );
  const summary = homes ? (
    <HomesSummary
      homes={homes}
      profile={agent.view!.profile}
      actions={agent.homes}
      orderChanged={agent.homesOrderChanged}
      disabled={agent.busy || agent.chat.streaming}
      onOpen={(ranked, card) => setHome({ home: ranked, card })}
      onSeeAll={openShortlist}
    />
  ) : (
    areaSummary
  );
  return (
    <WatchesProvider sessionId={agent.view?.homes ? agent.sessionId : null}>
      <div
        className="agent-workspace relative flex h-dvh flex-col overflow-clip"
        style={{ height: viewportHeight }}
      >
        <AgentHeader
          busy={agent.busy || agent.chat.streaming}
          workingOpen={workingOpen}
          onWorking={() => setWorkingOpen(!workingOpen)}
          onRestart={restart}
          onDelete={() => void deleteChat()}
          onShare={() => void share()}
          onCopyShortlist={copyShortlist}
        />
        <AgentMain
          agent={agent}
          replyHasChoices={replyHasChoices}
          mobileShortlist={pill}
          mobileSummary={summary}
          onDetails={openDetails}
          shortlist={mobile ? null : shortlist}
        />
        <Sheet
          open={mobile && shortlistOpen}
          onClose={() => setShortlistOpen(false)}
          title="Your shortlist"
          shortlist
        >
          {mobile && shortlist}
        </Sheet>
        <AgentOverlays
          agent={agent}
          detailsOpen={detailsOpen}
          onCloseDetails={() => setDetailsOpen(false)}
          onSaved={(result) => {
            setDetailsOpen(false);
            toasts.show(`${result.feasibleCount} areas fit your limits.`);
          }}
          area={area}
          onCloseArea={() => setArea(null)}
          workingOpen={workingOpen}
          onCloseWorking={() => setWorkingOpen(false)}
        />
        <HomeSheet
          key={`${agent.sessionId}-${home?.home.houseId}`}
          open={home}
          view={agent.view}
          sessionId={agent.sessionId}
          disabled={agent.busy || agent.chat.streaming}
          actions={agent.homes}
          onClose={() => setHome(null)}
        />
        <Toasts toasts={toasts.toasts} dismiss={toasts.dismiss} />
      </div>
    </WatchesProvider>
  );
}
