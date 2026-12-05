import type { AreaProfile } from "../lib/types";
import type { AreaProfileState } from "../lib/useAreaProfile";

const pct = (share: number) => `${Math.round(share * 100)}%`;
const num = (n: number) => n.toLocaleString("en-US");

/** The place counts that exist, in plain words. Missing figures are left out, never shown as 0. */
export function dailyLifeParts(p: AreaProfile): string[] {
  const d = p.dailyLife;
  const parts: [string, number | undefined][] = [
    ["Daycare", d.daycare],
    ["Primary schools", d.schoolPrimary],
    ["Secondary schools", d.schoolSecondary],
    ["Hospitals", d.hospital],
    ["Library", d.library],
    ["Gyms", d.gym],
  ];
  return parts.flatMap(([label, n]) => (n === undefined ? [] : [`${label} ${String(n)}`]));
}

export function residentParts(p: AreaProfile): string[] {
  const r = p.residents;
  return [
    r.densityPerKm2 !== undefined ? `${num(r.densityPerKm2)} people per km²` : null,
    r.personsPerHousehold !== undefined ? `${r.personsPerHousehold.toFixed(1)} people per household` : null,
    r.shareUnder15 !== undefined ? `${pct(r.shareUnder15)} under 15` : null,
    r.share65Plus !== undefined ? `${pct(r.share65Plus)} aged 65+` : null,
    r.shareForeign !== undefined ? `${pct(r.shareForeign)} foreign nationals` : null,
  ].filter((x): x is string => x !== null);
}

/** "Daily life nearby" and "Residents" for the area sheet. Loading and failure show a quiet line, never an error. */
export function AreaLife({ state }: { state: AreaProfileState }) {
  if (state.status === "idle") return null;
  if (state.status === "loading") {
    return <p className="text-xs text-ink-muted" aria-live="polite">Loading daily-life details…</p>;
  }
  if (state.status === "error") {
    return <p className="text-xs text-ink-muted">Daily-life details aren’t available right now.</p>;
  }
  const life = dailyLifeParts(state.profile);
  const residents = residentParts(state.profile);
  if (life.length === 0 && residents.length === 0) return null;
  const { walkMinutes } = state.profile.catchment;
  return (
    <section className="border-t border-line pt-4">
      {life.length > 0 && (
        <>
          <h3 className="font-serif text-xl">Daily life nearby</h3>
          <p className="mt-2 text-sm leading-relaxed">{life.join(" · ")}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Places within about a {walkMinutes}-minute walk of typical spots in the area, from
            OpenStreetMap. Map coverage varies, so treat these as a guide.
          </p>
        </>
      )}
      {residents.length > 0 && (
        <>
          <h3 className={`font-serif text-xl ${life.length > 0 ? "mt-4" : ""}`}>Residents</h3>
          <p className="mt-2 text-sm leading-relaxed">{residents.join(" · ")}</p>
          <p className="mt-1 text-xs text-ink-muted">2020 census.</p>
        </>
      )}
    </section>
  );
}
