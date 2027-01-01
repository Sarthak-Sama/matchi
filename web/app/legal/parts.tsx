import type { ReactNode } from "react";

import { FACT_NAMES, type BillingSettings, type OwnerFact } from "../../lib/billingSettings";
import { AccountFrame } from "../agent/components/account/AccountFrame";
import { LegalLinks } from "./LegalLinks";

export function Missing({ children }: { children: ReactNode }) {
  return (
    <mark className="rounded bg-warning px-1.5 py-0.5 text-ink [box-decoration-break:clone]">
      {children}
    </mark>
  );
}

export function Fact({
  settings,
  fact,
  ja = false,
}: {
  settings: BillingSettings;
  fact: OwnerFact;
  ja?: boolean;
}) {
  const value = settings.facts[fact];
  if (value !== null) return <span className="break-words">{value}</span>;
  const names = FACT_NAMES[fact];
  return <Missing>{ja ? `［未記入：${names.ja}］` : `[Not filled in: ${names.what}]`}</Missing>;
}

export function Rows({ children }: { children: ReactNode }) {
  return <dl className="mt-3 divide-y divide-line border-y border-line">{children}</dl>;
}

export function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="py-3 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-5">
      <dt className="font-semibold">{name}</dt>
      <dd className="mt-1 min-w-0 space-y-2 leading-relaxed break-words sm:mt-0">{children}</dd>
    </div>
  );
}

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h3 className="font-serif text-2xl tracking-editorial">{title}</h3>
      <div className="mt-2 space-y-3 leading-relaxed">{children}</div>
    </section>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5">{children}</ul>;
}

export const textLink =
  "underline decoration-line-strong underline-offset-[3px] hover:decoration-ink";

function Draft({ children }: { children: ReactNode }) {
  return <p className="mt-4 rounded-2xl bg-warning p-4 text-sm font-semibold">{children}</p>;
}

// Both languages on one page, so that neither can be missed or fall behind.
export function LegalPage({
  title,
  titleJa,
  english,
  japanese,
}: {
  title: string;
  titleJa: string;
  english: ReactNode;
  japanese: ReactNode;
}) {
  const heading = "font-serif tracking-editorial";
  return (
    <AccountFrame>
      <h1 className={`${heading} text-4xl sm:text-5xl`}>{title}</h1>
      <a href="#ja" lang="ja" className={`${textLink} mt-2 inline-flex min-h-11 items-center`}>
        日本語で読む
      </a>
      <Draft>This is a draft. No lawyer has read it yet.</Draft>
      {english}
      <article lang="ja" className="mt-16 border-t-2 border-ink pt-6">
        <h2
          id="ja"
          tabIndex={-1}
          className={`${heading} scroll-mt-6 text-3xl outline-none [line-break:strict] sm:text-4xl`}
        >
          {titleJa}
        </h2>
        <Draft>これは下書きです。弁護士の確認はまだ受けていません。</Draft>
        {japanese}
      </article>
      <LegalLinks className="mt-14 border-t border-line pt-3" />
    </AccountFrame>
  );
}
