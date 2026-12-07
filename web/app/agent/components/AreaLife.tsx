import type { AreaProfileState } from "../lib/useAreaProfile";
import { areaLifeSections } from "../lib/areaLife";
import { JaText } from "../../components/JaText";

export function AreaLife({ state }: { state: AreaProfileState }) {
  if (state.status === "idle") return null;
  if (state.status === "loading") {
    return (
      <p className="text-xs text-ink-muted" aria-live="polite">
        Loading daily-life details…
      </p>
    );
  }
  if (state.status === "error") {
    return <p className="text-xs text-ink-muted">Daily-life details aren’t available right now.</p>;
  }
  const sections = areaLifeSections(state.profile);
  if (sections.length === 0) return null;
  return (
    <section className="space-y-4 border-t border-line pt-4">
      {sections.map((section) => (
        <div key={section.title}>
          <h3 className="font-serif text-xl">{section.title}</h3>
          {section.lines.map((line) => (
            <p key={line} className="mt-2 text-sm leading-relaxed">
              <JaText text={line} />
            </p>
          ))}
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">{section.note}</p>
        </div>
      ))}
    </section>
  );
}
