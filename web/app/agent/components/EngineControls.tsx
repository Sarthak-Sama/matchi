"use client";

import { useState } from "react";

import {
  cheaper,
  closer,
  featureDirection,
  makeNameOf,
  quieter,
  type NameOf,
} from "../lib/evidence";
import { comparisonRows, describeWhyNot } from "../lib/explain";
import { percent, yenSigned } from "../lib/format";
import type { Explanation } from "../lib/agentState";
import {
  FEATURE_KEY_LIST,
  FEATURE_LABELS,
  termLabel,
  type Evidence,
  type FeatureKey,
  type RelaxOption,
  type ShortlistItem,
  type Strength,
} from "../lib/types";
import { RelaxList } from "./RelaxList";
import { Glyph } from "./JourneyArt";
import { answerTile, btn } from "./ui";

type AddEvidence = (items: Evidence[]) => Promise<boolean>;

const DIRECTION_BUTTONS = [
  { label: "Quieter", icon: "calm", make: quieter },
  { label: "Cheaper", icon: "rent", make: cheaper },
  { label: "Closer", icon: "time", make: closer },
] as const;

const FEATURE_BUTTONS = [
  { label: "More", direction: 1 },
  { label: "Less", direction: -1 },
] as const;

function PreferenceControls({ off, onAddEvidence }: { off: boolean; onAddEvidence: AddEvidence }) {
  const [strength, setStrength] = useState<Strength>("normal");
  const [feature, setFeature] = useState<FeatureKey>("green_space");

  const [feedback, setFeedback] = useState("");
  async function apply(evidence: Evidence) {
    setFeedback("Updating your search…");
    const ok = await onAddEvidence([evidence]);
    setFeedback(
      ok ? `Added “${evidence.quote}” to your brief.` : "Couldn’t apply that change. Try again.",
    );
  }
  return (
    <>
      <h3 className="text-xl font-semibold tracking-tight">Which way should we go?</h3>
      <p className="mt-1 text-sm text-ink-muted">
        Choose how much it matters, then tap a preference to apply it.
      </p>
      <div
        role="group"
        aria-label="Strength"
        className="mt-4 grid grid-cols-3 rounded-2xl bg-sage p-1"
      >
        {(["weak", "normal", "strong"] as const).map((value, i) => (
          <button
            key={value}
            aria-pressed={strength === value}
            onClick={() => setStrength(value)}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-medium transition-colors aria-pressed:bg-moss aria-pressed:text-paper"
          >
            <span aria-hidden className="flex h-4 items-end gap-0.5">
              {[0, 1, 2].map((n) => (
                <span
                  key={n}
                  style={{ height: 6 + n * 4, opacity: n <= i ? 1 : 0.25 }}
                  className="w-[3px] rounded bg-current"
                />
              ))}
            </span>
            {["A little", "Some", "A lot"][i]}
          </button>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {DIRECTION_BUTTONS.map(({ label, make, icon }) => (
          <button
            key={label}
            disabled={off}
            className={`${answerTile} flex-col gap-2 py-4`}
            onClick={() => void apply(make(strength))}
          >
            <Glyph name={icon} className="size-7 text-moss" />
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
        “Closer” trades ¥10,000 a month for 10 minutes saved each way. “Cheaper” keeps the money.
      </p>
      <label htmlFor="agent-feature" className="mt-5 block font-semibold">
        What else matters nearby?
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <select
          id="agent-feature"
          value={feature}
          onChange={(e) => setFeature(e.target.value as FeatureKey)}
          className="field-control min-h-11 min-w-0 flex-1 basis-36 px-2 text-sm"
        >
          {FEATURE_KEY_LIST.map((k) => (
            <option key={k} value={k}>
              {FEATURE_LABELS[k]}
            </option>
          ))}
        </select>
        <div className="flex grow gap-2">
          {FEATURE_BUTTONS.map(({ label, direction }) => (
            <button
              key={label}
              disabled={off}
              className={`${answerTile} flex-1 px-2`}
              onClick={() => void apply(featureDirection(feature, direction, strength))}
            >
              <span aria-hidden>{direction === 1 ? "+" : "−"}</span>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p role="status" className="mt-2 text-sm font-medium text-moss">
        {feedback}
      </p>
    </>
  );
}

function WhyNotForm({
  off,
  onWhyNot,
}: {
  off: boolean;
  onWhyNot: (area: string) => Promise<void>;
}) {
  const [area, setArea] = useState("");

  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (area.trim()) void onWhyNot(area.trim());
      }}
    >
      <input
        aria-label="Neighborhood"
        value={area}
        onChange={(e) => setArea(e.target.value)}
        placeholder="Such as Nakano"
        className="field-control min-h-11 min-w-0 flex-1 basis-40 px-3 text-base sm:text-sm"
      />
      <button type="submit" disabled={off || area.trim() === ""} className={btn}>
        Ask
      </button>
    </form>
  );
}

function AreaSelect({
  label,
  placeholder,
  value,
  shortlist,
  names,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  shortlist: ShortlistItem[];
  names: NameOf;
  onChange: (localityId: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="field-control min-h-11 min-w-0 px-2 text-sm"
    >
      <option value="">{placeholder}</option>
      {shortlist.map((s) => (
        <option key={s.localityId} value={s.localityId}>
          {names(s.localityId)}
        </option>
      ))}
    </select>
  );
}

function CompareForm({
  off,
  shortlist,
  names,
  onCompare,
}: {
  off: boolean;
  shortlist: ShortlistItem[];
  names: NameOf;
  onCompare: (a: string, b: string) => Promise<void>;
}) {
  const [cmpA, setCmpA] = useState("");
  const [cmpB, setCmpB] = useState("");

  return (
    <form
      className="mt-2 grid grid-cols-2 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (cmpA && cmpB && cmpA !== cmpB) void onCompare(cmpA, cmpB);
      }}
    >
      <AreaSelect
        label="Compare first area"
        placeholder="First area"
        value={cmpA}
        shortlist={shortlist}
        names={names}
        onChange={setCmpA}
      />
      <AreaSelect
        label="Compare second area"
        placeholder="Second area"
        value={cmpB}
        shortlist={shortlist}
        names={names}
        onChange={setCmpB}
      />
      <button
        type="submit"
        disabled={off || !cmpA || !cmpB || cmpA === cmpB}
        className={`${answerTile} col-span-2`}
      >
        Compare
      </button>
    </form>
  );
}

function ComparisonResult({
  result,
  names,
}: {
  result: Extract<Explanation, { kind: "compare" }>["result"];
  names: NameOf;
}) {
  return (
    <div>
      <p>
        {names(result.a)} beats {names(result.b)} in about{" "}
        <span className="tnum font-medium">{percent(result.pABeatsB)}</span> of plausible versions
        of you.
      </p>
      <ul className="tnum mt-1 space-y-0.5 text-[12px]">
        {comparisonRows(result).map((r) => (
          <li key={r.term} className="flex justify-between">
            <span>{termLabel(r.term)}</span>
            <span>{yenSigned(r.value)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-ink-muted">
        Yen per month, {names(result.a)} minus {names(result.b)}.
      </p>
    </div>
  );
}

function RelaxResult({ options }: { options: RelaxOption[] }) {
  if (options.length === 0) return <p>Relaxing a limit would not add areas.</p>;
  return <RelaxList options={options} />;
}

function ExplanationResult({ ex, names }: { ex: Explanation; names: NameOf }) {
  return (
    <div
      className="mt-3 rounded-xl bg-sage p-4 text-[13px]"
      data-testid="explanation"
      aria-live="polite"
    >
      {ex.kind === "why_not" && <p>{describeWhyNot(ex.result, names, ex.name)}</p>}
      {ex.kind === "relax" && <RelaxResult options={ex.result} />}
      {ex.kind === "compare" && <ComparisonResult result={ex.result} names={names} />}
    </div>
  );
}

export function EngineControls({
  shortlist,
  disabled,
  explanation,
  onAddEvidence,
  onWhyNot,
  onCompare,
}: {
  shortlist: ShortlistItem[];
  disabled: boolean;
  explanation: Explanation | null;
  onAddEvidence: AddEvidence;
  onWhyNot: (localityId: string) => Promise<void>;
  onCompare: (a: string, b: string) => Promise<void>;
}) {
  const names = makeNameOf(shortlist);

  return (
    <section aria-label="Quick answers" className="py-3">
      <PreferenceControls off={disabled} onAddEvidence={onAddEvidence} />
      <div className="mt-5 border-y border-line">
        {shortlist.length >= 2 && (
          <details className="border-b border-line open:pb-4">
            <summary className="cursor-pointer py-4 font-semibold hover:text-moss">
              Compare two neighborhoods
            </summary>
            <CompareForm
              key={shortlist.map((s) => s.localityId).join(",")}
              off={disabled}
              shortlist={shortlist}
              names={names}
              onCompare={onCompare}
            />
          </details>
        )}
        <details className="open:pb-4">
          <summary className="cursor-pointer py-4 font-semibold hover:text-moss">
            Why isn’t a neighborhood on my list?
          </summary>
          <WhyNotForm off={disabled} onWhyNot={onWhyNot} />
        </details>
      </div>
      {explanation && <ExplanationResult ex={explanation} names={names} />}
    </section>
  );
}
