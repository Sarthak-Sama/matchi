"use client";

import type { DoorsView, LookSite, LookStop, LookView } from "@tokyo/shared";
import { useState, type ReactNode } from "react";

import { plural } from "../../lib/homes";
import { btn, linkBtn } from "../ui";

const pagesOf = ({ pages, left }: LookSite): string =>
  left > 1 ? `${pages} of ${pages + left} pages` : plural(pages, "page");

const names = (sites: readonly LookSite[]): string => {
  const all = sites.map((site) => site.name);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};

// Reading ended with pages left that may still be read today.
const hasMore = ({ reading, stopped }: LookSite): boolean =>
  !reading && (stopped === "page_limit" || stopped === "time");

// How the live look goes, above the homes it brings.
export function LookStatus({
  look,
  fitting,
  onReadMore,
}: {
  look: LookView | null;
  fitting: number;
  onReadMore: () => void;
}) {
  if (!look) return null;
  const reading = look.sites.filter((site) => site.reading);
  const more = look.sites.filter(hasMore);
  const isReading = look.state === "waiting" || (look.state === "reading" && reading.length > 0);
  const canReadMore = look.state === "done" && more.length > 0;
  let said = "";
  if (isReading) said = "Reading more sites for you.";
  else if (look.state === "done" && look.sites.length > 0) said = "I’ve finished reading.";
  return (
    <div className="text-sm">
      {/* The counts change every few seconds, so only the start and the end are read out. */}
      <p role="status" className="sr-only">
        {said}
      </p>
      {isReading && (
        <div className="tnum border-l-2 border-moss pl-3">
          {reading.length === 0 && <p>Starting to read more sites…</p>}
          {reading.map((site) => (
            <p key={site.site}>
              Reading {site.name}
              {site.pages > 0 && `, ${pagesOf(site)}`}
            </p>
          ))}
          <p className="text-ink-muted">
            {plural(fitting, "home fits", "homes fit")} so far. This stops if you close the page.
          </p>
        </div>
      )}
      {canReadMore && (
        <p className="border-l-2 border-line-strong pl-3">
          {names(more)} {more.length === 1 ? "has" : "have"} more pages than I read.{" "}
          <button className={`${linkBtn} min-h-11 text-sm`} onClick={onReadMore}>
            Read more
          </button>
        </p>
      )}
    </div>
  );
}

const STOP_WORDS: Record<LookStop, string> = {
  time: "I stopped after six minutes. There are more pages",
  page_limit: "I stopped there. There are more pages",
  day_limit: "I’ve read as many pages as I may in a day",
  not_wanted: "I stopped when the page was closed",
  not_allowed: "it’s switched off now",
  robots: "its rules close the next page to programs",
  paused: "it asked me to stop, so I’m leaving it alone for a day",
  refused: "it asked me to stop, so I’m leaving it alone for a day",
  already_opened: "I opened its pages earlier today",
  gone: "the next page is gone",
  failed: "it didn’t answer",
};

function LookLines({ sites }: { sites: readonly LookSite[] }) {
  return (
    <ul className="mt-2">
      {sites.map((site) => (
        <li key={site.site} className="tnum border-t border-line py-2 text-xs text-ink-muted">
          {site.name}: {site.pages === 0 ? "no new pages" : `${pagesOf(site)} read`} for this search
          {site.stopped && `; ${STOP_WORDS[site.stopped]}`}.
        </li>
      ))}
    </ul>
  );
}

type Looked = DoorsView["looked"][number];

function ago(at: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

const counted = ({ rooms, at }: Looked, noun: string): string =>
  `${rooms} ${rooms === 1 ? noun : `${noun}s`} · ${ago(at)}`;

function ReadLine({ line }: { line: Looked }) {
  return (
    <li className="border-t border-line py-2 font-mono text-xs">
      {line.site} · {counted(line, "room")}
      {line.unread !== null &&
        line.unread > 0 &&
        ` · ${plural(line.unread, "page")} or more not read yet`}
    </li>
  );
}

function ClosedSite({
  site,
  url,
  covers,
  found,
}: DoorsView["open"][number] & { found: Looked | undefined }) {
  return (
    <li className="border-t border-line">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="group flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2"
      >
        <span className="font-mono text-xs">
          {site} · {found ? counted(found, "home") : "not read yet"}
        </span>
        <span className="text-sm font-medium underline decoration-line-strong underline-offset-[3px] group-hover:decoration-ink">
          Open {site} <span aria-hidden="true">↗</span>
          <span className="sr-only"> in a new tab</span>
        </span>
      </a>
      <p className="pb-2 text-xs text-ink-muted">{covers}</p>
    </li>
  );
}

function AgentMessage({ ja, en }: DoorsView["agentMessage"]) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(ja);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <section className="mt-6">
      <h3 className="text-sm font-semibold">Ask an agent</h3>
      <p
        lang="ja"
        className="mt-2 whitespace-pre-wrap break-words border-l border-line-strong pl-3 text-sm leading-6"
      >
        {ja}
      </p>
      <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-5 text-ink-muted">{en}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className={btn} onClick={() => void copy()}>
          Copy the Japanese message
        </button>
        <span role="status" className="text-xs">
          {copied === "yes" && "Copied"}
          {copied === "failed" && "Your browser blocked the clipboard. Select the message to copy."}
        </span>
      </div>
    </section>
  );
}

export function Doors({
  view,
  look,
  hasExtension,
  installUrl,
  screenshot,
  children,
}: {
  view: DoorsView;
  look: LookView | null;
  hasExtension: boolean;
  installUrl?: string;
  // The paste box, shown to people without the extension.
  children?: ReactNode;
  screenshot?: ReactNode;
}) {
  const closed = new Set(view.open.map((door) => door.site));
  const read = view.looked.filter((line) => !closed.has(line.site));
  return (
    <section aria-labelledby="where-i-looked" className="border-t border-line-strong pt-4">
      <h2 id="where-i-looked" className="text-sm font-semibold">
        Where I looked
      </h2>
      {read.length > 0 && (
        <ul className="mt-2">
          {read.map((line) => (
            <ReadLine key={`${line.site} ${line.at}`} line={line} />
          ))}
        </ul>
      )}
      {look && !look.sites.some((site) => site.reading) && look.sites.length > 0 && (
        <LookLines sites={look.sites} />
      )}
      {view.open.length > 0 && (
        <>
          <p className="mt-3 text-sm text-ink-muted">
            These sites don’t let me read them, so you’ll have to open them.
          </p>
          <ul className="mt-2">
            {view.open.map((door) => (
              <ClosedSite
                key={door.url}
                {...door}
                found={view.looked.find((line) => line.site === door.site)}
              />
            ))}
          </ul>
        </>
      )}
      {!hasExtension && (
        <div className="border-t border-line pt-3">
          <p className="text-sm">
            Add Matchi to your browser, and pages you open are read for you.{" "}
            {installUrl && (
              <a href={installUrl} className={linkBtn} target="_blank" rel="noopener noreferrer">
                Get it
              </a>
            )}
          </p>
          {children && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-[3px]">
                or copy the page and paste it here
              </summary>
              {children}
            </details>
          )}
        </div>
      )}
      {screenshot && (
        <details className="border-t border-line">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-[3px]">
            A screenshot works too
          </summary>
          {screenshot}
        </details>
      )}
      <AgentMessage {...view.agentMessage} />
    </section>
  );
}
