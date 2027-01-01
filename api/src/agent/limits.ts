import type { Limit } from "@tokyo/shared";
import { z } from "zod";

// What the model may say about a limit. It can't call one flexible: it can only point at the words
// that make it so, and code looks for them in the person's message.
export const limitOf = (value: z.ZodNumber) =>
  z.object({
    value,
    firm: z
      .literal(true, { error: "Leave firm out. For a flexible limit send softWords instead." })
      .optional(),
    softWords: z.string().min(1).max(60).optional(),
  });
export const LimitInputSchema = limitOf(z.number().positive());
export type LimitInput = z.output<typeof LimitInputSchema>;

const tidy = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

// "around" softens; "change it to 160k" only repeats the amount.
function isSoftened(words: string | undefined, message: string): boolean {
  if (words === undefined) return false;
  const said = tidy(words);
  return said !== "" && !/\d/.test(said) && tidy(message).includes(said);
}

// A limit is firm unless this message softens it. One said again with the same amount keeps what it
// was. `sameYen` is the stored limit in the basis of the new one, for an amount that only went from
// total to each.
export function settleLimit(
  input: LimitInput,
  stored: Limit | undefined,
  message: string,
  sameYen = stored?.value,
): Limit {
  const { value, firm, softWords } = input;
  if (isSoftened(softWords, message)) return { value, firm: false };
  const isSame = stored !== undefined && sameYen !== undefined && Math.abs(sameYen - value) < 1;
  return { value, firm: firm === true || !isSame || stored.firm };
}
