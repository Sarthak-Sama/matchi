import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import Script from "next/script";
import { Archivo, IBM_Plex_Mono, Newsreader } from "next/font/google";

import "./globals.css";
import { ExperienceFrame } from "./components/ExperienceFrame";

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

const COMPANION_SCRIPT_URL = "https://perxona-site-companion.vercel.app/sdk/operator.js";
const COMPANION_VOICE_ID = "CwhRBWXzGAHq8TQ4Fs17";

export const metadata: Metadata = {
  title: "Matchi — Find the Tokyo neighborhood that fits your life",
  description:
    "Meet your Matchi. Compare Tokyo neighborhoods by commute, modeled rent, and everyday rhythm — quietness, groceries, dining, and more — not just listings.",
  icons: {
    icon: "/favicon.ico",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${archivo.variable} ${plexMono.variable}`}>
      <body>
        <ExperienceFrame>{children}</ExperienceFrame>
        <Script
          src={COMPANION_SCRIPT_URL}
          data-voice={COMPANION_VOICE_ID}
          strategy="afterInteractive"
        />
        <Analytics />
      </body>
    </html>
  );
}
