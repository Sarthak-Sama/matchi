"use client";
import { groupEvidence } from "../lib/derive";
import { describeEvidence, makeNameOf } from "../lib/evidence";
import { yen } from "../lib/format";
import type { AgentController } from "../lib/useAgent";
import type { Strength } from "../lib/types";
import { linkBtn } from "./ui";
const STRENGTHS: Strength[] = ["weak", "normal", "strong"];

export function YourBrief({ agent, onDetails }: { agent: AgentController; onDetails: () => void }) {
  const profile = agent.view?.profile;
  const names = makeNameOf(agent.view?.recommendation?.shortlist ?? []);
  const facts = [
    profile?.anchors[0]?.label,
    profile?.commuteCap ? `≤ ${profile.commuteCap.value} min` : null,
    profile?.budget ? yen(profile.budget.value) : null,
    profile?.layout,
  ];
  return (
    <div className="my-5 border-y border-line py-3">
      <div className="flex items-center justify-between">
        <h3 className="label-utility text-ink-muted">Your brief</h3>
        <button className={`${linkBtn} min-h-11`} onClick={onDetails}>
          Edit details
        </button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {facts.filter(Boolean).map((fact, i) => (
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
        {groupEvidence(agent.view?.evidence ?? []).map(({ item, count }) => {
          const reading = describeEvidence(item, names);
          const text = item.quote ?? reading;
          const locked = agent.busy || agent.streaming;
          return (
            <li key={item.id} className="max-w-full border border-line bg-sage/40 pl-2 text-xs">
              <div className="flex items-center">
                <span className="break-words">
                  {text}
                  {count > 1 ? ` ×${count}` : ""}
                </span>
                <button
                  className="min-h-11 min-w-11 shrink-0 text-ink-muted hover:text-brick"
                  disabled={locked}
                  aria-label={`Remove: ${text}`}
                  onClick={() => void agent.removeEvidence(item)}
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
                <div
                  role="group"
                  aria-label={`How strongly: ${text}`}
                  className="flex gap-1 pb-1 pr-2"
                >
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
                        if (item.strength !== strength)
                          void agent.setEvidenceStrength(item.id, strength);
                      }}
                    >
                      {strength}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
