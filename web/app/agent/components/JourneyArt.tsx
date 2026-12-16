import type { LAYOUT_IDS } from "@tokyo/shared";

export function TrainFace({ className = "size-9" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className={className} fill="#102d40">
      <path d="M8 46l8-11h16l8 11h-5l-2-3H15l-2 3zM17 4V1h14v3" />
      <rect x="4" y="4" width="40" height="37" rx="11" />
      <rect x="6" y="6" width="36" height="32" rx="9" fill="#ec572d" />
      <rect x="9" y="12" width="30" height="17" rx="5" fill="#fff3da" />
      <rect x="18" y="7" width="12" height="3" rx="1.5" />
      <path
        d="M16 18v4m16-4v4m-11 1q3 4 6 0"
        stroke="#102d40"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M11 33h5m16 0h5" stroke="#ffebc5" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

const symbols = {
  dinner: <path d="M3 11h18a9 9 0 0 1-18 0ZM9 21h6M7 8l13-5M6 6l13-5" />,
  calm: (
    <path d="M12 21v-9m0 4 4-4m-4 2-3-3M8 18a5 5 0 0 1-2-9 6 6 0 0 1 12 0 5 5 0 0 1-2 9M7 21h10" />
  ),
  rent: <path d="M5 3l7 9 7-9M12 12v9M5 12h14M5 16h14" />,
  time: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  tune: <path d="M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z" />,
  send: <path d="M12 20V4m-7 7 7-7 7 7" />,
  next: <path d="M4 12h16m-7-7 7 7-7 7" />,
  check: <path d="m4 13 5 5L20 6" />,
  edit: <path d="M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zm10-10 4 4" />,
  moon: <path d="M20 14A9 9 0 1 1 10 3a8 8 0 0 0 10 11Z" />,
  case: <path d="M3 7h18v13H3zM9 7V4h6v3M3 12q9 4 18 0m-9 1v3" />,
};
export function Glyph({
  name,
  className = "size-5",
}: {
  name: keyof typeof symbols;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {symbols[name]}
    </svg>
  );
}

type Plan = (typeof LAYOUT_IDS)[number];
export const planNames: Record<Plan, string> = {
  "1R": "Open studio",
  "1K": "Separate kitchen",
  "1DK": "Dining kitchen",
  "1LDK": "1 bed + living",
  "2K_2DK": "2 rooms + kitchen",
  "2LDK": "2 beds + living",
  "3LDK": "3 beds + living",
};

// Illustrative plans. The shared wet room and kitchen stay fixed as rooms are added.
export function FloorPlan({ id }: { id: Plan }) {
  const count = id === "1R" ? 0 : Number(id[0]);
  const split = id === "1K" ? 29 : id === "1DK" || id === "2K_2DK" ? 39 : 53;
  const width = 94 - split;
  return (
    <svg
      aria-hidden="true"
      className="h-12 w-full motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5"
      viewBox="0 0 100 68"
      fill="none"
      stroke="#102d40"
      strokeWidth="1.8"
    >
      <path fill="#ffe0a4" d="M5 6h89v54H5z" />
      <path fill="#acd3db" d="M5 6h20v20H5z" />
      <rect x="9" y="9" width="12" height="14" rx="5" fill="#fffaeb" strokeWidth="1" />
      <path fill="#f48052" d="M5 36h10v24H5z" />
      <path d="M5 46h10M8 39h4v4H8zM8 49h4m-4 5h4" strokeWidth="1.2" />
      {!count && <path fill="#fff9e5" d="M62 10h27v35H62zM62 19h27" />}
      {id.includes("LDK") && <path fill="#fff9e5" d="M22 49h24v7H22zM29 32h11v10H29z" />}
      {Array.from({ length: count }, (_, i) => {
        const lower = count === 3 && i > 0;
        const x = split + (i === 2 ? width / 2 : 0),
          y = lower ? 33 : 6;
        const w = lower ? width / 2 : width,
          h = count === 1 ? 54 : 27;
        return (
          <g key={i}>
            <rect x={x} y={y} width={w} height={h} fill="#a3c8ad" />
            <path d={`M${x + 1} ${y + 5}v8`} stroke="#ffe0a4" strokeWidth="5" />
            <rect x={x + w - 16} y={y + 3} width="13" height="20" fill="#fff9e5" strokeWidth="1" />
            <path d={`M${x + w - 16} ${y + 8}h13`} strokeWidth="1" />
          </g>
        );
      })}
      <path d="M31 6H5v54h89V6H42" strokeWidth="3" />
      <path d="M31 6v10q10 0 11-10M58 60v5h30v-5" strokeWidth="1.2" />
      <path d="M61 60h24" stroke="#fff9e5" strokeWidth="3" />
    </svg>
  );
}
