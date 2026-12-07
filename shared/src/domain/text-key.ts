/**
 * Search key for romanized names, so "Shimo-Kitazawa", "shimo kitazawa" and "Shimokitazawa" (or "Ōimachi" and
 * "Oimachi") compare equal. Long vowels are folded too ("Kouenji" = "Koenji"); that can merge a genuine "ou"
 * across a morpheme boundary, which is harmless because the key is only ever matched against, never displayed.
 * `romanizedKeySql` in the API must stay in step with this function.
 */
export function romanizedKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]/g, "")
    .replace(/ou|oo/g, "o")
    .replace(/uu/g, "u");
}

/** The key of locality_aliases.alias_key: the romanized key for Latin text, else the NFKC-lowercased letters and digits. */
export function aliasKey(alias: string): string {
  return (
    romanizedKey(alias) ||
    alias
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "")
  );
}
