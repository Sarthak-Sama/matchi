import type { Metadata } from "next";

import { SavedPage } from "./SavedPage";

export const metadata: Metadata = { title: "Saved homes · Matchi", robots: { index: false } };

export default function Page() {
  return <SavedPage />;
}
