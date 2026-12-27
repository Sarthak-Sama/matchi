import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { accountSettings } from "../../lib/accountSettings";
import { SignIn } from "../agent/components/account/SignIn";

export const metadata: Metadata = { title: "Sign in · Matchi", robots: { index: false } };

export default function Page() {
  if (!accountSettings()) notFound();
  return <SignIn />;
}
