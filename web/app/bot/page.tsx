// What the reader does, for the people whose sites it reads. Every sentence here is a promise the
// code in shared/src/server/open-page.ts and worker/ keeps: change them together.
import type { Metadata } from "next";
import { botIdentity } from "@tokyo/shared/server/identity";

export const dynamic = "force-dynamic";

const contact = () => process.env.BOT_CONTACT_EMAIL?.trim() || null;

// Kept out of search engines until there is somebody to write to.
export function generateMetadata(): Metadata {
  return {
    title: "MatchiBot, Matchi’s page reader",
    description: "What Matchi’s reader opens, how often, and how to stop it.",
    robots: contact() ? undefined : { index: false, follow: false },
  };
}

interface Copy {
  lang: "en" | "ja";
  title: string;
  intro: string;
  operator: (name: string) => string;
  contact: string;
  sections: { heading: string; points: string[] }[];
  signed: { heading: string; text: string };
}

const EN: Copy = {
  lang: "en",
  title: "MatchiBot, the reader behind Matchi",
  intro:
    "Matchi helps people find a home in Tokyo. MatchiBot is the program that opens pages of property and share house websites, so that people can compare homes and then go to the site that advertises them.",
  operator: (name) => `Run by ${name}.`,
  contact: "Contact",
  sections: [
    {
      heading: "What it reads",
      points: [
        "Only websites added to its list by hand. It does not wander the web.",
        "Sitemaps, lists of homes, the pages of single homes, and the robots.txt of each.",
        "From a page: the name and address of the building, stations and walking times, rent and fees, size and layout, facilities and house rules, whether a room is free, the advertiser the page names, and the addresses of its pictures. The page itself is not kept.",
        "Pictures, where allowed: each is opened to work out numbers about how the room looks, and the picture is not kept. Where Matchi shows one, the person’s browser loads it from your server.",
      ],
    },
    {
      heading: "How often",
      points: [
        "For some sites it reads on a schedule, every six hours: the lists each time, a share house’s page each time, and a flat’s page about once a day. A page may be left alone for up to a week when your sitemap says it has not changed.",
        "A page of those sites may be opened again when somebody looking at the home asks for its details or whether it is still free.",
        "For other sites it reads only for a person who is searching, or who asked to be told about new homes. A page is then opened at most once in 24 hours, and what was read is no longer shown after 24 hours.",
      ],
    },
    {
      heading: "Limits",
      points: [
        "After a page or robots.txt, at least 3 seconds before the next request to that site; after a picture, at least 1 second. A longer Crawl-delay in your robots.txt is followed.",
        "No more than 5,000 different pages of one site in 24 hours, and no more than 200 for a site read only while somebody searches. Pictures and robots.txt are not counted.",
        "If a site answers 401, 403, 407 or 429, or shows a CAPTCHA or a login page, the reader stops reading that whole site for at least 24 hours, and for as long as Retry-After asks, up to 30 days. It never tries to get around it.",
        "It only fetches pages. It does not log in, fill in forms, send cookies or solve CAPTCHAs.",
      ],
    },
    {
      heading: "robots.txt",
      points: [
        "robots.txt is read before any page and obeyed: rules for MatchiBot if there are any, otherwise the rules for everyone. It is read again after a day at the latest.",
        "If robots.txt cannot be read, nothing is opened. A missing file (404 or 410) means there are no rules. So does a 403 from a separate picture host, which is how file stores answer for a file they do not have.",
        "noimageindex and max-image-preview:none, in a page or its headers, mean its pictures are neither read nor shown.",
      ],
    },
    {
      heading: "What it never collects",
      points: [
        "Anything about who lives in a home: no names, ages, genders or nationalities of residents.",
        "Phone numbers or email addresses: it does not look for them. The line naming the advertiser is kept as written, so a company’s number on that line is kept with it.",
        "Anything behind a login.",
      ],
    },
  ],
  signed: {
    heading: "How to tell it is really us",
    text: "Requests are signed with HTTP Message Signatures (Web Bot Auth). The public key is at",
  },
};

const JA: Copy = {
  lang: "ja",
  title: "MatchiBot（Matchiの読み取りプログラム）",
  intro:
    "Matchiは東京での住まい探しを手伝うサービスです。MatchiBotは不動産サイトやシェアハウスのサイトのページを開くプログラムです。利用者が物件を比べ、掲載元のサイトへ進めるようにするためのものです。",
  operator: (name) => `運営者：${name}`,
  contact: "連絡先",
  sections: [
    {
      heading: "読み取るもの",
      points: [
        "人の手で一覧に追加したサイトだけを読みます。ウェブを巡回して回ることはありません。",
        "サイトマップ、物件の一覧ページ、各物件のページ、そしてそれぞれのrobots.txtです。",
        "ページから取るのは、建物名と所在地、駅と徒歩分数、賃料と費用、面積と間取り、設備と入居ルール、空室かどうか、ページに記載された掲載会社名、写真のURLです。ページそのものは保存しません。",
        "許可されている場合は写真も開きます。部屋の見た目を数値にするためで、写真は保存しません。Matchiで写真を表示する場合は、利用者のブラウザが貴サイトのサーバーから直接読み込みます。",
      ],
    },
    {
      heading: "頻度",
      points: [
        "一部のサイトは6時間ごとに定期的に読みます。一覧は毎回、シェアハウスのページも毎回、賃貸住戸のページはおよそ1日1回です。サイトマップ上で更新がないページは、最長1週間開かないことがあります。",
        "これらのサイトのページは、その物件を見ている人が詳細や空室状況の確認を求めたときに、もう一度開くことがあります。",
        "その他のサイトは、利用者が検索しているとき、または新着の通知を希望した利用者のためにだけ読みます。この場合、同じページを開くのは24時間に1回までで、読み取った内容は24時間を過ぎると表示しません。",
      ],
    },
    {
      heading: "制限",
      points: [
        "ページやrobots.txtを開いた後は3秒以上、写真を開いた後は1秒以上あけてから、同じサイトへの次のリクエストを送ります。robots.txtでより長いCrawl-delayが指定されていれば従います。",
        "1つのサイトで24時間に開くページは最大5,000ページ（URL単位）、検索時にだけ読むサイトは最大200ページです。写真とrobots.txtは数えません。",
        "サイトが401、403、407、429を返した場合や、CAPTCHAやログイン画面が出た場合は、そのサイト全体の読み取りを24時間以上停止します。Retry-Afterの指定があれば、最長30日まで従います。回避しようとすることはありません。",
        "ページを取得するだけです。ログイン、フォーム送信、Cookieの送信、CAPTCHAの解読はしません。",
      ],
    },
    {
      heading: "robots.txtについて",
      points: [
        "どのページを開く前にもrobots.txtを読み、従います。MatchiBot向けの指定があればそれに、なければ全体向けの指定に従います。遅くとも1日後には読み直します。",
        "robots.txtが読めないときは何も開きません。ファイルがない場合（404・410）は制限がないものと扱います。写真専用の別ホストが403を返す場合も同様です（ファイル保管サービスは、存在しないファイルに403を返すためです）。",
        "ページやヘッダーにnoimageindexまたはmax-image-preview:noneがある場合、そのページの写真は読み取らず、表示もしません。",
      ],
    },
    {
      heading: "収集しないもの",
      points: [
        "住んでいる人に関する情報（入居者の氏名、年齢、性別、国籍）。",
        "電話番号やメールアドレス（これらを探すことはありません。ただし掲載会社名の行は書かれたとおりに保存するため、同じ行にある会社の番号は一緒に残ります）。",
        "ログインが必要な内容。",
      ],
    },
  ],
  signed: {
    heading: "本物かどうかの確認方法",
    text: "リクエストにはHTTPメッセージ署名（Web Bot Auth）を付けています。公開鍵はこちらです：",
  },
};

const DIRECTORY = "/.well-known/http-message-signatures-directory";
const ROBOTS_BLOCK = "User-agent: MatchiBot\nDisallow: /";

const STOP = {
  en: {
    heading: "How to stop it",
    robots: "Add this to your robots.txt. It takes effect within a day.",
    write:
      "Or write to us. We will switch your site off: the reader stops opening it, and its homes are no longer shown in Matchi.",
  },
  ja: {
    heading: "停止を依頼する方法",
    robots: "robots.txtに次を追加してください。1日以内に反映されます。",
    write:
      "またはご連絡ください。貴サイトを停止します。読み取りを止め、貴サイトの物件はMatchiに表示されなくなります。",
  },
};

interface Settings {
  operator: string;
  email: string | null;
  signs: boolean;
}

function Language({ copy, settings }: { copy: Copy; settings: Settings }) {
  const stop = STOP[copy.lang];
  const headingClass = "mt-10 border-t border-line-strong pt-4 font-serif text-xl font-medium";
  return (
    <section id={copy.lang} lang={copy.lang} className="scroll-mt-6">
      <h2 className="font-serif text-2xl leading-tight font-medium text-balance">{copy.title}</h2>
      <p className="mt-3">{copy.intro}</p>
      <p className="mt-3">{copy.operator(settings.operator)}</p>
      <p className="mt-1">
        {copy.contact}:{" "}
        {settings.email ? (
          <a className="underline break-all" href={`mailto:${settings.email}`}>
            {settings.email}
          </a>
        ) : (
          <span className="font-mono text-sm">[contact address not set yet]</span>
        )}
      </p>

      <h3 className={headingClass}>{stop.heading}</h3>
      <p className="mt-3">{stop.robots}</p>
      <pre className="mt-3 overflow-x-auto border border-line-strong p-3 font-mono text-sm">
        {ROBOTS_BLOCK}
      </pre>
      <p className="mt-3">{stop.write}</p>

      {copy.sections.map(({ heading, points }) => (
        <div key={heading}>
          <h3 className={headingClass}>{heading}</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            {points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      ))}

      {settings.signs && (
        <>
          <h3 className={headingClass}>{copy.signed.heading}</h3>
          <p className="mt-3">
            {copy.signed.text}{" "}
            <a className="underline break-all" href={DIRECTORY}>
              {DIRECTORY}
            </a>
          </p>
        </>
      )}
    </section>
  );
}

export default function BotPage() {
  const settings: Settings = {
    operator: process.env.BOT_OPERATOR_NAME?.trim() || "[operator name not set yet]",
    email: contact(),
    signs: botIdentity() !== null,
  };
  return (
    <main id="main" className="mx-auto max-w-2xl px-6 py-16 text-[15px] leading-relaxed">
      <h1 className="label-utility text-vermilion-deep">MatchiBot/0.1</h1>
      <nav aria-label="Language" className="mt-2 mb-8 flex gap-4">
        <a className="underline" href="#en" lang="en">
          English
        </a>
        <a className="underline" href="#ja" lang="ja">
          日本語
        </a>
      </nav>
      <Language copy={EN} settings={settings} />
      <div className="mt-16 border-t-2 border-ink pt-8">
        <Language copy={JA} settings={settings} />
      </div>
    </main>
  );
}
