"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { onLeftElsewhere, saveBegun, signedInEmail, type Saved } from "../../../../lib/account";
import type { AccountSettings } from "../../../../lib/accountSettings";

type Session =
  | { status: "off" | "loading" | "anonymous" | "unknown" }
  // saved: what became of the conversation begun here before signing in.
  | { status: "signed_in"; email: string; saved: Saved };

export type AccountState = Session & { google: boolean };

const AccountContext = createContext<AccountState>({ status: "off", google: false });

export const useAccount = (): AccountState => useContext(AccountContext);

async function findSession(): Promise<Session> {
  try {
    const email = await signedInEmail();
    if (email === null) return { status: "anonymous" };
    return { status: "signed_in", email, saved: await saveBegun() };
  } catch {
    return { status: "unknown" };
  }
}

function reloadIfRestored(event: PageTransitionEvent): void {
  if (event.persisted) window.location.reload();
}

export function AccountProvider({
  settings,
  children,
}: {
  settings: AccountSettings | null;
  children: ReactNode;
}) {
  const on = settings !== null;
  const [session, setSession] = useState<Session>({ status: on ? "loading" : "off" });
  const asked = useRef(false);

  useEffect(() => {
    if (!on || asked.current) return;
    asked.current = true;
    void findSession().then(setSession);
  }, [on]);

  useEffect(() => {
    if (!on) return;
    const stop = onLeftElsewhere();
    // Going back after signing out must not show the account's page as it was.
    window.addEventListener("pageshow", reloadIfRestored);
    return () => {
      stop();
      window.removeEventListener("pageshow", reloadIfRestored);
    };
  }, [on]);

  return (
    <AccountContext.Provider value={{ ...session, google: settings?.google ?? false }}>
      {children}
    </AccountContext.Provider>
  );
}
