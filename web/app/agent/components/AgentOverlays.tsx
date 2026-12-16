import type { Agent } from "../lib/useAgent";
import type { ProfileResult, ShortlistItem } from "../lib/types";
import { AreaSheet } from "./AreaSheet";
import { DetailsSheet } from "./DetailsSheet";
import { WorkingDrawer } from "./WorkingDrawer";

export function AgentOverlays({
  agent,
  detailsOpen,
  onCloseDetails,
  onSaved,
  area,
  onCloseArea,
  workingOpen,
  onCloseWorking,
}: {
  agent: Agent;
  detailsOpen: boolean;
  onCloseDetails: () => void;
  onSaved: (result: ProfileResult) => void;
  area: ShortlistItem | null;
  onCloseArea: () => void;
  workingOpen: boolean;
  onCloseWorking: () => void;
}) {
  return (
    <>
      <DetailsSheet
        key={agent.sessionId}
        open={detailsOpen}
        onClose={onCloseDetails}
        profile={agent.view?.profile}
        profileResult={agent.profileResult}
        disabled={agent.busy || agent.chat.streaming || !agent.sessionId}
        onSave={agent.saveProfile}
        onSaved={onSaved}
      />
      <AreaSheet
        key={`${agent.sessionId}-${area?.localityId}`}
        sessionId={agent.sessionId}
        view={agent.view}
        disabled={agent.busy || agent.chat.streaming}
        explanation={agent.explanation}
        item={area}
        onAddEvidence={agent.addEvidence}
        onWhyNot={agent.whyNot}
        onClose={onCloseArea}
      />
      <WorkingDrawer
        view={agent.view}
        sessionId={agent.sessionId}
        busy={agent.busy || agent.chat.streaming || !agent.sessionId}
        explanation={agent.explanation}
        removed={agent.removed}
        trace={agent.trace}
        actions={{
          onAddEvidence: agent.addEvidence,
          onWhyNot: agent.whyNot,
          onCompare: agent.compare,
          onRecommend: agent.recommend,
          onRelax: agent.relax,
          onPutBack: agent.putBack,
        }}
        open={workingOpen}
        onClose={onCloseWorking}
      />
    </>
  );
}
