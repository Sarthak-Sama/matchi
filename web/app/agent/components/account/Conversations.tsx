import type { Conversation } from "@tokyo/shared";
import Link from "next/link";

import { dayOf, titleOf } from "./words";

export function Conversations({ list }: { list: readonly Conversation[] }) {
  if (list.length === 0)
    return (
      <p className="mt-2 text-sm text-ink-muted">
        None yet. Any you begin while signed in will be here.
      </p>
    );
  return (
    <ul className="mt-2 divide-y divide-line border-b border-line">
      {list.map((conversation) => (
        <li key={conversation.id}>
          <Link
            href={`/agent?s=${encodeURIComponent(conversation.id)}`}
            className="flex min-h-14 flex-col justify-center gap-0.5 py-3 hover:bg-sage/50 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <span className="min-w-0 font-semibold break-words underline decoration-line-strong underline-offset-[3px]">
              {titleOf(conversation)}
            </span>
            <span className="tnum shrink-0 text-[13px] text-ink-muted">
              Last used {dayOf(conversation.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
