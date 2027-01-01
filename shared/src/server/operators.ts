// Counts the share-house operators seen in results whose own pages Matchi cannot read yet, so the
// next reader is built for the one that turns up most.
import type { SourceKind } from "../contracts/homes.js";
import { nameKey } from "../homes/same-home.js";
import type { Db } from "./open-page.js";

const LEGAL_FORM =
  /株式会社|有限会社|合同会社|\(株\)|\(有\)|\b(?:co\.?,? ?ltd|inc|llc|k\.k)\b\.?/giu;
const CONTACT = /@|https?:|www\.|\d{3,}/i;
const TRADE =
  /不動産|ハウス|シェア|管理|住宅|ホーム|リビング|ステイ|レジデンス|賃貸|建物|グループ|house|home|share|living|stay|estate|propert|apartment|residence|group/iu;

// The name a business trades under. Null for anything that could be a private person: an owner who
// lets out one house under their own name is nobody's business to count.
export function operatorName(text: string): string | null {
  const plain = text.normalize("NFKC").replace(/\s+/g, " ").trim();
  const name = plain.replace(LEGAL_FORM, "").trim();
  if (name.length < 2 || name.length > 60 || CONTACT.test(name)) return null;
  if (/(?:様|さん|氏)$/u.test(name)) return null;
  const isBusiness = name !== plain || TRADE.test(name);
  // One word in Latin letters or katakana is a brand. A person's name has two, or is in kanji.
  return isBusiness || /^(?:[\p{Script=Latin}\d-]+|[\p{Script=Katakana}ー]+)$/u.test(name)
    ? name
    : null;
}

// What portals call the operators whose own pages we know.
const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  oakhouse: ["オークハウス"],
  begood: ["BeGood Japan", "ビーグッドジャパン"],
  "social-apartment": ["ソーシャルアパートメント", "グローバルエージェンツ", "Global Agents"],
  "april-moon": ["エイプリルムーン"],
  "modern-living-tokyo": ["Modern Living Japan", "モダンリビング東京"],
  "cross-house": ["クロスハウス"],
};

// Only the operator's name, the site it was seen on and how often: never the home or who found it.
export async function countOperators(
  db: Db,
  seenOn: { site: string | null; kind: SourceKind },
  operators: readonly string[],
): Promise<void> {
  if (seenOn.kind === "owner" || seenOn.kind === "sample") return;
  const names = operators.flatMap((name) => operatorName(name) ?? []);
  if (names.length === 0) return;
  const { rows } = await db.query("SELECT source_id, name FROM public.listing_sources");
  const known = new Set(
    (rows as { source_id: string; name: string }[]).flatMap(({ source_id, name }) =>
      [name, ...(OTHER_NAMES[source_id] ?? [])].map(nameKey),
    ),
  );
  const unknown = names.filter((name) => !known.has(nameKey(name))).sort();
  if (unknown.length === 0) return;
  await db.query(
    `INSERT INTO public.source_candidates AS c (name, site, times_seen)
     SELECT name, $2, count(*)::int FROM unnest($1::text[]) AS seen (name) GROUP BY name
     ON CONFLICT (name) DO UPDATE SET times_seen = c.times_seen + excluded.times_seen`,
    [unknown, seenOn.site],
  );
}
