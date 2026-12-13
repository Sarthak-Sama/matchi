export const TOOL_MARKUP =
  /[<＜][\s\u200B-\u200D\uFEFF]*[｜|]|[｜|][\s\u200B-\u200D\uFEFF]*DSML|<[\s\u200B-\u200D\uFEFF]*\/?[\s\u200B-\u200D\uFEFF]*(?:tool_?calls?|function_?calls?|invoke)\b|tool[▁_ ]calls?[▁_ ]begin/i;

export const hasToolMarkup = (text: string): boolean => TOOL_MARKUP.test(text);

const SYSTEM_LEAK_CHARS = 40;
const SANCTIONED_PHRASES = [
  "Which of these feels like the better fit?",
  "Rent is modelled from the housing survey and adjusted to listings; travel times are estimates.",
  "the list rests on typical preferences so far",
];
const squash = (text: string): string => text.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();

export function systemPromptLeak(reply: string, systemPrompt: string): string | null {
  // A separator in place of each sanctioned phrase keeps a window from spanning the gap.
  const prompt = SANCTIONED_PHRASES.reduce(
    (text, phrase) => text.replaceAll(squash(phrase), "\0"),
    squash(systemPrompt),
  );
  const text = squash(reply);
  for (let i = 0; i + SYSTEM_LEAK_CHARS <= text.length; i++) {
    const window = text.slice(i, i + SYSTEM_LEAK_CHARS);
    if (prompt.includes(window)) return window;
  }
  return null;
}
