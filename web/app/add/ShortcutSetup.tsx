"use client";

import { useEffect, useState } from "react";

import { btn, field } from "../agent/components/ui";
import { SHORTCUT_SCRIPT } from "./shortcut";

export function ShortcutSetup() {
  const [address, setAddress] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => setAddress(`${window.location.origin}/add#page=`), []);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied");
    } catch {
      setCopied("Your browser blocked the clipboard. Select the text to copy it.");
    }
  }

  return (
    <details className="border-t border-line">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-[3px]">
        iPhone: add Matchi to Safari’s share button, once
      </summary>
      <ol className="mt-2 list-decimal space-y-3 pl-5 text-sm">
        <li>Open the Shortcuts app, tap +, and name the shortcut “Send to Matchi”.</li>
        <li>
          Tap the ⓘ button and switch on <b>Show in Share Sheet</b>. Under what it receives, keep
          only <b>Safari web pages</b>.
        </li>
        <li>
          Add the action <b>Run JavaScript on Web Page</b>, delete the text in it, and paste this.
          <textarea
            readOnly
            rows={5}
            value={SHORTCUT_SCRIPT}
            aria-label="The script for the shortcut"
            className={`${field} font-mono !text-xs`}
          />
          <button
            type="button"
            className={`${btn} mt-2`}
            onClick={() => void copy(SHORTCUT_SCRIPT)}
          >
            Copy the script
          </button>
        </li>
        <li>
          Add the action <b>Text</b>. Paste this address into it, then tap <b>JavaScript Result</b>{" "}
          above the keyboard so it follows the “=” with no space.
          <p className="mt-2 break-all font-mono text-xs">{address}</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => void copy(address)}>
            Copy the address
          </button>
        </li>
        <li>
          Add the action <b>Open URLs</b>, set to the Text above, and tap Done.
        </li>
        <li>
          In Settings, open Apps, Shortcuts, Advanced, and switch on <b>Allow Running Scripts</b>.
        </li>
        <li>
          In Safari, open a page of results, tap Share, then <b>Send to Matchi</b>. The first time,
          tap Allow.
        </li>
      </ol>
      <p role="status" className="mt-2 text-xs empty:hidden">
        {copied}
      </p>
    </details>
  );
}
