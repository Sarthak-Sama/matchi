// A shop street in the same light as the railway print.
export function Street() {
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
      <path d="M0 314H600" className="stroke-line-strong" strokeWidth="3" strokeDasharray="32 18" />
      <g className="cycle" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" fill="none">
        <circle cx="327" cy="286" r="15" />
        <circle cx="380" cy="286" r="15" />
        <path d="M327 286 343 267H373L354 286H327M354 286 340 262H333M380 286 369 251H380" />
      </g>
    </svg>
  );
}
