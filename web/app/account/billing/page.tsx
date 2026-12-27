import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { accountSettings } from "../../../lib/accountSettings";
import { billingSettings } from "../../../lib/billingSettings";
import { BillingPage } from "./BillingPage";

export const metadata: Metadata = { title: "Plan and payment · Matchi", robots: { index: false } };

export default function Page() {
  if (!accountSettings()) notFound();
  return <BillingPage isOn={billingSettings() !== null} />;
}
