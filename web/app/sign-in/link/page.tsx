import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { accountSettings } from "../../../lib/accountSettings";
import { FinishSignIn } from "../../agent/components/account/FinishSignIn";

export const metadata: Metadata = { title: "Finish signing in · Matchi", robots: { index: false } };

export default function Page() {
  if (!accountSettings()) notFound();
  return <FinishSignIn />;
}
