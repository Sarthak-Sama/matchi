// A shop street in the same light as the railway print.
export function Street({ active, select }: { active: boolean[]; select: (i: number) => void }) {
  return (
    <svg
      className="street w-full rounded-2xl bg-paper"
      viewBox="0 0 600 332"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
    >
      <g className="street-stars fill-cream">
        {Array.from({ length: 28 }, (_, i) => (
          <circle
            key={i}
            cx={16 + ((i * 157) % 566)}
            cy={30 - ((i * 53) % 136)}
            r={i % 3 === 0 ? 2 : 1}
          />
        ))}
      </g>
      <path
        className="street-clouds fill-cream"
        d="M48 -32h150q-13 -20 -41 -13q-31 -48 -68 0q-27 -4 -41 13M326 -6h90q-8 -12 -21 -10q-20 -25 -38 0q-17 -3 -31 10"
      />
      <circle cx="457" cy="93" r="50" fill="var(--sun)" />
      <path
        d="M0 180 120 109 169 128 250 59 390 158 487 121 600 169V300H0Z"
        className="fill-sage-deep"
      />
      <path d="m193 108 57-49 66 47-36-11 -4 10-25-14-21 10-6-9Z" className="fill-cream" />
      {Array.from({ length: 17 }, (_, i) => (
        <g key={i} transform={`translate(${i * 38 - 8} ${114 + ((i * 71) % 68)})`}>
          <path d="M0 160V0H35V160" className="fill-line-strong" />
          {[0, 1, 2, 3].map((y) => (
            <path
              key={y}
              d={`M6 ${9 + y * 12}h24`}
              strokeWidth="5"
              strokeDasharray="5 4"
              stroke="var(--window)"
            />
          ))}
        </g>
      ))}
      <path d="M0 296H600V332H0Z" className="fill-paper" />
      <g stroke="currentColor" strokeWidth="2" fill="none">
        <path d="M0 42Q200 126 390 44Q510 90 600 62M0 58Q230 139 390 59Q490 102 600 76M368 44H414M368 59H414" />
        <path strokeWidth="6" d="M390 30V296M53 64V296" />
        <path d="M28 78H78M0 96Q150 154 390 62" />
      </g>
      <g stroke="#112f42" strokeWidth="4" strokeLinejoin="round">
        <path className="fill-sage" d="M80 296V131H258V296Z" />
        <path d="M68 141 97 105H242L269 141Z" fill="#284b56" />
        <path fill="var(--window)" d="M101 162H232V195H101ZM98 236H234V296H98Z" />
        <path d="M130 162V195M169 162V195M204 162V195M145 236V296M187 236V296" />
        <path d="M69 234 85 201H252L268 234Z" fill="#df5330" />
        <path d="M96 230H248" strokeWidth="26" strokeDasharray="14 16" stroke="#ffe6b2" />
        <path className="fill-sage-deep" d="M275 296V170H364V296Z" />
        <path fill="var(--window)" d="M289 190H350V224H289ZM302 249H338V296H302Z" />
        <path fill="#26505b" d="M267 175 278 155H362L372 175Z" />
        <path className="fill-sage" d="M416 296V164H562V296Z" />
        <path fill="#2a5960" d="M399 184 489 119 579 184Z" />
        <path
          fill="var(--window)"
          d="M429 200H548V222H429ZM428 254H465V296H428ZM482 254H543V288H482Z"
        />
        <path d="M466 200V222M508 200V222M512 254V288M407 238H570" />
        <path d="M0 296H600" />
      </g>
      {[20, 262, 576].map((x, i) => (
        <g key={x} transform={`translate(${x},296) scale(${i === 1 ? 0.6 : 1})`}>
          <path d="M0 0V-65" stroke="#102d40" strokeWidth="9" />
          <path d="M0-44C-68-36-37-145 0-147C34-145 68-36 0-44" fill="#347263" />
          <path d="M0-60C-39-77-16-133 0-147C4-100 16-92 0-60" fill="#659671" />
        </g>
      ))}
      <g className="pointer-events-none">
        <g
          className="motion-safe:transition-transform duration-500"
          style={{ transform: active[0] ? "translateY(-14px)" : "none" }}
        >
          {[112, 155, 198].map((x) => (
            <g key={x} transform={`translate(${x} 264)`}>
              <circle r="8" fill="#ea532c" />
              <circle cx="14" r="8" fill="#6c944f" />
              <path d="M-11 0h36v15h-36z" fill="#c89155" stroke="#173044" />
            </g>
          ))}
        </g>
        <g
          className="motion-safe:transition-transform duration-500"
          style={{
            transformOrigin: "262px 296px",
            transform: active[1] ? "scale(1.45)" : "scale(.55)",
          }}
        >
          <path d="M262 296V213" stroke="#173044" strokeWidth="6" />
          <ellipse cx="262" cy="221" rx="26" ry="43" fill="#497959" />
          <ellipse cx="254" cy="207" rx="15" ry="24" fill="#9cb869" />
        </g>
        <rect
          x="427"
          y="199"
          width="123"
          height="25"
          fill={active[2] ? "#ffcc56" : "#173044"}
          className="motion-safe:transition-colors"
        />
        <text
          x="488"
          y="218"
          textAnchor="middle"
          fontSize="17"
          fill={active[2] ? "#173044" : "#fff3ce"}
        >
          夜食堂
        </text>
        <path
          d="M314 192h12v12h12v12h-12v12h-12v-12h-12v-12h12Z"
          fill={active[3] ? "#fc5621" : "#236755"}
        />
        <rect
          x="302"
          y="249"
          width="36"
          height="46"
          fill="#f9db9d"
          stroke="#173044"
          strokeWidth="2"
          className="motion-safe:transition-transform"
          style={{ transform: active[3] ? "translateX(21px)" : "none" }}
        />
      </g>
      {[
        [82, 130, 170, 165],
        [222, 190, 54, 105],
        [415, 165, 143, 130],
        [276, 175, 88, 120],
      ].map(([x, y, width, height], i) => (
        <g key={i} className="cursor-pointer" onClick={() => select(i)}>
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            fill={i === 1 ? "#86df61" : "#ffba24"}
            className="transition-opacity hover:opacity-20"
            opacity={active[i] ? 0.35 : 0}
          />
          <g
            className="transition-transform duration-200"
            style={{
              transform:
                "translate(" +
                (Number(x) + Number(width) / 2) +
                "px," +
                (Number(y) + (active[i] ? -10 : 10)) +
                "px)",
            }}
          >
            <circle
              r="16"
              fill={active[i] ? "#bd3216" : "#102d40"}
              stroke="#fff1ca"
              strokeWidth="2"
            />
            <text y="6" textAnchor="middle" fill="white" fontSize="19">
              {active[i] ? "✓" : "+"}
            </text>
          </g>
        </g>
      ))}
      <path d="M0 314H600" className="stroke-line-strong" strokeWidth="3" strokeDasharray="32 18" />
      <g
        className="cycle pointer-events-none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
        fill="none"
      >
        <circle cx="327" cy="286" r="15" />
        <circle cx="380" cy="286" r="15" />
        <path d="M327 286 343 267H373L354 286H327M354 286 340 262H333M380 286 369 251H380" />
      </g>
    </svg>
  );
}
