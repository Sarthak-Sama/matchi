import Link from "next/link";

const PAGES = [
  { href: "/plans", label: "Plan and price" },
  { href: "/legal/terms", label: "Terms" },
  { href: "/legal/privacy", label: "Privacy" },
  { href: "/legal/commerce", label: "特定商取引法に基づく表記", lang: "ja" },
];

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Plan and legal pages" className={className}>
      <ul className="flex flex-wrap gap-x-5 text-[13px]">
        {PAGES.map(({ href, label, lang }) => (
          <li key={href}>
            <Link
              href={href}
              lang={lang}
              className="inline-flex min-h-11 items-center underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
