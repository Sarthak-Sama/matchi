"use client";

import type { ReadRoom } from "@tokyo/shared";
import { useState, type ClipboardEvent, type FormEvent } from "react";

import { readPaste, type PasteResult } from "../../lib/readPaste";
import { btn, field } from "../ui";

type Read = Extract<PasteResult, { state: "read" }>;

const FAILED = {
  nothing: "I couldn't find any homes there. Was it a results page? A screenshot works too.",
  wrong_page: "That doesn't look like a listing page, so I didn't read it.",
  too_big: "That page is too big to read. Copy just the list of results.",
} as const;

function summary({ rooms, unclear }: Read): string {
  const found = `Read ${rooms.length} ${rooms.length === 1 ? "home" : "homes"}.`;
  if (unclear.length === 0) return found;
  const were = unclear.length === 1 ? "was" : "were";
  return `${found} ${unclear.length} ${were} unclear, so I left ${unclear.length === 1 ? "it" : "them"} out.`;
}

const CORRECTIONS = [
  { name: "rent", label: "Rent a month (¥)", type: "number", required: true },
  { name: "layout", label: "Layout, such as 1K", type: "text", required: false },
  { name: "size", label: "Size (m²)", type: "number", required: false },
  { name: "station", label: "Nearest station", type: "text", required: false },
  { name: "walk", label: "Minutes on foot", type: "number", required: false },
] as const;

function corrected(form: FormData): ReadRoom {
  const text = (name: string) => String(form.get(name) ?? "").trim() || null;
  const number = (name: string) => (text(name) === null ? null : Number(text(name)));
  const station = text("station");
  const walk = number("walk");
  return {
    label: null,
    layout: text("layout"),
    sizeSqm: number("size"),
    tatami: null,
    rentYen: Math.round(Number(text("rent"))),
    fees: null,
    statedTotalYen: null,
    status: null,
    availableFrom: null,
    stops:
      station === null ? null : [{ station, walkMinutes: walk === null ? null : Math.round(walk) }],
    address: null,
    url: null,
    facts: null,
    bedroomsTatami: null,
    planUrl: null,
    previewUrl: null,
    photos: null,
    advertiser: null,
    updatedOn: null,
  };
}

function UnclearRow({
  row,
  onAdd,
}: {
  row: Read["unclear"][number];
  onAdd: (room: ReadRoom) => void;
}) {
  const [added, setAdded] = useState(false);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onAdd(corrected(new FormData(e.currentTarget)));
    setAdded(true);
  }

  return (
    <li className="border-t border-line py-3">
      <p className="break-words text-sm">{row.text}</p>
      <p className="mt-1 text-xs text-ink-muted">{row.why}</p>
      {added ? (
        <p role="status" className="mt-2 text-sm font-medium text-moss">
          Added with your figures.
        </p>
      ) : (
        <form onSubmit={submit} className="mt-2 grid gap-3 sm:grid-cols-2">
          {CORRECTIONS.map(({ name, label, type, required }) => (
            <label key={name} className="text-xs font-medium">
              {label}
              <input
                className={field}
                name={name}
                type={type}
                required={required}
                min={type === "number" ? 1 : undefined}
                step={name === "size" ? "any" : undefined}
              />
            </label>
          ))}
          <button type="submit" className={`${btn} self-end`}>
            Add this home
          </button>
        </form>
      )}
    </li>
  );
}

export function PastePage({
  result,
  onResult,
  onCorrect,
}: {
  result: PasteResult | null;
  // A page was pasted and read; the caller sends its rooms.
  onResult: (result: PasteResult) => void;
  // The person fixed one of the unclear rows.
  onCorrect: (room: ReadRoom, from: Read) => void;
}) {
  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    // Plain text alone keeps none of the page's shape, so there is nothing to read.
    onResult(html ? readPaste(html) : { state: "nothing" });
  }

  return (
    <div>
      <label className="block text-xs font-medium">
        Paste a copied results page
        <textarea
          className={`${field} resize-none py-2.5 placeholder:text-stone`}
          rows={2}
          value=""
          onChange={() => undefined}
          onPaste={paste}
          placeholder="On the results page, select all and copy. Then paste here."
        />
      </label>
      <p role="status" className="mt-2 text-sm empty:hidden">
        {result && (result.state === "read" ? summary(result) : FAILED[result.state])}
      </p>
      {result?.state === "read" && result.unclear.length > 0 && (
        <details key={result.seenAt} className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-[3px]">
            Open the unclear {result.unclear.length === 1 ? "one" : "ones"}
          </summary>
          <ul>
            {result.unclear.map((row, i) => (
              <UnclearRow key={i} row={row} onAdd={(room) => onCorrect(room, result)} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
