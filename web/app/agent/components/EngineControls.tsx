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
import { btn } from "./ui";

type AddEvidence = (items: Evidence[]) => Promise<boolean>;

const DIRECTION_BUTTONS = [
  { label: "Quieter", make: quieter },
  { label: "Cheaper", make: cheaper },
  { label: "Closer", make: closer },
];

const FEATURE_BUTTONS = [
  { label: "More", direction: 1 },
  { label: "Less", direction: -1 },
] as const;

function PreferenceControls({ off, onAddEvidence }: { off: boolean; onAddEvidence: AddEvidence }) {
  const [strength, setStrength] = useState<Strength>("normal");
  const [feature, setFeature] = useState<FeatureKey>("green_space");

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {DIRECTION_BUTTONS.map(({ label, make }) => (
          <button
            key={label}
            type="button"
            disabled={off}
            className={btn}
            onClick={() => void onAddEvidence([make(strength)])}
          >
            {label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-1.5 text-[12px]">
          Strength
          <select
            value={strength}
            onChange={(e) => setStrength(e.target.value as Strength)}
            className="field-control min-h-11 px-1.5 text-[12px]"
          >
            <option value="weak">weak</option>
            <option value="normal">normal</option>
            <option value="strong">strong</option>
          </select>
        </label>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Cheaper and closer answer one question: would you pay ¥10,000 a month to save 10 minutes
        each way?
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          aria-label="Feature"
          value={feature}
          onChange={(e) => setFeature(e.target.value as FeatureKey)}
          className="field-control min-h-11 px-1.5 text-[12px]"
        >
          {FEATURE_KEY_LIST.map((k) => (
            <option key={k} value={k}>
              {FEATURE_LABELS[k]}
            </option>
          ))}
        </select>
        {FEATURE_BUTTONS.map(({ label, direction }) => (
          <button
            key={label}
            type="button"
            disabled={off}
            className={btn}
            onClick={() => void onAddEvidence([featureDirection(feature, direction, strength)])}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

function WhyNotForm({ off, onWhyNot }: { off: boolean; onWhyNot: (id: string) => Promise<void> }) {
  const [whyId, setWhyId] = useState("");

  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (whyId.trim()) void onWhyNot(whyId.trim());
      }}
    >
      <input
        aria-label="Locality id for why-not"
        value={whyId}
        onChange={(e) => setWhyId(e.target.value)}
        placeholder="Locality id"
        className="field-control min-h-11 w-40 px-2 text-[12px]"
      />
      <button type="submit" disabled={off || whyId.trim() === ""} className={btn}>
        Why not this area?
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
      className="field-control min-h-11 max-w-36 px-1.5 text-[12px]"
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
      className="mt-2 flex flex-wrap items-center gap-2"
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
      <button type="submit" disabled={off || !cmpA || !cmpB || cmpA === cmpB} className={btn}>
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
      className="mt-3 border border-line bg-paper p-3 text-[13px]"
      data-testid="explanation"
      aria-live="polite"
    >
      {ex.kind === "why_not" && <p>{describeWhyNot(ex.result, names)}</p>}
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
      <h2 className="label-utility text-ink">Quick answers (no model)</h2>
      <PreferenceControls off={disabled} onAddEvidence={onAddEvidence} />
      <WhyNotForm off={disabled} onWhyNot={onWhyNot} />
      <CompareForm off={disabled} shortlist={shortlist} names={names} onCompare={onCompare} />
      {explanation && <ExplanationResult ex={explanation} names={names} />}
    </section>
  );
}
