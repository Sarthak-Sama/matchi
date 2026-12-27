import type { Conversation } from "@tokyo/shared";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

export const dayOf = (iso: string): string => DAY.format(new Date(iso));

export const titleOf = ({ title }: Conversation): string => title ?? "Unnamed conversation";
