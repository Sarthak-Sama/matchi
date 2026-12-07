/** Long vowels fold too ("Kouenji" = "Koenji"): merging a genuine "ou" is harmless because the key is only matched, never displayed. `romanizedKeySql` in the API must stay in step. */
export function romanizedKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]/g, "")
    .replace(/ou|oo/g, "o")
    .replace(/uu/g, "u");
}

export function aliasKey(alias: string): string {
  return (
    romanizedKey(alias) ||
    alias
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "")
  );
}
