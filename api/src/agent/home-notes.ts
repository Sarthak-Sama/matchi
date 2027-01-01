import type { AgentStateView, HomesView } from "@tokyo/shared";

import type { ChatTurn } from "./session.js";
import { formatSearch, namesOf, tidyName } from "./tool-format-homes.js";

// Sites only the person may open, by the id each source is stored under.
const CLOSED_SITES: readonly (readonly [id: string, name: string])[] = [
  ["suumo", "SUUMO"],
  ["homes-co-jp", "LIFULL HOME'S"],
  ["gaijinpot", "GaijinPot"],
  ["ur", "UR"],
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const listed = (words: readonly string[], and: string): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")}${and}${words.at(-1)!}`;

interface Notes {
  searched: boolean;
  notFound: string[];
  outside: string[];
  takenAs: { said: string; used: string }[];
  aboutResidents: string[];
  unreadWords: string[];
}

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).flatMap((item) => {
    const text: unknown = isRecord(item) ? item["untrusted_text"] : item;
    return typeof text === "string" ? [tidyName(text)] : [];
  });

// What this turn's tools reported that the person must hear, whether or not the model says it.
function notesIn(toolResults: readonly unknown[]): Notes {
  const notes: Notes = {
    searched: false,
    notFound: [],
    outside: [],
    takenAs: [],
    aboutResidents: [],
    unreadWords: [],
  };
  for (const result of toolResults) {
    if (!isRecord(result)) continue;
    if ("homes_that_fit_count" in result) notes.searched = true;
    notes.notFound.push(
      ...strings(result["places_not_found"]),
      ...strings(result["destinations_not_found"]),
    );
    notes.outside.push(...strings(result["places_outside_the_wards"]));
    notes.aboutResidents.push(...strings(result["about_residents"]));
    for (const item of Array.isArray(result["taken_as"]) ? result["taken_as"] : []) {
      const [said] = strings([item.said]);
      if (said && typeof item.used === "string") notes.takenAs.push({ said, used: item.used });
    }
    const items: unknown[] = Array.isArray(result["items"]) ? result["items"] : [];
    for (const item of items) {
      if (isRecord(item) && "unread_word" in item) {
        notes.unreadWords.push(...strings([item["unread_word"]]));
      }
    }
  }
  return notes;
}

function closedSites({ coverage }: HomesView): string[] {
  const read = new Set(coverage.looked.map(({ site }) => site.replace(/^member:/, "")));
  return CLOSED_SITES.filter(([id]) => !read.has(id)).map(([, name]) => name);
}

interface Said {
  notFound: readonly string[];
  outside: readonly string[];
  takenAs: Notes["takenAs"];
  aboutResidents: readonly string[];
  unreadWords: string[];
  openWishes: readonly string[];
  // Picks open to one sex only, when the person hasn't said whether that suits them.
  womenOnly: readonly string[];
  menOnly: readonly string[];
  assumedMonths: number | null;
  widened: { km: number; places: string[] } | null;
  homes: number;
  sites: number;
  stillReading: readonly string[];
  closed: readonly string[];
  isSample: boolean;
}

const onlyFor = (names: readonly string[], who: string): string | null =>
  names.length === 0
    ? null
    : `${listed(names, " and ")} ${names.length === 1 ? "is" : "are"} for ${who} only. If that rules ${names.length === 1 ? "it" : "them"} out, tell me and I'll leave out homes like that.`;

const onlyForJa = (names: readonly string[], who: string): string | null =>
  names.length === 0
    ? null
    : `${names.map((name) => `「${name}」`).join("")}は${who}専用です。入居できない場合は教えてください。同じ条件の部屋を外します。`;

function inEnglish(said: Said): (string | null)[] {
  const { notFound, outside, takenAs, widened, aboutResidents, openWishes } = said;
  const { assumedMonths, closed } = said;
  const plural = (count: number, word: string): string =>
    `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
  return [
    onlyFor(said.womenOnly, "women"),
    onlyFor(said.menOnly, "men"),
    notFound.length > 0
      ? `I couldn't find ${listed(
          notFound.map((name) => `"${name}"`),
          " or ",
        )}, so it isn't part of this search. Which station is nearest?`
      : null,
    outside.length > 0
      ? `I only cover homes in Tokyo's 23 wards. ${listed(
          outside.map((name) => `"${name}"`),
          " and ",
        )} ${outside.length === 1 ? "is" : "are"} outside them, so I searched inside.`
      : null,
    ...takenAs.map(({ said: name, used }) => `I took "${name}" to mean ${used}.`),
    widened === null
      ? null
      : `Nothing that fits is free by ${listed(widened.places, " or ")}, so I looked up to ${String(widened.km)} km away.`,
    aboutResidents.length > 0
      ? `I never choose homes by who lives there, so I left out ${listed(
          aboutResidents.map((wish) => `"${wish}"`),
          " and ",
        )}.`
      : null,
    openWishes.length > 0
      ? `Adverts don't say: ${openWishes.map((wish) => `"${wish}"`).join(", ")}. I've kept ${openWishes.length === 1 ? "it" : "them"} to ask about.`
      : null,
    said.unreadWords.length > 0
      ? `I can't sort homes by ${listed(
          said.unreadWords.map((word) => `"${word}"`),
          " or ",
        )} yet. Under "What I think you like" you can pick photos of rooms you like, and I'll go by those.`
      : null,
    assumedMonths === null
      ? null
      : `Costs assume you stay ${plural(assumedMonths, "month")}. Tell me if it's different.`,
    `I compared ${plural(said.homes, "home")} from ${plural(said.sites, "site")}${said.isSample ? ", all invented samples" : ""}.` +
      (closed.length > 0
        ? ` I can't open ${listed(closed, " or ")} myself. The links under "Where I looked" open them for you to search.`
        : ""),
    said.stillReading.length > 0
      ? `While this page is open I also read ${listed(said.stillReading, " and ")}, and offer you the homes I find.`
      : null,
  ];
}

function inJapanese(said: Said): (string | null)[] {
  const { notFound, outside, takenAs, widened, aboutResidents, openWishes } = said;
  const { assumedMonths, closed } = said;
  const quoted = (words: readonly string[]): string => words.map((word) => `「${word}」`).join("");
  return [
    onlyForJa(said.womenOnly, "女性"),
    onlyForJa(said.menOnly, "男性"),
    notFound.length > 0
      ? `${quoted(notFound)}が見つからなかったので、この検索には入っていません。最寄り駅を教えてください。`
      : null,
    outside.length > 0
      ? `ご紹介できるのは東京23区内の家だけです。${quoted(outside)}は区外なので、23区内で探しました。`
      : null,
    ...takenAs.map(({ said: name, used }) => `「${name}」は${used}のことだと考えました。`),
    widened === null
      ? null
      : `${quoted(widened.places)}の近くに条件に合う空きがないので、${String(widened.km)}km先まで広げました。`,
    aboutResidents.length > 0
      ? `住んでいる人では家を選ばないので、${quoted(aboutResidents)}は条件に入れていません。`
      : null,
    openWishes.length > 0
      ? `広告に書かれていないご希望：${quoted(openWishes)}。問い合わせで確認できるように残してあります。`
      : null,
    said.unreadWords.length > 0
      ? `${quoted(said.unreadWords)}では、まだ部屋を並べ替えられません。「What I think you like」で好きな部屋の写真を選ぶと、それをもとに並べ替えます。`
      : null,
    assumedMonths === null
      ? null
      : `費用は${String(assumedMonths)}か月住む前提です。違う場合は教えてください。`,
    `${String(said.sites)}サイトの${said.homes.toLocaleString("en-US")}件を比べました${said.isSample ? "（すべて架空のサンプルです）" : ""}。` +
      (closed.length > 0
        ? `${closed.join("、")}は私からは開けません。「Where I looked」のリンクから開いて検索できます。`
        : ""),
    said.stillReading.length > 0
      ? `このページを開いている間は${said.stillReading.join("、")}も読み、見つかった部屋をお知らせします。`
      : null,
  ];
}

// A reply in English may still carry a home's Japanese name.
function isJapanese(text: string): boolean {
  const count = (pattern: RegExp): number => text.match(pattern)?.length ?? 0;
  const letters = count(/[\u3040-\u30ff\u4e00-\u9fff]/g);
  // Chinese shares the characters, but a sentence of Japanese is never without hiragana. A few words
  // can be, so there it takes one that Japanese doesn't use.
  const isChinese =
    count(/[\u3040-\u309f]/g) < letters / 8 &&
    (letters > 30 || /[吗嗎们們这這您么麼请請呢个租找]|我想|我要/.test(text));
  return !isChinese && letters > count(/[a-z]/gi) / 2;
}
const isQuestion = (line: string): boolean => /[?？]\s*$/.test(line);

// The lines that must be true and must be said are written here, not by the model. One that an
// earlier reply already carried is not repeated.
export function withHomeNotes(
  reply: string,
  view: AgentStateView,
  toolResults: readonly unknown[],
  turns: readonly ChatTurn[],
): string {
  const { homes, profile } = view;
  const notes = notesIn(toolResults);
  if (reply === "" || homes === null || !notes.searched) return reply;
  const [top] = homes.recommendation.shortlist;
  const inJa = isJapanese(reply);
  const names = namesOf(homes.cards);
  const picksFor = (rule: "women_only" | "men_only"): string[] =>
    homes.recommendation.shortlist
      .filter(({ asks }) => asks.includes(rule))
      .map(({ houseId }) => names.get(houseId)!)
      .map(({ name_en, name_ja }) => (inJa ? (name_ja ?? name_en) : name_en));
  const said: Said = {
    womenOnly: picksFor("women_only"),
    menOnly: picksFor("men_only"),
    notFound: [...new Set(notes.notFound)],
    outside: [...new Set(notes.outside)],
    takenAs: notes.takenAs,
    aboutResidents: [...new Set(notes.aboutResidents)],
    unreadWords: [...new Set(notes.unreadWords)],
    openWishes: (profile.home?.openWishes ?? []).map(tidyName),
    assumedMonths: top?.stay.monthsAssumed ? top.stay.months : null,
    widened: homes.widenedKm
      ? {
          km: homes.widenedKm,
          places: [
            ...(profile.home?.places ?? []).map(({ name }) => name),
            ...(profile.home?.areas ?? []),
          ].map(tidyName),
        }
      : null,
    homes: homes.coverage.homes,
    sites: homes.coverage.sites,
    stillReading: homes.coverage.stillReading ?? [],
    closed: closedSites(homes),
    isSample: homes.sample,
  };
  const before = turns.filter((turn) => turn.role === "assistant").map((turn) => turn.content);
  const lines = (inJa ? inJapanese(said) : inEnglish(said)).filter(
    (line): line is string => line !== null && !before.some((text) => text.includes(line)),
  );
  if (lines.length === 0) return reply;
  const block = lines.join("\n");
  // The page reads a closing question from the last line, so it stays there.
  const written = reply.trimEnd().split("\n");
  const last = written.at(-1)!;
  if (!isQuestion(last)) return `${reply}\n\n${block}`;
  return [...written.slice(0, -1), "", block, "", last].join("\n").trim();
}

interface Lead {
  names: { name_en: string; name_ja: string | null };
  yen: number;
  // The yen is one person's share of it.
  isEach: boolean;
  isPick: boolean;
}

// The first home the last search named: a pick, or one that only lacks someone's confirmation.
function leadOf(homes: HomesView, toolResults: readonly unknown[]): Lead | null {
  const [top] = homes.recommendation.shortlist;
  if (top) {
    const names = namesOf(homes.cards).get(top.houseId)!;
    return {
      names,
      yen: Math.round(top.stay.monthlyYen),
      isEach: top.stay.sharedBy > 1,
      isPick: true,
    };
  }
  const search = toolResults
    .filter(isRecord)
    .filter((result) => "also_fit" in result)
    .at(-1);
  const rows: unknown = search?.["also_fit"];
  const row: unknown = Array.isArray(rows) ? rows[0] : null;
  if (!isRecord(row) || typeof row["monthly_yen"] !== "number") return null;
  const { untrusted_text } = row["name"] as { untrusted_text: Lead["names"] };
  return { names: untrusted_text, yen: row["monthly_yen"], isEach: false, isPick: false };
}

function headlineOf({ names: { name_en, name_ja }, yen, isEach }: Lead): [string, string] {
  const cost = `¥${yen.toLocaleString("en-US")}`;
  return [
    `**${name_en} is the best match so far, at ${cost} a month${isEach ? " for each of you" : ""}.**`,
    `**今のところ一番合うのは${name_ja ?? name_en}で、${isEach ? "一人あたり" : ""}月${cost}です。**`,
  ];
}

// For a reply whose own opening had to go.
export function homeHeadline(homes: HomesView, reply: string): string | null {
  const lead = leadOf(homes, []);
  return lead && headlineOf(lead)[isJapanese(reply) ? 1 : 0];
}

// The page asks the next question itself, so this doesn't.
export function homeFallback(
  view: AgentStateView,
  toolResults: readonly unknown[],
  message: string,
): { text: string; figures: unknown[] } {
  const { homes, profile } = view;
  const inJapanese = isJapanese(message);
  const say = (english: string, japanese: string): string => (inJapanese ? japanese : english);
  if (homes === null) {
    const text = say(
      "I can't search homes right now. Please try again in a minute. Asking about neighbourhoods still works.",
      "今は部屋を検索できません。少し待ってからもう一度お試しください。街についての質問には答えられます。",
    );
    return { text, figures: [] };
  }
  const figures = [...toolResults, formatSearch(homes, profile, { notFound: [], nearMisses: [] })];
  const lead = leadOf(homes, toolResults);
  if (lead === null) {
    const isNone = homes.recommendation.total === 0;
    const text = isNone
      ? say(
          "No home fits everything you asked for. The page shows what was left out, and why.",
          "すべての条件に合う部屋はありませんでした。外れた理由は画面で確認できます。",
        )
      : say(
          "Some homes fit, but nobody has confirmed today that they're still free. The full list shows them.",
          "条件に合う部屋はありますが、今日も空いているかは確認できていません。一覧で見られます。",
        );
    return { text, figures };
  }
  const best = say(...headlineOf(lead));
  const rest = lead.isPick
    ? say("The cards show the rest.", "詳しくはカードをご覧ください。")
    : say(
        "Nobody has confirmed today that it's still free, so ask before you go.",
        "今日も空いているかは確認できていないので、先に問い合わせてください。",
      );
  return { text: `${best} ${rest}`, figures };
}
