import Link from "next/link";

import { useAccount } from "./AccountProvider";

export function AccountLink({ className }: { className: string }) {
  const { status } = useAccount();
  if (status === "off" || status === "loading") return null;
  const signedIn = status === "signed_in";
  return (
    <Link href={signedIn ? "/account" : "/sign-in"} className={className}>
      {signedIn ? "Your account" : "Sign in"}
    </Link>
  );
}
