// Model tool-call markup written as plain text (DeepSeek DSML and similar):
// "<｜DSML｜ ...", fullwidth "＜", zero-width characters or spaces in between,
// "<tool_call>", "<function_calls>", "<｜tool▁calls▁begin｜>".
export const TOOL_MARKUP =
  /[<＜][\s\u200B-\u200D\uFEFF]*[｜|]|[｜|][\s\u200B-\u200D\uFEFF]*DSML|<[\s\u200B-\u200D\uFEFF]*\/?[\s\u200B-\u200D\uFEFF]*(?:tool_?calls?|function_?calls?|invoke)\b|tool[▁_ ]calls?[▁_ ]begin/i;

export const hasToolMarkup = (text: string): boolean => TOOL_MARKUP.test(text);

// This many contiguous characters of the static system prompt in a reply count as a leak.
const SYSTEM_LEAK_CHARS = 40;
// Sentences the prompt tells the model to say word for word; they are not a leak.
const SANCTIONED_PHRASES = [
  "Which of these feels like the better fit?",
  "Rent is modelled from the housing survey and adjusted to listings; travel times are estimates.",
  "the list rests on typical preferences so far",
];
const squash = (text: string): string => text.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();

/** The first run of SYSTEM_LEAK_CHARS characters the reply shares with the prompt, or null. */
export function systemPromptLeak(reply: string, systemPrompt: string): string | null {
  // A separator in place of each sanctioned sentence keeps a window from spanning the gap.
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
