import type { FactKey } from "../contracts/facts.js";

// Matchi never chooses a home by who lives in it, so a wish about that is not kept, sent or judged.
// A house's own stated rule is a fact and is matched as one.
const ABOUT_RESIDENTS: readonly RegExp[] = [
  /\b(wom[ae]n|m[ae]n|females?|males?|girls?|boys?|lady|ladies|guys|co-?ed|mixed (house|home|share))\b/,
  /\b(foreign\w*|nationalit\w*|ethnic\w*|race|racial|religio\w*|gender|sexual\w*|lgbt\w*|gays?|lesbians?|queer)\b/,
  /\b(residents?|tenants?|housemates?|flatmates?|room-?mates?|neighbou?rs?)\b/,
  /\b(who (lives|live)|people (who |that )?(live|living|in (the|my) (house|building)))\b/,
  /\b(japanese|chinese|korean|american|european|asian|african|indian|muslim|christian|white|black|english[- ]speaking|older) (only|people|persons?|community|house(hold)?\b)/,
  /\b(no|only|mostly|other) (japanese(?![- ](style|room|bath|garden))|chinese|koreans?|americans?|europeans?|asians?|africans?|indians?|muslims?|christians?|whites|blacks)\b/,
  /外国|国籍|日本人|中国人|韓国人|欧米|女性|男性|女子|男子|性別|男女|年齢|年代|\d0代|若い|高齢|年配|学生|子供|子ども|住人|住民|入居者|同居人|ルームメイト|隣人|宗教|ゲイ|レズ/,
];
const AGE_OR_FAMILY =
  /\b(ages?|aged|elderly|seniors?|young|younger|\d0s|students?|children|kids?|bab(y|ies)|famil(y|ies)|couples?|singles)\b/;
// "Room for a baby's bed" is about the person's own household.
const THEIR_OWN = /\b(my|our|space for|room for)\b/;

// How many people share a house is its size, not who they are.
const HOW_MANY: readonly RegExp[] = [
  /\b(\d+\+?|dozens|hundreds|lots|loads|few|fewer|many|number|amount)( or (more|fewer))?( of)?( other)? (people|residents?|tenants?|housemates?|flatmates?|room-?mates?)( (who )?(live|living|in)( (there|in|the|it|one|same|house|building))*)?\b/g,
  /(住人|住民|入居者|同居人)(の?(人)?数|が?(少|多)な?[いくめ]?)/g,
];

const plain = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function isAboutResidents(wish: string): boolean {
  const words = HOW_MANY.reduce((text, size) => text.replace(size, " "), plain(wish));
  return (
    ABOUT_RESIDENTS.some((pattern) => pattern.test(words)) ||
    (AGE_OR_FAMILY.test(words) && !THEIR_OWN.test(words))
  );
}

export const askableWishes = (wishes: readonly string[]): string[] =>
  [...new Set(wishes)].filter((wish) => !isAboutResidents(wish));

// Whom a house accepts. Someone may need it to accept them, never that it turns others away.
const ACCEPTS: ReadonlySet<FactKey> = new Set<FactKey>([
  "foreigners_ok",
  "students_ok",
  "older_people_ok",
  "children_ok",
  "couples_ok",
]);

export const turnsOthersAway = (fact: FactKey, strength: string): boolean =>
  strength === "avoid" && ACCEPTS.has(fact);
