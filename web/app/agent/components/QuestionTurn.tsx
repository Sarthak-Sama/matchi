"use client";
import { useState, type ReactNode } from "react";
import { LAYOUT_IDS, LAYOUTS } from "@tokyo/shared";
import { answersFor, describeEvidence, makeNameOf, type NameOf } from "../lib/evidence";
import { buildProfile, formFromProfile, type ProfileForm } from "../lib/profile";
import { confidenceMeter, hasBrief } from "../lib/derive";
import { aboutYen, yen } from "../lib/format";
import type { AgentStateView, Evidence, NextQuestion, Recommendation } from "../lib/types";
import type { ChatStatus } from "../lib/agentState";
import type { SaveProfile } from "../lib/useEvidenceActions";
import { GuideTurn } from "./GuideTurn";
import { btn, btnPrimary } from "./ui";

type ProfileFact = Extract<NextQuestion, { kind: "profile_fact" }>;
type ConflictQuestion = Extract<NextQuestion, { kind: "clarify_conflict" }>;
type ChoiceQuestion = Exclude<NextQuestion, ProfileFact | ConflictQuestion>;

const TRIP_DAYS = [1, 2, 3, 4, 5, 6, 7];

function profileFactPrompt(missing: ProfileFact["missing"]): string {
  if (missing === "layout") return "What layout do you need?";
  if (missing === "budget") return "What can you spend on rent each month?";
  if (missing === "trips_per_week") return "How many days a week do you make that trip?";
  return "Where do you need to be?";
}

function choicePrompt(q: ChoiceQuestion): string {
  if (q.kind === "pair") return "Quick one — which would you rather live in?";
  if (q.kind === "time_tradeoff") {
    return `Would you pay ${yen(q.yen)} more a month to save ${q.minutes} minutes each way?`;
  }
  return "Which of these would you pick?";
}

function answerIdFor(q: ChoiceQuestion, index: number): string | undefined {
  if (q.kind === "pair") return index === 0 ? q.a : q.b;
  if (q.kind === "pick_from_shortlist") return q.set[index];
  return undefined;
}

function receiptFor(q: ChoiceQuestion, answerLabel: string): string {
  if (q.kind === "time_tradeoff") {
    const not = answerLabel === "No" ? " not" : "";
    return `You would${not} pay ${yen(q.yen)} more to save ${q.minutes} min`;
  }
  return `You picked ${answerLabel}`;
}

function patchApplied(view: AgentStateView, patch: Partial<ProfileForm>): boolean {
  const form = formFromProfile(view.profile);
  return Object.entries(patch).every(([key, value]) => form[key as keyof ProfileForm] === value);
}

interface ProfileFactAnswersProps {
  disabled: boolean;
  pendingLabel: string | null;
  onSave: (patch: Partial<ProfileForm>, label: string) => void;
  onDetails: () => void;
}

const gotItOr = (pendingLabel: string | null, label: string, idle: ReactNode) =>
  pendingLabel === label ? "Got it…" : idle;

function LayoutAnswers({ disabled, pendingLabel, onSave, onDetails }: ProfileFactAnswersProps) {
  return (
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
            {gotItOr(pendingLabel, label, LAYOUTS[id].label)}
          </button>
        );
      })}
      <button className={btn} onClick={onDetails}>
        Other…
      </button>
    </>
  );
}

function BudgetAnswer({ disabled, pendingLabel, onSave }: ProfileFactAnswersProps) {
  const [budget, setBudget] = useState("");
  return (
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
        onChange={(e) => setBudget(e.target.value)}
        className="field-control min-h-11 min-w-0 w-40 px-3 text-base"
      />
      <button className={btnPrimary} disabled={disabled}>
        {pendingLabel ? "Got it…" : "Set"}
      </button>
    </form>
  );
}

function TripDayAnswers({ disabled, pendingLabel, onSave }: ProfileFactAnswersProps) {
  return TRIP_DAYS.map((n) => {
    const label = `You travel ${n} days a week`;
    return (
      <button
        key={n}
        className={btn}
        disabled={disabled}
        onClick={() => onSave({ tripsPerWeek: String(n) }, label)}
      >
        {gotItOr(pendingLabel, label, n)}
      </button>
    );
  });
}

function ProfileFactAnswers({
  missing,
  ...answers
}: ProfileFactAnswersProps & { missing: ProfileFact["missing"] }) {
  switch (missing) {
    case "layout":
      return <LayoutAnswers {...answers} />;
    case "budget":
      return <BudgetAnswer {...answers} />;
    case "trips_per_week":
      return <TripDayAnswers {...answers} />;
    case "anchor":
      return (
        <button className={btnPrimary} onClick={answers.onDetails}>
          Choose a place
        </button>
      );
  }
}

function ProfileFactQuestion({
  q,
  error,
  ...answers
}: ProfileFactAnswersProps & { q: ProfileFact; error: string }) {
  return (
    <>
      <p>{profileFactPrompt(q.missing)}</p>
      <div className="mt-3 flex flex-wrap gap-2 font-sans">
        <ProfileFactAnswers missing={q.missing} {...answers} />
      </div>
      {error && (
        <p role="alert" className="mt-2 font-sans text-sm text-brick">
          {error}
        </p>
      )}
    </>
  );
}

function ConflictQuestionView({
  q,
  view,
  names,
  disabled,
  onResolve,
}: {
  q: ConflictQuestion;
  view: AgentStateView | null;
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
          const kept = view?.evidence.find((item) => item.id === keepId);
          return (
            <button
              key={keepId}
              className={`${btn} items-start py-3 text-left`}
              disabled={disabled}
              onClick={() => onResolve(keepId, dropId)}
            >
              Keep “{kept ? (kept.quote ?? describeEvidence(kept, names)) : keepId}”
            </button>
          );
        })}
      </div>
    </>
  );
}

function ChoiceQuestionView({
  q,
  rec,
  names,
  disabled,
  pendingLabel,
  onAnswer,
}: {
  q: ChoiceQuestion;
  rec: Recommendation;
  names: NameOf;
  disabled: boolean;
  pendingLabel: string | null;
  onAnswer: (evidence: Evidence, receipt: string) => void;
}) {
  const sideBySide = q.kind === "pair" || q.kind === "time_tradeoff";
  return (
    <>
      <p>{choicePrompt(q)}</p>
      <div className={`mt-3 grid gap-2 font-sans ${sideBySide ? "grid-cols-2" : ""}`}>
        {answersFor(q, names).map((answer, i) => {
          const id = answerIdFor(q, i);
          const item = rec.shortlist.find((s) => s.localityId === id);
          const receipt = receiptFor(q, answer.label);
          return (
            <button
              key={id ?? answer.label}
              className={`${btn} flex-col items-start py-3 text-left`}
              disabled={disabled}
              onClick={() => onAnswer(answer.evidence, receipt)}
            >
              <span>{pendingLabel === receipt ? "Got it…" : answer.label}</span>
              {item && (
                <span className="text-xs font-normal text-ink-muted">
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

const isFinished = (rec: Recommendation) => rec.shortlist.length === 0 || rec.shouldStop;

function ClosingNote({ rec }: { rec: Recommendation }) {
  const text =
    rec.shortlist.length === 0
      ? "Your shortlist shows which limit to loosen."
      : `${confidenceMeter(rec).caption} Love or reject a few to fine-tune, or open any area for the details.`;
  return (
    <GuideTurn>
      <p>{text}</p>
    </GuideTurn>
  );
}

function useQuestionAnswers(
  view: AgentStateView | null,
  onSaveProfile: SaveProfile,
  onReceipt: (label: string) => void,
) {
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function answer(label: string, command: () => Promise<boolean>) {
    setPendingLabel(label);
    if (await command()) onReceipt(label);
    setPendingLabel(null);
  }

  function saveProfilePatch(patch: Partial<ProfileForm>, label: string) {
    if (!view) return;
    const built = buildProfile({ ...formFromProfile(view.profile), ...patch }, view.profile);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError("");
    void answer(label, async () => {
      const saved = await onSaveProfile(built.profile);
      return saved !== null && patchApplied(saved.view, patch);
    });
  }

  return { pendingLabel, error, answer, saveProfilePatch };
}

export function QuestionTurn({
  view,
  busy,
  streaming,
  chatStatus,
  onSaveProfile,
  onAddEvidence,
  onResolveConflict,
  onReceipt,
  onDetails,
  hideAreaChoices = false,
}: {
  view: AgentStateView | null;
  busy: boolean;
  streaming: boolean;
  chatStatus: ChatStatus;
  onSaveProfile: SaveProfile;
  onAddEvidence: (items: Evidence[]) => Promise<boolean>;
  onResolveConflict: (keepId: string, dropId: string) => Promise<void>;
  onReceipt: (label: string) => void;
  onDetails: () => void;
  hideAreaChoices?: boolean;
}) {
  const rec = view?.recommendation;
  const q = rec?.nextQuestion;
  const names = makeNameOf(rec?.shortlist ?? []);
  const { pendingLabel, error, answer, saveProfilePatch } = useQuestionAnswers(
    view,
    onSaveProfile,
    onReceipt,
  );
  const disabled = busy || streaming || pendingLabel !== null;

  if (!hasBrief(view?.profile) && chatStatus !== "off") return null;

  if (rec && isFinished(rec)) return <ClosingNote rec={rec} />;
  if (!rec || !q) return null;

  if (q.kind === "profile_fact") {
    return (
      <GuideTurn>
        <ProfileFactQuestion
          q={q}
          disabled={disabled}
          pendingLabel={pendingLabel}
          error={error}
          onSave={saveProfilePatch}
          onDetails={onDetails}
        />
      </GuideTurn>
    );
  }
  if (q.kind === "clarify_conflict") {
    return (
      <GuideTurn>
        <ConflictQuestionView
          q={q}
          view={view}
          names={names}
          disabled={disabled}
          onResolve={(keepId, dropId) => void onResolveConflict(keepId, dropId)}
        />
      </GuideTurn>
    );
  }
  if (hideAreaChoices) return null;
  return (
    <GuideTurn>
      <ChoiceQuestionView
        q={q}
        rec={rec}
        names={names}
        disabled={disabled}
        pendingLabel={pendingLabel}
        onAnswer={(evidence, receipt) => void answer(receipt, () => onAddEvidence([evidence]))}
      />
    </GuideTurn>
  );
}
