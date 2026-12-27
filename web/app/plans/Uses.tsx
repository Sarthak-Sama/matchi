import type { PlanView } from "@tokyo/shared";

type Use = PlanView["uses"][number];

const NAMES: Record<Use["kind"], string> = {
  turn: "Messages to Matchi",
  taste: "Choices between two homes",
  check: "Fresh looks at the listing sites",
};

const used = ({ used: count, most, per }: Use): string =>
  `${count} of ${most} used ${per === "day" ? "today" : "in the last hour"}`;

const limit = ({ most, per }: Use): string =>
  `up to ${most} ${per === "day" ? "a day" : "an hour"}`;

export function Uses({ uses, withUse }: { uses: readonly Use[]; withUse: boolean }) {
  return (
    <>
      <ul className="tnum mt-3 divide-y divide-line border-y border-line">
        {uses.map((use) => (
          <li key={use.kind} className="flex flex-wrap justify-between gap-x-4 py-2.5">
            <span className="font-semibold">{NAMES[use.kind]}</span>
            <span>{withUse ? used(use) : limit(use)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-ink-muted">A day begins at midnight in Tokyo.</p>
    </>
  );
}
