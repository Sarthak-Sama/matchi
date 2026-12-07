const JAPANESE_RUN =
  /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f][\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f・ー々]*/g;

/** Splits text into Japanese and other runs, so the renderer can tag the Japanese ones with lang="ja". */
export function splitJapanese(text: string): { text: string; ja: boolean }[] {
  const parts: { text: string; ja: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(JAPANESE_RUN)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), ja: false });
    parts.push({ text: m[0], ja: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), ja: false });
  return parts;
}
