"use client";
import { useState, type ReactNode } from "react";
import { LAYOUT_IDS, LAYOUTS } from "@tokyo/shared";
import { areaName, answersFor, describeEvidence, makeNameOf, type NameOf } from "../lib/evidence";
import { buildProfile, formFromProfile, type ProfileForm } from "../lib/profile";
import { confidenceMeter, hasBrief, highlightLine, tradeoffLine } from "../lib/derive";
import { aboutYen, yen } from "../lib/format";
import type { AgentStateView, Evidence, NextQuestion, Recommendation } from "../lib/types";
import type { ChatStatus } from "../lib/agentState";
import type { SaveProfile } from "../lib/useEvidenceActions";
import type { HomeActions } from "../lib/useHomes";
import { GuideTurn } from "./GuideTurn";
import { canAsk, HomeQuestion, questionId } from "./homes/HomeQuestion";
import { FloorPlan, Glyph, planNames } from "./JourneyArt";
import { answerTile, btnPrimary } from "./ui";

type ProfileFact = Extract<NextQuestion, { kind: "profile_fact" }>;
type ConflictQuestion = Extract<NextQuestion, { kind: "clarify_conflict" }>;
type ChoiceQuestion = Exclude<NextQuestion, ProfileFact | ConflictQuestion>;

const TRIP_DAYS = [1, 2, 3, 4, 5, 6, 7];

function profileFactPrompt(missing: ProfileFact["missing"]): string {
  if (missing === "layout") return "Next stop, home. How much room feels right?";
  if (missing === "budget") return "What’s your monthly rent limit?";
  if (missing === "trips_per_week") return "How many days a week do you make that trip?";
  return "First stop! Where does your day take you?";
}

function choicePrompt(q: ChoiceQuestion): string {
  if (q.kind === "pair") return "Quick one — which would you rather live in?";
  if (q.kind === "time_tradeoff") {
    return `Would you pay ${yen(q.yen)} more a month to save ${q.minutes} minutes each way?`;
  }
  return "Which neighborhood would you try first?";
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
    <div className="@container w-full">
      <div className="grid grid-cols-2 gap-2 @min-[450px]:grid-cols-4">
        {LAYOUT_IDS.map((id, i) => {
          const label = `Your layout: ${LAYOUTS[id].label}`;
          return (
            <button
              key={id}
              disabled={disabled}
              style={{ animationDelay: i * 24 + "ms" }}
              className={`${answerTile} flex-col px-1 motion-safe:animate-[arrive_.24s_var(--ease-rail)_backwards]`}
              onClick={() => onSave({ layout: id }, label)}
            >
              <FloorPlan id={id} />
              <span className="text-base">{gotItOr(pendingLabel, label, LAYOUTS[id].label)}</span>
              <span className="text-xs font-normal text-ink-muted">{planNames[id]}</span>
            </button>
          );
        })}
        <button
          className={`${answerTile} flex-col border-dashed border-line-strong bg-transparent`}
          disabled={disabled}
          onClick={onDetails}
        >
          <Glyph name="edit" className="h-12 w-6 text-moss" />
          <span className="text-base">Other…</span>
          <span className="text-xs font-normal text-ink-muted">Edit details</span>
        </button>
      </div>
    </div>
  );
}

function BudgetAnswer({ disabled, pendingLabel, onSave }: ProfileFactAnswersProps) {
  const [budget, setBudget] = useState("");
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ budget }, `Your budget: ${yen(Number(budget))}`);
      }}
    >
      <label className="w-full text-sm text-ink-muted" htmlFor="question-budget">
        Monthly budget in yen
      </label>
      <input
        id="question-budget"
        type="number"
        inputMode="numeric"
        placeholder="¥"
        min={1}
        required
        value={budget}
        onChange={(e) => setBudget(e.target.value)}
        className="field-control min-h-11 min-w-0 flex-1 px-3 text-base"
      />
      <button className={btnPrimary} disabled={disabled}>
        {pendingLabel ? "Got it…" : "Set"}
      </button>
      <div className="flex w-full flex-wrap gap-2">
        {[80000, 100000, 120000, 150000].map((value) => (
          <button
            type="button"
            key={value}
            disabled={disabled}
            className={`${answerTile} flex-1 px-2`}
            onClick={() => setBudget(String(value))}
          >
            {yen(value)}
          </button>
        ))}
      </div>
    </form>
  );
}

function TripDayAnswers({ disabled, pendingLabel, onSave }: ProfileFactAnswersProps) {
  return TRIP_DAYS.map((n) => {
    const label = `You travel ${n} days a week`;
    return (
      <button
        key={n}
        className={`${answerTile} flex-1 basis-11 flex-col px-1`}
        disabled={disabled}
        onClick={() => onSave({ tripsPerWeek: String(n) }, label)}
      >
        <span className="text-lg">{gotItOr(pendingLabel, label, n)}</span>
        <span className="text-xs font-normal text-ink-muted">{n === 1 ? "day" : "days"}</span>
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
              className={`${answerTile} justify-start py-3 text-left`}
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
          const top = rec.shortlist[0];
          const difference = item && top ? tradeoffLine(item, top) : "";
          return (
            <button
              key={id ?? answer.label}
              style={{ animationDelay: i * 32 + "ms" }}
              className={`${answerTile} relative flex-col items-start py-3 text-left wrap-anywhere motion-safe:animate-[arrive_.24s_var(--ease-rail)_backwards] ${q.kind === "pick_from_shortlist" ? "pl-12 pr-9" : ""}`}
              disabled={disabled}
              onClick={() => onAnswer(answer.evidence, receipt)}
            >
              {q.kind === "time_tradeoff" && (
                <Glyph name={i === 0 ? "time" : "rent"} className="mb-1 size-6 text-moss" />
              )}
              {q.kind === "pick_from_shortlist" && (
                <>
                  <span
                    aria-hidden
                    className="absolute left-5 top-0 bottom-0 w-1 bg-moss group-[:first-child]:top-1/2 group-[:last-child]:bottom-1/2"
                  />
                  <span
                    aria-hidden
                    className="absolute left-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full border-[3px] border-moss bg-paper-soft font-mono text-xs text-moss group-hover:bg-moss group-hover:text-paper"
                  >
                    {String.fromCharCode(65 + i)}
                  </span>
                  <Glyph
                    name="next"
                    className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-moss motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
                  />
                </>
              )}
              <span className="text-base">
                {pendingLabel === receipt ? "Got it…" : answer.label}
              </span>
              {q.kind === "time_tradeoff" && (
                <span className="text-xs font-normal text-ink-muted">
                  {i === 0 ? `Save ${q.minutes} min each way` : `Keep ${yen(q.yen)} a month`}
                </span>
              )}
              {item && (
                <>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-ink-muted">
                    <span>{aboutYen(item.rentYen)} /mo</span>
                    {item.commuteMinutes !== null && (
                      <span className="inline-flex items-center gap-1">
                        <Glyph name="time" className="size-4" />
                        {Math.round(item.commuteMinutes)} min
                      </span>
                    )}
                  </span>
                  <span className="text-[13px] font-normal leading-snug text-moss">
                    {difference && top
                      ? `Compared with ${areaName(top)}: ${difference}`
                      : highlightLine(item, rec.shortlist) || item.wardNameEn}
                  </span>
                </>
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
  const top = rec.shortlist[0];
  const text = !top
    ? "We’ve hit the end of this line. Your shortlist shows which limit could open up more stops."
    : `Next stop, ${areaName(top)}. ${confidenceMeter(rec).caption} Open an area to explore, or tell me what you’d change.`;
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
    const profile = { ...view.profile };
    if (patch.layout) profile.layout = patch.layout;
    if (patch.budget)
      profile.budget = { value: Number(patch.budget), firm: profile.budget?.firm ?? true };
    if (patch.tripsPerWeek)
      profile.anchors = profile.anchors.map((anchor, i) =>
        i === 0 ? { ...anchor, tripsPerWeek: Number(patch.tripsPerWeek) } : anchor,
      );
    setError("");
    void answer(label, async () => {
      const saved = await onSaveProfile(profile);
      return saved !== null && patchApplied(saved.view, patch);
    });
  }

  return { pendingLabel, error, answer, saveProfilePatch };
}

export function QuestionTurn({
  sessionId,
  view,
  busy,
  streaming,
  chatStatus,
  onSaveProfile,
  onAddEvidence,
  onResolveConflict,
  onReceipt,
  onDetails,
  homes,
  hideAreaChoices = false,
}: {
  sessionId: string | null;
  view: AgentStateView | null;
  busy: boolean;
  streaming: boolean;
  chatStatus: ChatStatus;
  onSaveProfile: SaveProfile;
  onAddEvidence: (items: Evidence[]) => Promise<boolean>;
  onResolveConflict: (keepId: string, dropId: string) => Promise<void>;
  onReceipt: (label: string) => void;
  onDetails: () => void;
  homes: HomeActions;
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
  // A home question the person passed on.
  const [skipped, setSkipped] = useState<string | null>(null);

  if (streaming) return null;
  if (!hasBrief(view?.profile) && chatStatus !== "off") return null;

  if (view?.mode === "homes" && sessionId) {
    const homeQuestion = view.homes?.recommendation.nextQuestion;
    if (!homeQuestion || (homeQuestion.kind !== "home_fact" && hideAreaChoices)) return null;
    const id = questionId(homeQuestion);
    if (skipped === id || !canAsk(homeQuestion, view)) return null;
    return (
      <GuideTurn>
        <div className="space-y-3 font-sans [&>p:first-child]:font-serif [&>p:first-child]:text-2xl [&>p:first-child]:leading-tight [&>p:first-child]:font-medium [&>p:first-child]:tracking-tight">
          <HomeQuestion
            q={homeQuestion}
            sessionId={sessionId}
            view={view}
            homes={homes}
            onSkip={() => setSkipped(id)}
            budgetAnswer={
              <BudgetAnswer
                disabled={disabled}
                pendingLabel={pendingLabel}
                onSave={saveProfilePatch}
                onDetails={onDetails}
              />
            }
            answers={{
              disabled,
              onDetails,
              onAnswer: (receipt, command) => void answer(receipt, command),
              onAddEvidence: (evidence, receipt) =>
                void answer(receipt, () => onAddEvidence([evidence])),
              onSaveWants: (wants, receipt) =>
                void answer(receipt, async () => {
                  const home = { types: [], ...view.profile.home, ...wants };
                  return (await onSaveProfile({ ...view.profile, home })) !== null;
                }),
              onResolveConflict: (keepId, dropId) => void onResolveConflict(keepId, dropId),
            }}
          />
          {error && (
            <p role="alert" className="text-sm text-brick">
              {error}
            </p>
          )}
        </div>
      </GuideTurn>
    );
  }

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
