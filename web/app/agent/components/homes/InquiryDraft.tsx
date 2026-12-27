"use client";
import { useEffect, useRef, useState } from "react";
import type { HomeCard, HomeInquiry } from "@tokyo/shared";

import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { scrollInPane } from "../../lib/scroll";
import { btn, btnPrimary } from "../ui";

const HEADING = "text-xl font-semibold tracking-tight outline-none";
const MESSAGE =
  "mt-1.5 rounded-xl border border-line bg-paper-soft p-3 text-sm leading-relaxed whitespace-pre-line wrap-anywhere";

type Copied = { language: "Japanese" | "English"; done: boolean } | null;

function CopyResult({ copied }: { copied: Copied }) {
  return (
    <p role="status" className="mt-2 text-[13px] empty:hidden">
      {copied?.done && `Copied the ${copied.language}. Paste it into your email or their form.`}
      {copied?.done === false &&
        "Your browser blocked the clipboard. Select the message to copy it."}
    </p>
  );
}

/** A message to whoever rents the home out. The person sends it; Matchi can't. */
export function InquiryDraft({
  inquiry,
  card,
  startHere = false,
}: {
  inquiry: HomeInquiry;
  card: HomeCard;
  startHere?: boolean;
}) {
  const [copied, setCopied] = useState<Copied>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!startHere || !heading.current) return;
    scrollInPane(heading.current, "instant");
    heading.current.focus({ preventScroll: true });
  }, [startHere]);

  async function copy(language: "Japanese" | "English", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ language, done: true });
    } catch {
      setCopied({ language, done: false });
    }
  }

  return (
    <section>
      <h3 ref={heading} tabIndex={-1} className={HEADING}>
        Message to send
      </h3>
      <p className="mt-1 text-sm text-ink-muted">
        It asks what the advert leaves out. Matchi never sends it: copy it, or use the form on the
        home’s own page.
      </p>
      <div className="@container">
        <div className="mt-3 grid gap-4 @lg:grid-cols-2">
          <div>
            <h4 className="text-sm font-semibold">Japanese</h4>
            <p lang="ja" className={MESSAGE}>
              {inquiry.ja}
            </p>
          </div>
          <div>
            <h4 className="text-sm font-semibold">The same in English</h4>
            <p className={MESSAGE}>
              <JaText text={inquiry.en} />
            </p>
          </div>
        </div>
      </div>
      {inquiry.leftOut.length > 0 && (
        <p className="mt-2 text-[13px] text-ink-muted">
          I left out {inquiry.leftOut.map((wish) => `“${wish}”`).join(", ")}, because it may say
          something about you or about who lives there. Add it yourself if you want them to know.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnPrimary}
          onClick={() => void copy("Japanese", inquiry.ja)}
        >
          Copy the Japanese
        </button>
        <button type="button" className={btn} onClick={() => void copy("English", inquiry.en)}>
          Copy the English
        </button>
        {card.sourceUrl && (
          <a href={card.sourceUrl} target="_blank" rel="noopener noreferrer" className={btn}>
            Open on {card.sourceName}
            <ExternalLinkIcon className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
      <CopyResult copied={copied} />
    </section>
  );
}

export function ViewingChecklist({ checks }: { checks: readonly string[] }) {
  return (
    <section>
      <h3 className={HEADING}>Check at the viewing</h3>
      {checks.length === 0 && (
        <p className="mt-2 text-sm">Nothing about this home stands out as needing a closer look.</p>
      )}
      <ul className="mt-2 divide-y divide-line border-y border-line text-sm leading-relaxed empty:hidden">
        {checks.map((check) => (
          <li key={check} className="grid grid-cols-[1.4rem_1fr] py-2.5">
            <span aria-hidden className="mt-1 size-3 rounded-[3px] border border-line-strong" />
            {check}
          </li>
        ))}
      </ul>
    </section>
  );
}
