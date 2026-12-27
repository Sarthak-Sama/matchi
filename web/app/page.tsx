import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LIFESTYLE_AXES, LIFESTYLE_AXIS_IDS, OVERALL_WEIGHTS } from "@tokyo/shared";

import { Rooftops } from "./components/Scene";
import { Poster } from "./components/landing/Poster";
import { Daybook } from "./components/landing/Daybook";
import "./daybook.css";
import { Coverage } from "./components/landing/Coverage";
import { Statement } from "./components/landing/Statement";
import { MethodSequence } from "./components/landing/MethodSequence";

import { billingSettings } from "../lib/billingSettings";
import { LegalLinks } from "./legal/LegalLinks";
import { AXIS_EVIDENCE } from "./components/landing/tokyo-localities";

export const metadata: Metadata = {
  title: "Matchi Agent — Tokyo neighborhood finder",
  description:
    "Build a Tokyo neighborhood shortlist with Matchi Agent. Compare commutes, estimated rent and everyday life across the 23 wards.",
};

const LIMITS = [
  {
    title: "Rent estimates",
    body: "Matchi models rent by neighborhood and layout from public statistics. Check current listings for actual prices.",
  },
  {
    title: "Weekday commutes",
    body: "Metro, Toei, Rinkai and Tsukuba Express use published timetables. JR and private rail times are estimates. Live delays aren’t included.",
  },
  {
    title: "Local coverage",
    body: "A low-confidence label means the area has limited data. Check the details before signing a lease.",
  },
];

export default async function Landing({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (params["dest"] !== undefined || params["destLabel"] !== undefined) {
    const forwarded = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === "string") forwarded.set(key, value);
      else if (Array.isArray(value) && value[0] !== undefined) forwarded.set(key, value[0]);
    }
    redirect(`/find?${forwarded.toString()}`);
  }

  return (
    <>
      <main id="main">
        <Poster />
        <Daybook
          details={
            <>
              <MethodSequence />
              <p className="mt-4 text-sm leading-snug text-ink-muted sm:text-base">
                Quick search score · Affordability {OVERALL_WEIGHTS.affordability * 100}% · Commute{" "}
                {OVERALL_WEIGHTS.commute * 100}% · Daily life {OVERALL_WEIGHTS.lifestyle * 100}%.
              </p>
            </>
          }
          coverage={
            <div className="max-w-3xl py-6">
              <Coverage
                limits={
                  <dl className="mt-6 grid gap-5">
                    {LIMITS.map((limit) => (
                      <div key={limit.title}>
                        <dt className="font-serif text-2xl tracking-editorial">{limit.title}</dt>
                        <dd className="mt-1 max-w-lg text-sm leading-relaxed text-ink-muted">
                          {limit.body}
                        </dd>
                      </div>
                    ))}
                  </dl>
                }
                counts={
                  <ul aria-label="Tokyo data coverage" className="divide-y divide-line">
                    {LIFESTYLE_AXIS_IDS.map((id) => {
                      const evidence = AXIS_EVIDENCE[id];
                      if (!evidence) return null;
                      return (
                        <li
                          key={id}
                          className="group flex items-center gap-2 py-1 sm:py-2.5 transition-colors hover:bg-sage/70"
                        >
                          <span className="font-serif text-lg leading-tight tracking-editorial sm:text-xl">
                            {LIFESTYLE_AXES[id].label}
                          </span>
                          <span className="ml-auto text-right text-xs text-ink-muted">
                            <span className="block font-mono text-sm font-medium text-vermilion-deep">
                              {evidence.count.toLocaleString("en-US")}
                            </span>
                            {evidence.unit}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                }
              />
            </div>
          }
        >
          <Statement />
        </Daybook>
      </main>
      <footer className="wrap pb-24">
        <Rooftops train panoramic />

        <p className="mt-6 text-xs leading-relaxed text-ink-muted">
          Matchi 街 · Sources include OpenStreetMap, MLIT, e-Stat and ODPT. See your results for
          source dates.
        </p>
        {billingSettings() && <LegalLinks className="mt-3" />}
      </footer>
    </>
  );
}
