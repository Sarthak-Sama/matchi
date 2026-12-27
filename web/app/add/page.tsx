import type { Metadata } from "next";

import { AddShared } from "./AddShared";

export const metadata: Metadata = {
  title: "Add a home · Matchi",
  manifest: "/manifest.webmanifest",
};

export default function AddPage() {
  return <AddShared />;
}
