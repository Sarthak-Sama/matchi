"use client";
import { useEffect, useState } from "react";
import { LAYOUT_IDS, LAYOUTS } from "@tokyo/shared";
import {
  answersFor,
  describeEvidence,
  makeNameOf,
  type Answer,
  type NameOf,
} from "../lib/evidence";
import { buildProfile, formFromProfile, type ProfileForm } from "../lib/profile";
import { confidenceMeter, hasBrief } from "../lib/derive";
import { aboutYen, yen } from "../lib/format";
import type { LoggedEvidence, NextQuestion, ShortlistItem } from "../lib/types";
import type { AgentController } from "../lib/useAgent";
import { GuideTurn } from "./Chat";
import { btn, btnPrimary } from "./ui";

type FactQuestion = Extract<NextQuestion, { kind: "profile_fact" }>;
type ConflictQuestion = Extract<NextQuestion, { kind: "clarify_conflict" }>;
type AreaQuestion = Exclude<NextQuestion, FactQuestion | ConflictQuestion>;

interface PendingAnswer {
  label: string;
  view: AgentController["view"];
  patch?: Partial<ProfileForm>;
}

const PROFILE_FACT_PROMPTS: Record<FactQuestion["missing"], string> = {
  layout: "What layout do you need?",
  budget: "What can you spend on rent each month?",
  trips_per_week: "How many days a week do you make that trip?",
  anchor: "Where do you need to be?",
};

const TRIPS_PER_WEEK = [1, 2, 3, 4, 5, 6, 7];

export function QuestionTurn({
  agent,
  onDetails,
  hideAreaChoices = false,
}: {
  agent: AgentController;
  onDetails: () => void;
  hideAreaChoices?: boolean;
}) {
  const rec = agent.view?.recommendation;
  const { addReceipt } = agent;
  const names = makeNameOf(rec?.shortlist ?? []);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [budget, setBudget] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!pending || agent.busy) return;
    if (agent.view && agent.view !== pending.view) {
      const form = formFromProfile(agent.view.profile);
      const accepted = pending.patch
        ? Object.entries(pending.patch).every(
            ([key, value]) => form[key as keyof ProfileForm] === value,
          )
        : agent.view.evidence.length > (pending.view?.evidence.length ?? 0);
      if (accepted) addReceipt(pending.label);
    }
    setPending(null);
  }, [agent.busy, agent.view, pending, addReceipt]);

  const disabled = agent.busy || agent.streaming || !!pending;

  function saveFact(patch: Partial<ProfileForm>, label: string) {
    if (!agent.view) return;
    const built = buildProfile(
      { ...formFromProfile(agent.view.profile), ...patch },
      agent.view.profile,
    );
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError("");
    setPending({ label, view: agent.view, patch });
    void agent.saveProfile(built.profile);
  }

  function answerArea(answer: Answer, receipt: string) {
    setPending({ label: receipt, view: agent.view });
    void agent.addEvidence([answer.evidence]);
  }

  if (!hasBrief(agent.view?.profile) && agent.chatStatus !== "off") return null;

  if (rec?.shortlist.length === 0) {
    return (
      <GuideTurn>
        <p>Nothing fits every limit yet. Let’s revisit your limits.</p>
        <button className={`${btn} mt-3 font-sans`} onClick={onDetails}>
          Edit details
        </button>
      </GuideTurn>
    );
  }

  if (rec?.shouldStop) {
    return (
      <GuideTurn>
        <p>
          {confidenceMeter(rec).caption} Love or reject a few to fine-tune, or open any area for the
          details.
        </p>
      </GuideTurn>
    );
  }

  const q = rec?.nextQuestion;
  if (!q) return null;

  if (q.kind === "profile_fact") {
    return (
      <GuideTurn>
        <ProfileFactChoice
          q={q}
          disabled={disabled}
          pending={!!pending}
          pendingLabel={pending?.label}
          budget={budget}
          error={error}
          onBudgetChange={setBudget}
          onSave={saveFact}
          onDetails={onDetails}
        />
      </GuideTurn>
    );
  }

  if (q.kind === "clarify_conflict") {
    return (
      <GuideTurn>
        <ConflictChoice
          q={q}
          evidence={agent.view?.evidence ?? []}
          names={names}
          disabled={disabled}
          onResolve={(keepId, dropId) => void agent.resolveConflict(keepId, dropId)}
        />
      </GuideTurn>
    );
  }

  if (hideAreaChoices) return null;

  return (
    <GuideTurn>
      <AreaChoice
        q={q}
        names={names}
        shortlist={rec?.shortlist ?? []}
        disabled={disabled}
        pendingLabel={pending?.label}
        onAnswer={answerArea}
      />
    </GuideTurn>
  );
}

function ProfileFactChoice({
  q,
  disabled,
  pending,
  pendingLabel,
  budget,
  error,
  onBudgetChange,
  onSave,
  onDetails,
}: {
  q: FactQuestion;
  disabled: boolean;
  pending: boolean;
  pendingLabel: string | undefined;
  budget: string;
  error: string;
  onBudgetChange: (budget: string) => void;
  onSave: (patch: Partial<ProfileForm>, label: string) => void;
  onDetails: () => void;
}) {
  return (
    <>
      <p>{PROFILE_FACT_PROMPTS[q.missing]}</p>
      <div className="mt-3 flex flex-wrap gap-2 font-sans">
        {q.missing === "layout" && (
          <>
            {LAYOUT_IDS.map((id) => {
              const label = `Your layout: ${LAYOUTS[id].label}`;
              return (
                <button
                  key={id}
                  className={btn}
                  disabled={disabled}
                  onClick={() => onSave({ layout: id }, label)}
                >
                  {pendingLabel === label ? "Got it…" : LAYOUTS[id].label}
                </button>
              );
            })}
            <button className={btn} onClick={onDetails}>
              Other…
            </button>
          </>
        )}
        {q.missing === "budget" && (
          <form
            className="flex min-w-0 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onSave({ budget }, `Your budget: ${yen(Number(budget))}`);
            }}
          >
            <label className="sr-only" htmlFor="question-budget">
              Monthly budget in yen
            </label>
            <input
              id="question-budget"
              type="number"
              min={1}
              required
              value={budget}
              onChange={(e) => onBudgetChange(e.target.value)}
              className="field-control min-h-11 min-w-0 w-40 px-3 text-base"
            />
            <button className={btnPrimary} disabled={disabled}>
              {pending ? "Got it…" : "Set"}
            </button>
          </form>
        )}
        {q.missing === "trips_per_week" &&
          TRIPS_PER_WEEK.map((n) => {
            const label = `You travel ${n} days a week`;
            return (
              <button
                key={n}
                className={btn}
                disabled={disabled}
                onClick={() => onSave({ tripsPerWeek: String(n) }, label)}
              >
                {pendingLabel === label ? "Got it…" : n}
              </button>
            );
          })}
        {q.missing === "anchor" && (
          <button className={btnPrimary} onClick={onDetails}>
            Choose a place
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 font-sans text-sm text-brick">
          {error}
        </p>
      )}
    </>
  );
}

function ConflictChoice({
  q,
  evidence,
  names,
  disabled,
  onResolve,
}: {
  q: ConflictQuestion;
  evidence: readonly LoggedEvidence[];
  names: NameOf;
  disabled: boolean;
  onResolve: (keepId: string, dropId: string) => void;
}) {
  const options = [
    { keepId: q.itemId, dropId: q.conflictsWith },
    { keepId: q.conflictsWith, dropId: q.itemId },
  ];
  return (
    <>
      <p>Those two don’t quite fit together. Which did you mean?</p>
      <div className="mt-3 grid gap-2 font-sans">
        {options.map(({ keepId, dropId }) => {
          const kept = evidence.find((e) => e.id === keepId);
          const wording = kept ? (kept.quote ?? describeEvidence(kept, names)) : keepId;
          return (
            <button
              key={keepId}
              className={`${btn} items-start py-3 text-left`}
              disabled={disabled}
              onClick={() => onResolve(keepId, dropId)}
            >
              Keep “{wording}”
            </button>
          );
        })}
      </div>
    </>
  );
}

function areaPrompt(q: AreaQuestion): string {
  switch (q.kind) {
    case "pair":
      return "Quick one — which would you rather live in?";
    case "time_tradeoff":
      return `Would you pay ${yen(q.yen)} more a month to save ${q.minutes} minutes each way?`;
    case "pick_from_shortlist":
      return "Which of these would you pick?";
  }
}

function receiptFor(q: AreaQuestion, answer: Answer): string {
  if (q.kind !== "time_tradeoff") return `You picked ${answer.label}`;
  const not = answer.label === "No" ? " not" : "";
  return `You would${not} pay ${yen(q.yen)} more to save ${q.minutes} min`;
}

function AreaChoice({
  q,
  names,
  shortlist,
  disabled,
  pendingLabel,
  onAnswer,
}: {
  q: AreaQuestion;
  names: NameOf;
  shortlist: readonly ShortlistItem[];
  disabled: boolean;
  pendingLabel: string | undefined;
  onAnswer: (answer: Answer, receipt: string) => void;
}) {
  const twoColumns = q.kind === "pair" || q.kind === "time_tradeoff";
  return (
    <>
      <p>{areaPrompt(q)}</p>
      <div className={`mt-3 grid gap-2 font-sans ${twoColumns ? "grid-cols-2" : ""}`}>
        {answersFor(q, names).map((answer) => {
          const item = shortlist.find((s) => s.localityId === answer.localityId);
          const receipt = receiptFor(q, answer);
          return (
            <button
              key={answer.localityId ?? answer.label}
              className={`${btn} flex-col items-start py-3 text-left`}
              disabled={disabled}
              onClick={() => onAnswer(answer, receipt)}
            >
              <span>{pendingLabel === receipt ? "Got it…" : answer.label}</span>
              {item && (
                <span className="text-[11px] font-normal text-ink-muted">
                  {aboutYen(item.rentYen)} /mo
                  {item.commuteMinutes !== null ? ` · ${Math.round(item.commuteMinutes)} min` : ""}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}
