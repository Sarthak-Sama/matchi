import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { accountSettings } from "../../lib/accountSettings";
import { billingSettings } from "../../lib/billingSettings";
import { AccountPage } from "../agent/components/account/AccountPage";

export const metadata: Metadata = { title: "Your account · Matchi", robots: { index: false } };

export default function Page() {
  if (!accountSettings()) notFound();
  return <AccountPage hasPlans={billingSettings() !== null} />;
}
