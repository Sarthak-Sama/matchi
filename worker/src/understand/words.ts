// Style words as directions in the photo model's space, described by phrases for and against.
import { dot, meanOf, phraseVectors } from "./embed.js";
import phrases from "./phrases.json" with { type: "json" };

export interface Contrast {
  is: string[];
  isNot: string[];
}
interface StyleWord extends Contrast {
  // Only a word that passed its check on marked homes may affect ranking.
  checked: boolean;
}

export const STYLE_WORDS: Readonly<Record<string, StyleWord>> = phrases.words;
export const CONDITION: Contrast = phrases.condition;
export const CHECKED_WORDS: readonly string[] = Object.keys(STYLE_WORDS).filter(
  (word) => STYLE_WORDS[word]!.checked,
);

export async function contrastOf({ is, isNot }: Contrast): Promise<Float32Array> {
  const vectors = await phraseVectors([...is, ...isNot]);
  const against = meanOf(vectors.slice(is.length));
  return meanOf(vectors.slice(0, is.length)).map((value, i) => value - against[i]!);
}

export function standardDeviation(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

// Scaled so that its score has a spread of one over the reference photos.
export function standardised(
  direction: Float32Array,
  reference: readonly Float32Array[],
): Float32Array {
  const spread = standardDeviation(reference.map((photo) => dot(photo, direction)));
  if (!(spread > 0)) throw new Error("The reference photos do not differ");
  return direction.map((value) => value / spread);
}
