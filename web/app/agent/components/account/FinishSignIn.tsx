"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { finishLinkUrl } from "../../../../lib/account";
import { btnPrimary } from "../ui";
import { AccountFrame } from "./AccountFrame";

// Where the emailed link leads. Mail scanners open links, and opening the real one uses it up, so
// only a tap goes there. The key comes after the "#", which browsers send to no server.
export function FinishSignIn() {
  const [token, setToken] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function readLink() {
      const found = new URLSearchParams(window.location.hash.slice(1)).get("token");
      setMissing(!found);
      if (!found) return;
      setToken(found);
      setBusy(false);
      // Kept out of the history and of the page count.
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
    readLink();
    // The link opened again where this page already is changes only the part after the "#".
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);

  return (
    <AccountFrame>
      <h1 className="font-serif text-4xl tracking-editorial sm:text-5xl">Finish signing in</h1>
      {missing && !token ? (
        <>
          <p className="mt-4">
            This page needs the link from your email. Open it from there again, or ask for a new
            one.
          </p>
          <Link href="/sign-in" className={`${btnPrimary} mt-6`}>
            Ask for a new link
          </Link>
        </>
      ) : (
        <>
          <p className="mt-4">One more tap and you’re in.</p>
          <button
            type="button"
            disabled={!token || busy}
            className={`${btnPrimary} mt-6 w-full sm:w-auto`}
            onClick={() => {
              if (!token) return;
              setBusy(true);
              window.location.assign(finishLinkUrl(token, window.location.origin));
            }}
          >
            Sign in to Matchi
          </button>
        </>
      )}
    </AccountFrame>
  );
}
