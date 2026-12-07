export function escapeLikeWildcards(query: string): string {
  return query.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

const ACCENTED_VOWELS = "āáàâäīíìîïūúùûüēéèêëōóòôö";
const PLAIN_VOWELS = "aaaaaiiiiiuuuuueeeeeooooo";

/** The same key as `romanizedKey` in @tokyo/shared, computed in SQL (no `unaccent` extension: translate() covers the vowels romaji uses). */
export function romanizedKeySql(expression: string): string {
  return (
    `regexp_replace(regexp_replace(regexp_replace(` +
    `translate(lower(${expression}), '${ACCENTED_VOWELS}', '${PLAIN_VOWELS}'), ` +
    `'[^a-z0-9]', '', 'g'), 'ou|oo', 'o', 'g'), 'uu', 'u', 'g')`
  );
}

export interface TextMatchColumns {
  readonly text: readonly string[];

  /** Romanized columns, also matched through `romanizedKeySql`; Japanese columns keep plain matching. */
  readonly romanized?: readonly string[];

  readonly arrays?: readonly string[];
}

function arrayElementAlias(index: number): string {
  return `alias_${String(index)}`;
}

export function similarityScoreSql(columns: TextMatchColumns, queryParam: string): string {
  const terms = [
    ...columns.text.map((column) => `similarity(lower(${column}), lower(${queryParam}))`),
    ...(columns.romanized ?? []).map(
      (column) => `similarity(${romanizedKeySql(column)}, ${romanizedKeySql(queryParam)})`,
    ),
    ...(columns.arrays ?? []).map((column, index) => {
      const alias = arrayElementAlias(index);
      return (
        `COALESCE((SELECT MAX(similarity(lower(${alias}), lower(${queryParam}))) ` +
        `FROM unnest(${column}) AS ${alias}), 0)`
      );
    }),
  ];

  if (terms.length === 0) return "0";

  return `COALESCE(GREATEST(${terms.join(", ")}), 0)`;
}

export function textMatchSql(columns: TextMatchColumns, queryParam: string): string {
  const predicates = [
    ...columns.text.map((column) => `${column} ILIKE '%' || ${queryParam} || '%'`),
    // An empty key (a Japanese-only query) would match every row, so it must be excluded.
    ...(columns.romanized ?? []).map(
      (column) =>
        `(${romanizedKeySql(queryParam)} <> '' AND ` +
        `${romanizedKeySql(column)} LIKE '%' || ${romanizedKeySql(queryParam)} || '%')`,
    ),
    ...(columns.arrays ?? []).map((column, index) => {
      const alias = arrayElementAlias(index);
      return (
        `EXISTS (SELECT 1 FROM unnest(${column}) AS ${alias} ` +
        `WHERE ${alias} ILIKE '%' || ${queryParam} || '%')`
      );
    }),
  ];

  if (predicates.length === 0) return "false";

  return `(${predicates.join("\n     OR ")})`;
}

export const STATION_GROUP_MATCH_COLUMNS: TextMatchColumns = {
  text: ["sg.name_en", "sg.name_ja"],
  romanized: ["sg.name_en"],
  arrays: ["sg.aliases"],
};
