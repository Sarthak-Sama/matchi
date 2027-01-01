// Its own file, so the extension's small scripts can take it without the schemas around it.

// The cuttings of photos the extension may send from a screen. They are read and dropped.
export const SCREEN_CROPS = { perHome: 12, side: 224, bytes: 30_000 } as const;
