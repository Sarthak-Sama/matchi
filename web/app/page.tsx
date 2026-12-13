import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Masthead } from "./components/Masthead";
import { IndexBand } from "./components/landing/IndexBand";
import {
  HeroSection,
  LandingFooter,
  LimitsSection,
  MeasuresSection,
  MethodSection,
  StartSection,
} from "./components/landing/LandingSections";

export const metadata: Metadata = {
  title: "Matchi — Meet your Matchi",
  description:
    "Find the Tokyo neighborhood that fits your life. Matchi compares commute, modeled rent, and everyday rhythm — and shows the compromise before you sign anything.",
};

type SearchParams = Record<string, string | string[] | undefined>;

function redirectDeepLinkToFind(params: SearchParams): void {
  if (params["dest"] === undefined && params["destLabel"] === undefined) return;
  const forwarded = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") forwarded.set(key, value);
    else if (Array.isArray(value) && value[0] !== undefined) forwarded.set(key, value[0]);
  }
  redirect(`/find?${forwarded.toString()}`);
}

export default async function Landing({
  searchParams,
}: {
  readonly searchParams: Promise<SearchParams>;
}) {
  redirectDeepLinkToFind(await searchParams);

  return (
    <div className="min-h-screen">
      <Masthead variant="landing" />

      <main>
        <HeroSection />
        <IndexBand />
        <MethodSection />
        <MeasuresSection />
        <LimitsSection />
        <StartSection />
      </main>

      <LandingFooter />
    </div>
  );
}
