// What a photo shows. Only photos of rooms say anything about a home's look.
import { dot, meanOf, phraseVectors } from "./embed.js";
import phrases from "./phrases.json" with { type: "json" };

export type PhotoType = keyof typeof phrases.rooms;
export const PHOTO_TYPES = Object.keys(phrases.rooms) as PhotoType[];

const INSIDE: ReadonlySet<string> = new Set(["room", "lounge", "kitchen", "bath"]);
const STYLED: ReadonlySet<string> = new Set(["room", "lounge", "kitchen"]);
export const isInside = (type: string | null): boolean => type !== null && INSIDE.has(type);
// A bath says how well a home is kept, not what its style is.
export const showsStyle = (type: string | null): boolean => type !== null && STYLED.has(type);

// The model's own scale between a likeness and its odds.
const LOGIT_SCALE = 112;

// Each kind is the average over its phrases. Letting the single best phrase win would hand every
// cluttered kitchen to one oddly attractive phrase.
export async function photoTypeOf(
  embedding: Float32Array,
): Promise<{ type: PhotoType; confidence: number }> {
  const scores: { type: PhotoType; logit: number }[] = [];
  for (const type of PHOTO_TYPES) {
    const average = meanOf(await phraseVectors(phrases.rooms[type]));
    scores.push({ type, logit: LOGIT_SCALE * dot(average, embedding) });
  }
  const best = scores.reduce((top, score) => (score.logit > top.logit ? score : top));
  const odds = scores.reduce((sum, { logit }) => sum + Math.exp(logit - best.logit), 0);
  return { type: best.type, confidence: 1 / odds };
}

const LABELS: readonly (readonly [PhotoType, RegExp])[] = [
  ["floor_plan", /間取|floor ?plan/i],
  ["outside", /外観|エントランス|周辺|眺望|バルコニー|exterior|entrance|balcony|view/i],
  ["other", /地図|駐|収納|玄関|洗濯|設備|\bmap\b|laundry|closet|parking/i],
  ["kitchen", /キッチン|台所|kitchen/i],
  ["bath", /バス|浴室|風呂|トイレ|洗面|シャワー|bath|toilet|shower/i],
  ["lounge", /ラウンジ|共用|リビング|ダイニング|lounge|living|dining/i],
  ["room", /居室|洋室|和室|寝室|個室|bedroom|\broom\b/i],
];

// What the site itself calls the photo.
export function typeFromLabel(label: string): PhotoType | null {
  return LABELS.find(([, words]) => words.test(label))?.[0] ?? null;
}
