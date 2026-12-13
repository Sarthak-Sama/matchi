"use client";
import type { ComponentProps } from "react";
import { ProfileForm } from "./ProfileForm";
import { Sheet } from "./Sheet";

export function DetailsSheet({
  open,
  onClose,
  ...form
}: { open: boolean; onClose: () => void } & ComponentProps<typeof ProfileForm>) {
  return (
    <Sheet open={open} onClose={onClose} title="Your details">
      <p className="mb-5 text-sm text-ink-muted">
        Matchi Agent fills these in from the chat. Change anything here.
      </p>
      <ProfileForm {...form} />
    </Sheet>
  );
}
