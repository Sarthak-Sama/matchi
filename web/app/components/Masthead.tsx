import { SceneToggle } from "./Scene";
import { SkipLink } from "./SkipLink";
import Link from "next/link";
import Image from "next/image";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/"
      aria-label="Matchi home"
      className="group inline-flex min-h-11 items-center gap-2"
    >
      <Image
        src="/matchi-logo.png"
        width={40}
        height={40}
        alt=""
        priority
        className={`motion-safe:transition-transform motion-safe:group-hover:scale-105 ${compact ? "size-7" : "size-8 sm:size-10"}`}
      />
      <span
        className={`font-extrabold tracking-[-.055em] ${compact ? "hidden text-2xl sm:block" : "text-[26px] sm:text-[32px]"}`}
      >
        Matchi
      </span>
    </Link>
  );
}

export function Masthead({ variant = "search" }: { readonly variant?: "landing" | "search" }) {
  const landing = variant === "landing";
  return (
    <header
      className={
        landing
          ? "relative z-10"
          : "sticky top-0 z-40 border-b border-line bg-paper/95 backdrop-blur-md"
      }
    >
      <SkipLink />
      <div
        className={`mx-auto flex items-center justify-between ${landing ? "h-[clamp(76px,10svh,108px)] w-full border-b border-current/25" : "h-17 max-w-[1360px] px-5 sm:px-8"}`}
      >
        <Brand />
        <nav
          aria-label="Main"
          className="flex items-center gap-1 sm:gap-7 text-[15px] font-semibold lg:gap-10"
        >
          <a
            className="rail-link hidden md:inline-flex"
            href={landing ? "#method" : "#methodology"}
          >
            How it works
          </a>
          {landing ? (
            <a className="rail-link hidden md:inline-flex" href="#data">
              Our data
            </a>
          ) : (
            <a className="rail-link hidden sm:inline-flex" href="#search">
              New search
            </a>
          )}
          {!landing && <SceneToggle />}
          <Link
            href={landing ? "/find" : "/agent"}
            className="group inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-current px-3 text-[13px] max-[355px]:px-2 transition-colors hover:bg-ink hover:text-paper sm:px-5 sm:text-[15px]"
          >
            {landing ? (
              <>
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="10" cy="10" r="7" />
                  <path d="m15 15 6 6" />
                </svg>
                Quick search
              </>
            ) : (
              <>
                Matchi Agent <span aria-hidden="true">↗</span>
              </>
            )}
          </Link>
        </nav>
      </div>
    </header>
  );
}
