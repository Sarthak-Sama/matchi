"use client";

import type { DoorsView } from "@tokyo/shared";
import { useState, type ReactNode } from "react";

import { btn, linkBtn } from "../ui";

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
      {line.unread !== null && line.unread > 0 && ` · ${line.unread} not read yet`}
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
  hasExtension,
  installUrl,
  children,
}: {
  view: DoorsView;
  hasExtension: boolean;
  installUrl?: string;
  // The paste box, shown to people without the extension.
  children?: ReactNode;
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
      <AgentMessage {...view.agentMessage} />
    </section>
  );
}
