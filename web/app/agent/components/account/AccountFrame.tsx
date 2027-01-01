import Link from "next/link";
import type { ReactNode } from "react";

import { Brand } from "../../../components/Masthead";
import { SkipLink } from "../../../components/SkipLink";

export function AccountFrame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line">
        <SkipLink />
        <div className="mx-auto flex h-17 max-w-[1360px] items-center justify-between px-5 sm:px-8">
          <Brand />
          <Link
            href="/agent"
            className="inline-flex min-h-11 items-center rounded-full border-[1.5px] border-current px-4 text-[13px] font-semibold hover:bg-ink hover:text-paper sm:px-5 sm:text-[15px]"
          >
            Matchi Agent
          </Link>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-2xl px-5 pt-8 pb-32 sm:px-8 sm:pt-12">
        {children}
      </main>
    </div>
  );
}
