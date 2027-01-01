"use client";

import type { DoorsView } from "@tokyo/shared";
import { useEffect, useState } from "react";

import { homesApi } from "../../lib/client";
import { messageOf } from "../../lib/errors";
import type { HomeActions } from "../../lib/useHomes";
import { linkBtn } from "../ui";
import { AddListing } from "./AddListing";
import { Doors } from "./Doors";
import { PastePage } from "./PastePage";

// `searched` changes whenever the search does, because every link carries its filters.
export function WhereILooked({
  sessionId,
  searched,
  actions,
}: {
  sessionId: string;
  searched: string;
  actions: HomeActions;
}) {
  const [doors, setDoors] = useState<DoorsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { look } = actions.updates;

  useEffect(() => {
    let active = true;
    setError(null);
    homesApi
      .doors(sessionId)
      .then((view) => active && setDoors(view))
      .catch((err: unknown) => active && setError(messageOf(err)));
    return () => {
      active = false;
    };
  }, [sessionId, searched, attempt, actions.handedOver, look?.state === "done"]);

  if (error)
    return (
      <p role="status" className="border-t border-line-strong pt-4 text-sm">
        I couldn’t load where I looked. {error}{" "}
        <button className={`${linkBtn} min-h-11`} onClick={() => setAttempt(attempt + 1)}>
          Try again
        </button>
      </p>
    );
  if (!doors) return null;
  return (
    <Doors
      view={doors}
      look={look}
      hasExtension={actions.hasExtension}
      screenshot={<AddListing sessionId={sessionId} onAdd={actions.addScreenshot} />}
    >
      <PastePage
        result={actions.pasted}
        onResult={(result) => void actions.addPage(result)}
        onCorrect={(room, from) => void actions.addCorrected(room, from)}
      />
    </Doors>
  );
}
