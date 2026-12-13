import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LIFESTYLE_AXES, LIFESTYLE_AXIS_IDS, OVERALL_WEIGHTS } from "@tokyo/shared";

import { Railway } from "./components/Railway";
import { Poster } from "./components/landing/Poster";
import { IndexBand } from "./components/landing/IndexBand";
import { MethodSequence } from "./components/landing/MethodSequence";

import { QuickSearch, StartButton } from "./components/landing/StartButton";
import { AXIS_EVIDENCE } from "./components/landing/tokyo-localities";

export const metadata: Metadata = {
  title: "Matchi Agent — Tokyo neighborhood finder",
  description:
    "Build a Tokyo neighborhood shortlist with Matchi Agent. Compare commutes, estimated rent and everyday life across the 23 wards.",
};

const LIMITS = [
  {
    title: "These are not listings",
    body: "Rent is modeled from public statistics for an area and a layout, not scraped from an agent's window. Treat the range as the shape of a neighborhood's market, then go and check real ones.",
  },
  {
    title: "The commute is a typical weekday",
    body: "Ride times on Tokyo Metro, Toei, Rinkai and Tsukuba Express come from published timetables. JR and private lines are estimated from the rail network. Nothing is live: it will not know about your delayed train, and it does not promise a seat.",
  },
  {
    title: "Confidence is shown, not hidden",
    body: "Some areas rest on thin data. Where that is true Matchi marks the estimate as low confidence.",
  },
] as const;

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
    <div className="min-h-screen">
      <main id="main">
        <Poster />
        <section id="method" aria-labelledby="method-heading">
          <IndexBand />
          <div className="wrap py-16 lg:py-24">
            <p className="route-label">How it works</p>
            <h2 id="method-heading" className="display-heading mt-5">
              Shibuya by <em>8:30.</em>
            </h2>
            <MethodSequence />
            <p className="mt-7 max-w-2xl text-sm leading-relaxed text-ink-muted">
              Quick search scores combine affordability ({OVERALL_WEIGHTS.affordability * 100}%),
              commute ({OVERALL_WEIGHTS.commute * 100}%) and everyday life (
              {OVERALL_WEIGHTS.lifestyle * 100}
              %).
            </p>
          </div>
        </section>
        <section
          id="data"
          className="border-t border-line bg-paper-soft"
          aria-labelledby="measures-heading"
        >
          <div className="wrap py-16 lg:py-20">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,13fr)] lg:gap-16">
              <div>
                <p className="label-utility text-vermilion-deep">What it measures</p>
                <h2 id="measures-heading" className="display-heading mt-4">
                  Everyday life, <em>counted.</em>
                </h2>
                <p className="mt-5 max-w-sm text-[15px] leading-relaxed text-ink-muted">
                  Pick up to five things your week actually depends on and weigh each one — low,
                  medium, high, or essential. Matchi scores every area against them from open map
                  data, counted within walking distance of the station. These counts cover all 23
                  wards.
                </p>
              </div>

              <div>
                <ul className="border-t border-line">
                  {LIFESTYLE_AXIS_IDS.map((id, index) => {
                    const evidence = AXIS_EVIDENCE[id];
                    return (
                      <li
                        key={id}
                        className="group flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line py-4 transition-colors duration-200 hover:bg-sage/60 motion-reduce:transition-none sm:flex-nowrap sm:gap-x-6"
                      >
                        <span className="w-6 shrink-0 font-mono text-[11px] text-stone transition-colors duration-200 group-hover:text-vermilion-deep motion-reduce:transition-none">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="font-serif text-[1.35rem] leading-snug tracking-editorial">
                          {LIFESTYLE_AXES[id].label}
                        </span>

                        {evidence && (
                          <span className="ml-auto flex shrink-0 items-baseline gap-2 text-ink-muted">
                            <span className="font-mono text-[13px] tnum transition-colors duration-200 group-hover:text-vermilion-deep motion-reduce:transition-none">
                              {evidence.count.toLocaleString("en-US")}
                            </span>
                            <span className="text-[12px]">{evidence.unit}</span>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="limits-heading" className="border-t border-line-strong bg-ink">
          <div className="wrap py-16 lg:py-20">
            <div>
              <p className="label-utility text-sage">Data limits</p>
              <h2 id="limits-heading" className="display-heading mt-4 text-paper">
                Before you sign a lease.
              </h2>
            </div>

            <dl className="mt-12 grid gap-x-10 gap-y-9 sm:grid-cols-3">
              {LIMITS.map((limit) => (
                <div key={limit.title}>
                  <dt className="border-t border-sage/30 pt-4 font-serif text-[1.3rem] leading-snug font-medium tracking-editorial text-paper">
                    {limit.title}
                  </dt>
                  <dd className="mt-3 text-[14.5px] leading-relaxed text-sage">{limit.body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-labelledby="start-heading" className="border-t border-line-strong">
          <div className="wrap pt-16 pb-8 lg:pt-20 lg:pb-12">
            <div className="mx-auto max-w-2xl text-center">
              <p className="label-utility text-vermilion-deep">Meet Matchi Agent</p>
              <h2 id="start-heading" className="mt-4 display-heading">
                Where in Tokyo will you <em>live?</em>
              </h2>
              <p className="mt-5 text-[16px] leading-relaxed text-ink-muted">
                Start a conversation with Matchi Agent. Compare areas, ask why they fit and refine
                your shortlist as you go. For a single commute and budget, try Quick search.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-7">
                <StartButton />
                <QuickSearch />
              </div>
            </div>
          </div>
          <Railway />
        </section>
      </main>

      <footer className="border-t border-line-strong bg-paper-soft">
        <div className="wrap flex flex-wrap items-baseline justify-between gap-x-8 gap-y-3 py-8">
          <p className="font-serif text-[15px] tracking-editorial">
            Matchi{" "}
            <span lang="ja" className="ml-1 text-vermilion-deep">
              街
            </span>
          </p>
          <p className="max-w-xl text-[12px] leading-relaxed text-ink-muted">
            Built on OpenStreetMap, MLIT real-estate and land-price data, e-Stat official
            statistics, and ODPT transit data. Every source and its vintage is listed with your
            results.
          </p>
        </div>
      </footer>
    </div>
  );
}
