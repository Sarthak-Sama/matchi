import Link from "next/link";
import { ArrowRightIcon } from "../icons";

export function StartButton() {
  return (
    <Link href="/agent" className="ticket group max-[360px]:gap-3 max-[360px]:px-5">
      Start with Matchi Agent
      <ArrowRightIcon className="size-6 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
    </Link>
  );
}

export function QuickSearch() {
  return (
    <Link href="/find" className="rail-link inline-flex gap-2 whitespace-nowrap">
      Quick search
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        className="size-4 fill-none stroke-current"
        strokeWidth="1.8"
      >
        <path d="M4 16 16 4M5 4h11v11" />
      </svg>
    </Link>
  );
}
