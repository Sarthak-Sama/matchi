import { cookies } from "next/headers";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import { Archivo, IBM_Plex_Mono, Newsreader } from "next/font/google";

import "./globals.css";
import { AccountProvider } from "./agent/components/account/AccountProvider";
import { ExperienceFrame } from "./components/ExperienceFrame";
import { accountSettings } from "../lib/accountSettings";

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-newsreader",
  style: ["normal", "italic"],
  axes: ["opsz"],
  display: "swap",
});

const archivo = Archivo({
  subsets: ["latin"],
  variable: "--font-archivo",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  variable: "--font-plex-mono",
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Matchi — Find the Tokyo neighborhood that fits your life",
  description:
    "Meet your Matchi. Compare Tokyo neighborhoods by commute, modeled rent, and everyday rhythm — quietness, groceries, dining, and more — not just listings.",
  other: { "page-type": "software", "site-kind": "software" },
  openGraph: {
    title: "Matchi · Tokyo neighborhood finder",
    description: "Compare Tokyo neighborhoods by rent, commute and everyday life.",
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/favicon.ico",
    apple: "/icon-192.png",
  },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const night = (await cookies()).get("matchi-sky")?.value === "night";
  const accounts = accountSettings();
  return (
    <html
      data-theme={night ? "night" : "day"}
      data-type="software"
      data-accounts={accounts ? "on" : undefined}
      lang="en"
      className={`${newsreader.variable} ${archivo.variable} ${plexMono.variable}`}
    >
      <body>
        <AccountProvider settings={accounts}>
          <ExperienceFrame initialNight={night}>{children}</ExperienceFrame>
        </AccountProvider>
        <Analytics />
      </body>
    </html>
  );
}
