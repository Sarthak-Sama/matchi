# Tokyo railway poster

Lead with Matchi Agent. Keep Quick search in the masthead. Use Archivo for decisions and navigation, Newsreader italic for the phrase that carries the sentence and IBM Plex Mono for station labels.

## Light and color

The sky sets the surface color throughout Matchi. The day print uses warm apricot paper (#ffebc5), navy ink and vermilion stops. The night print uses deep blue (#031e35), cream lettering and apricot stops. Forms, dialogs, map labels, data graphics and selected controls inherit the same tokens. Keep the artwork’s harbor blue and cream independent of the theme so that train windows and controls over the artwork stay legible.

The layout reads the matchi-sky cookie for the initial render. SceneProvider updates the document theme, the shared artwork state and that preference when the visitor changes the light. The preference lasts a year. A first visit starts in daylight.

## Layout and interaction

Keep the landing story in four stops. Introduce the illustrated city, walk through the Shibuya commute, explore station amenities and data limits, then invite the visitor to start with the Agent. The stops can grow for small screens, expanded information and large text. Use the same horizontal margins throughout.

Use the day and night prints of the railway and rooftops. The shop street is a responsive SVG that shares the palette. The footer statement uses the design-taste-frontend word-highlight module, served locally from public/moments. The Agent’s train arrives once. The footer train waits for the visitor. Respect system reduced-motion preferences automatically. Never add animation pause controls.

Keep working screens readable with tabular figures, generous fields and thin rules between comparable values. The map and shortlist share the desktop screen. On phones, keep conversation and input together with the shortlist one tap away.
