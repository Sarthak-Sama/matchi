"use client";
import { groupEvidence } from "../lib/derive";
import { describeEvidence, type NameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { LoggedEvidence, Profile, Strength } from "../lib/types";
import { linkBtn } from "./ui";
const STRENGTHS: Strength[] = ["weak", "normal", "strong"];

function briefFacts(profile: Profile | undefined) {
  return [
    profile?.anchors[0]?.label,
    profile?.commuteCap ? `≤ ${profile.commuteCap.value} min` : null,
    profile?.budget ? yen(profile.budget.value) : null,
    profile?.layout,
  ].filter(Boolean);
}

function StrengthPicker({
  item,
  text,
  locked,
  onSetStrength,
}: {
  item: LoggedEvidence;
  text: string;
  locked: boolean;
  onSetStrength: (evidenceId: string, strength: Strength) => void;
}) {
  return (
    <div role="group" aria-label={`How strongly: ${text}`} className="flex gap-1 pb-1 pr-2">
      {STRENGTHS.map((strength) => (
        <button
          key={strength}
          className={`min-h-11 border px-2 capitalize sm:min-h-8 ${
            item.strength === strength
              ? "border-ink bg-paper text-ink"
              : "border-line text-ink-muted hover:border-ink"
          }`}
          aria-pressed={item.strength === strength}
          disabled={locked}
          onClick={() => {
            if (item.strength !== strength) onSetStrength(item.id, strength);
          }}
        >
          {strength}
        </button>
      ))}
    </div>
  );
}

function EvidenceChip({
  item,
  count,
  names,
  locked,
  onRemove,
  onSetStrength,
}: {
  item: LoggedEvidence;
  count: number;
  names: NameOf;
  locked: boolean;
  onRemove: (item: LoggedEvidence) => void;
  onSetStrength: (evidenceId: string, strength: Strength) => void;
}) {
  const reading = describeEvidence(item, names);
  const text = item.quote ?? reading;
  return (
    <li className="max-w-full border border-line bg-sage/40 pl-2 text-xs">
      <div className="flex items-center">
        <span className="break-words">
          {text}
          {count > 1 ? ` ×${count}` : ""}
        </span>
        <button
          className="min-h-11 min-w-11 shrink-0 text-ink-muted hover:text-brick"
          disabled={locked}
          aria-label={`Remove: ${text}`}
          onClick={() => onRemove(item)}
        >
          ×
        </button>
      </div>
      {item.quote && item.quote !== reading && (
        <p className="pb-1 pr-2 text-ink-muted">
          Read as: {reading.charAt(0).toLowerCase() + reading.slice(1)}
        </p>
      )}
      {count === 1 && (
        <StrengthPicker item={item} text={text} locked={locked} onSetStrength={onSetStrength} />
      )}
    </li>
  );
}

export function YourBrief({
  profile,
  evidence,
  names,
  locked,
  onRemove,
  onSetStrength,
  onDetails,
}: {
  profile: Profile | undefined;
  evidence: readonly LoggedEvidence[];
  names: NameOf;
  locked: boolean;
  onRemove: (item: LoggedEvidence) => void;
  onSetStrength: (evidenceId: string, strength: Strength) => void;
  onDetails: () => void;
}) {
  return (
    <div className="my-5 border-y border-line py-3">
      <div className="flex items-center justify-between">
        <h3 className="label-utility text-ink-muted">Your brief</h3>
        <button className={`${linkBtn} min-h-11`} onClick={onDetails}>
          Edit details
        </button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {briefFacts(profile).map((fact, i) => (
          <span key={i} className="border border-line bg-paper px-2 py-2">
            {fact}
          </span>
        ))}
        {!profile?.layout && (
          <button
            className="min-h-11 border border-dashed border-line-strong px-2"
            onClick={onDetails}
          >
            + layout
          </button>
        )}
      </div>
      <ul data-testid="evidence-chips" className="mt-2 flex flex-wrap gap-2">
        {groupEvidence(evidence).map(({ item, count }) => (
          <EvidenceChip
            key={item.id}
            item={item}
            count={count}
            names={names}
            locked={locked}
            onRemove={onRemove}
            onSetStrength={onSetStrength}
          />
        ))}
      </ul>
    </div>
  );
}
