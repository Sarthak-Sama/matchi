import type { AreaConfidence } from "../lib/types";

const RENT_CONFIDENCE_TEXT: Record<AreaConfidence["rent"], string> = {
  near_price_point: "Rent estimate: based on nearby listings’ prices",
  distant_price_point: "Rent estimate: based on prices a little further away",
  ward_fallback: "Rent estimate: rough, from ward-wide averages",
};

export function ConfidenceNotes({
  confidence,
  similarCount,
}: {
  confidence: AreaConfidence;
  similarCount: number;
}) {
  return (
    <section>
      <h3 className="font-serif text-xl">How sure is this?</h3>
      <ul className="mt-3 space-y-2 text-xs leading-relaxed text-ink-muted">
        <li>{RENT_CONFIDENCE_TEXT[confidence.rent]}</li>
        {confidence.access && <li>Station access data: {confidence.access}</li>}
        <li>Commute could be ± {Math.round(confidence.commuteBandMinutes)} min</li>
        {confidence.lateReturnNotCovered && <li>Last-train times not checked</li>}
        {similarCount > 0 && <li>{similarCount} similar areas nearby</li>}
      </ul>
    </section>
  );
}
