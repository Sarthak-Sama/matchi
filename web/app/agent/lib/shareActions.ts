import { shortlistText } from "./share";
import type { ShortlistItem } from "./types";
import type { ToastOptions } from "./useToasts";

type Notify = (text: string, options?: ToastOptions) => void;

export function makeShareActions(
  shareLink: () => Promise<string | null>,
  shortlist: readonly ShortlistItem[],
  notify: Notify,
) {
  async function copyToClipboard(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(done);
    } catch {
      notify(
        `Copying failed. ${text.startsWith("http") ? text : "Your browser blocked the clipboard."}`,
      );
    }
  }

  async function share() {
    const link = await shareLink();
    if (link) await copyToClipboard(link, "Link copied. It opens a copy of your brief.");
  }

  function copyShortlist() {
    if (shortlist.length === 0) notify("There is no shortlist to copy yet.");
    else void copyToClipboard(shortlistText(shortlist), "Shortlist copied.");
  }

  return { share, copyShortlist };
}
