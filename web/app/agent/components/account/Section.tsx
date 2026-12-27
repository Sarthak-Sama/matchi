import type { ReactNode } from "react";

import { btn } from "../ui";

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-10 border-t-2 border-ink pt-4">
      <h2 id={id} tabIndex={-1} className="font-serif text-2xl tracking-editorial outline-none">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-3 text-sm">
      <p>{message}</p>
      <button type="button" className={`${btn} mt-2`} onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
