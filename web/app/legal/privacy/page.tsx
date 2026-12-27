import { SESSION_TTL_DAYS, WATCH_KEEP_DAYS } from "@tokyo/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { billingSettings, type BillingSettings } from "../../../lib/billingSettings";
import { Fact, LegalPage, List, Part, Row, Rows } from "../parts";

export const metadata: Metadata = { title: "Privacy · Matchi", robots: { index: false } };

// Every line here says what the code does. When storage, cookies or outside services change, change
// it in both languages.
const SIGNED_IN_DAYS = 30; // SESSION_DAYS in api/src/auth/auth.ts
const LIVE_LOOK_DAYS = 2; // worker/src/jobs/live-look.ts

function English({ settings }: { settings: BillingSettings }) {
  return (
    <>
      <Part title="Who looks after your data">
        <p>
          <Fact settings={settings} fact="sellerName" />,{" "}
          <Fact settings={settings} fact="sellerAddress" />. Write to{" "}
          <Fact settings={settings} fact="sellerEmail" /> to ask about your data, or to have it
          corrected or deleted.
        </p>
      </Part>
      <Part title="What is kept, and for how long">
        <Rows>
          <Row name="Conversations">
            <p>
              Your messages and Matchi’s replies, your budget and other limits, the places you
              named, your answers, homes you added, and homes you watch.
            </p>
            <p>
              In an account: until you delete the conversation or the account. Without one:{" "}
              {SESSION_TTL_DAYS} days after its last use, or up to {WATCH_KEEP_DAYS} days if it
              watches homes. Old ones are cleared once a day.
            </p>
          </Row>
          <Row name="Copies you share">
            <p>
              Share makes a copy with your limits and answers, some in your own words, but not the
              chat. Anyone with the link can open it. It goes like a conversation without an
              account, and deleting your account doesn’t delete it.
            </p>
          </Row>
          <Row name="What Matchi remembers">
            <p>
              With an account, things you said or chose, so that a new conversation can start with
              them. Until you forget them on your account page or delete the account.
            </p>
          </Row>
          <Row name="Your account">
            <p>
              Your email address, your passkeys’ public keys and, if you use Google to sign in, the
              name, picture address and account number Google gives. For each sign-in, the browser
              and network address. Until you delete the account.
            </p>
          </Row>
          <Row name="Your plan">
            <p>
              Stripe’s number for you and your subscription, its state, and the day you have paid
              until. Until you delete the account. Matchi never receives your card number.
            </p>
          </Row>
          <Row name="Your use">
            <p>
              For each message or search that has a limit or a cost: its kind, the time and what it
              cost, but not what you said. When you delete your account, only monthly totals without
              your name stay.
            </p>
          </Row>
          <Row name="How it is used">
            <p>
              Which areas you were shown, opened, liked or chose, and how each reply went, such as
              how long it took. This goes when you delete the conversation or account. When a
              conversation without an account expires, these records stay unless it watched homes.
            </p>
          </Row>
          <Row name="Answers you agree to share">
            <p>
              Only if you tick “Help improve recommendations”: your limits, answers and pick, the
              stations you travel to, the homes you were shown with their figures, and which you
              liked, turned down or took. Never your quotes, chat or pictures. Until you untick it
              or delete the conversation or account.
            </p>
          </Row>
          <Row name="Searches of listing sites">
            <p>
              What the search needed, such as rent and stations, without your name or words, for
              about {LIVE_LOOK_DAYS} days. If you report that a home is gone, that report stays, but
              no longer points to you once the conversation is deleted.
            </p>
          </Row>
          <Row name="Browser alerts">
            <p>
              If you turn them on, the address your browser gives for them. Until you stop watching
              or the conversation goes.
            </p>
          </Row>
          <Row name="Network addresses">
            <p>
              Counted with each day’s messages and with sign-in tries, to stop misuse. Matchi has no
              automatic deletion for these counts yet. The servers’ own logs also hold network
              addresses and the pages asked for, for as long as the hosting company keeps them.
            </p>
          </Row>
        </Rows>
      </Part>
      <Part title="What the language model receives">
        <p>
          Chat replies are written by a model that another company runs:{" "}
          <Fact settings={settings} fact="modelProvider" />. For each message it receives:
        </p>
        <List>
          <li>
            your message, the last eight messages and replies in full, and the beginnings of up to
            ten earlier messages;
          </li>
          <li>
            your limits, places and answers in that conversation, with your words where they were
            kept, including what Matchi remembered for it;
          </li>
          <li>what Matchi found, such as areas, homes and prices, and what your plan includes.</li>
        </List>
        <p>
          It also receives screenshots you ask Matchi to read, and wishes in your own words when
          Matchi checks them against adverts. Matchi doesn’t send it your email address, network
          address or payment details. It does receive anything personal you write in a message or
          leave in a screenshot.
        </p>
      </Part>
      <Part title="Photos">
        <List>
          <li>
            A screenshot of a listing is sent to the language model, read once and not saved by
            Matchi. The figures you confirm are saved in the conversation.
          </li>
          <li>
            If you use the browser extension and click its icon, it cuts out the listing photos on
            your screen. Matchi’s own software turns them into scores. The cuttings are not saved,
            and they don’t go to the language model.
          </li>
          <li>
            Where a card shows a photo, your browser loads it straight from the listing’s site. That
            site then sees your network address.
          </li>
        </List>
      </Part>
      <Part title="Other companies involved">
        <List>
          <li>
            <b>Vercel</b> runs the site and its servers, which are set to run in Singapore. Its
            Analytics counts page visits.
          </li>
          <li>
            <b>The database company</b> keeps everything listed above:{" "}
            <Fact settings={settings} fact="databaseProvider" />.
          </li>
          <li>
            <b>Stripe</b> takes payments. Matchi gives it your email address and your account’s
            internal number. What you type on its pages goes to Stripe.
          </li>
          <li>
            <b>Resend</b> delivers sign-in emails, so it receives your email address and the link.
          </li>
          <li>
            <b>Google</b>, if you use it to sign in, open a Google Maps link, or open an area that
            shows Street View.
          </li>
          <li>
            <b>Your browser’s maker</b>, if you turn on alerts. It delivers them.
          </li>
        </List>
        <p>Some of these companies handle data outside Japan. Matchi shows no advertising.</p>
      </Part>
      <Part title="Cookies and what your browser keeps">
        <List>
          <li>
            A sign-in cookie, for {SIGNED_IN_DAYS} days. It is renewed while you use Matchi. Short
            ones are also set while you sign in with Google or a passkey.
          </li>
          <li>A cookie that remembers day or night colors, for a year.</li>
          <li>
            In the browser’s own storage: which conversation you were in, a copy of your limits and
            answers, areas you hid or pinned, and places you saved on the device. Signing out or
            deleting your account clears it.
          </li>
        </List>
      </Part>
      <Part title="Getting or deleting your data">
        <List>
          <li>
            “Download your data” on your account page gives you a file with your account,
            conversations, memories, use and plan. It leaves out sign-in secrets, Stripe’s numbers
            and scores Matchi worked out itself.
          </li>
          <li>You can delete one conversation from its menu, and one memory or all of them.</li>
          <li>
            “Delete your account” removes the account, its conversations, memories and shared
            answers at once, ends your plan and deletes you as a customer at Stripe. Stripe may keep
            payment records under its own rules. If the plan can’t be ended, nothing is deleted and
            you are told.
          </li>
          <li>Copies you shared and the network address counts above stay.</li>
        </List>
      </Part>
    </>
  );
}

function Japanese({ settings }: { settings: BillingSettings }) {
  return (
    <>
      <Part title="データの管理者">
        <p>
          <Fact settings={settings} fact="sellerName" ja />（
          <Fact settings={settings} fact="sellerAddress" ja />
          ）。データについてのご質問、訂正や削除のご依頼は、
          <Fact settings={settings} fact="sellerEmail" ja />
          までご連絡ください。
        </p>
      </Part>
      <Part title="保存する情報と期間">
        <Rows>
          <Row name="会話">
            <p>
              メッセージとMatchiの返答、予算などの条件、入力した場所、回答、追加した物件、見守り中の物件。
            </p>
            <p>
              アカウント内の会話は、会話またはアカウントを削除するまで保存します。アカウントがない場合は、最後に使った日から
              {SESSION_TTL_DAYS}日間、物件を見守っている場合は最長{WATCH_KEEP_DAYS}
              日間です。期限を過ぎた会話は1日に1回削除します。
            </p>
          </Row>
          <Row name="共有したコピー">
            <p>
              「Share」を使うと、条件と回答のコピーを作ります。ご自身の言葉が一部含まれますが、チャットは含まれません。リンクを知っている人なら誰でも開けます。保存期間はアカウントがない会話と同じで、アカウントを削除しても消えません。
            </p>
          </Row>
          <Row name="Matchiが覚えていること">
            <p>
              アカウントがある場合、新しい会話に引き継ぐため、お話しになったことや選んだことを保存します。アカウントページで消すか、アカウントを削除するまで保存します。
            </p>
          </Row>
          <Row name="アカウント">
            <p>
              メールアドレス、パスキーの公開鍵。Googleでサインインした場合は、Googleから渡される名前、画像のアドレス、アカウント番号。サインインごとのブラウザの種類とIPアドレス。アカウントを削除するまで保存します。
            </p>
          </Row>
          <Row name="プラン">
            <p>
              Stripeでのお客様番号と契約番号、契約の状態、お支払い済みの期限。アカウントを削除するまで保存します。カード番号がMatchiに届くことはありません。
            </p>
          </Row>
          <Row name="利用量">
            <p>
              上限または費用のあるメッセージや検索ごとに、種類、日時、費用を記録します。お話しの内容は含みません。アカウントを削除すると、お名前と結びつかない月ごとの合計だけが残ります。
            </p>
          </Row>
          <Row name="利用の記録">
            <p>
              表示された街、開いた街、気に入った街、選んだ街と、返答にかかった時間などの記録。会話またはアカウントを削除すると消えます。アカウントがない会話が期限切れで消えた場合は、物件を見守っていたときを除き、この記録は残ります。
            </p>
          </Row>
          <Row name="提供に同意した回答">
            <p>
              「Help improve
              recommendations」に印を付けた場合だけ、条件、回答、選んだ街、通う駅、表示した物件とその数値、気に入った物件、断った物件、契約した物件を保存します。発言の引用、チャット、画像は含みません。印を外すか、会話またはアカウントを削除するまで保存します。
            </p>
          </Row>
          <Row name="掲載サイトの検索">
            <p>
              家賃や駅など、検索に必要な条件を約{LIVE_LOOK_DAYS}
              日間保存します。お名前やご自身の言葉は含みません。物件がなくなっていたと報告した場合、その報告は残りますが、会話を削除するとお客様とは結びつかなくなります。
            </p>
          </Row>
          <Row name="ブラウザの通知">
            <p>
              通知を有効にした場合、ブラウザが発行する送信先。見守りをやめるか、会話が削除されるまで保存します。
            </p>
          </Row>
          <Row name="IPアドレス">
            <p>
              不正利用を防ぐため、1日のメッセージ数とサインインの試行回数を、IPアドレスとともに記録します。この記録を自動で削除する仕組みはまだありません。また、サーバーのログにもIPアドレスとアクセス先が残り、保存期間はサーバー会社の設定によります。
            </p>
          </Row>
        </Rows>
      </Part>
      <Part title="言語モデルに送る情報">
        <p>
          チャットの返答は、外部の会社が運営する言語モデルが作成します（
          <Fact settings={settings} fact="modelProvider" ja />
          ）。メッセージごとに、次の情報を送ります。
        </p>
        <List>
          <li>
            今回のメッセージ、直近8回分のやり取りの全文、それより前のメッセージ最大10件の冒頭部分
          </li>
          <li>
            その会話での条件、場所、回答（保存されているご自身の言葉と、Matchiが覚えていて引き継いだ内容を含む）
          </li>
          <li>街、物件、価格などMatchiが見つけた情報と、プランに含まれる内容</li>
        </List>
        <p>
          読み取りを依頼されたスクリーンショットと、広告と照らし合わせるためのご希望の文章も送ります。メールアドレス、IPアドレス、支払い情報をMatchiから送ることはありません。ただし、メッセージに書いた個人情報や、スクリーンショットに写っている個人情報は送られます。
        </p>
      </Part>
      <Part title="写真">
        <List>
          <li>
            物件のスクリーンショットは言語モデルに送って一度だけ読み取り、Matchiには保存しません。確認していただいた数値などは会話に保存します。
          </li>
          <li>
            ブラウザ拡張機能のアイコンを押すと、画面に表示中の物件写真を切り出します。Matchi自身のソフトウェアが点数に変えます。切り出した画像は保存せず、言語モデルにも送りません。
          </li>
          <li>
            写真が表示される場合、写真はブラウザが掲載サイトから直接読み込みます。そのとき、掲載サイトにIPアドレスが伝わります。
          </li>
        </List>
      </Part>
      <Part title="関係する外部の会社">
        <List>
          <li>
            <b>Vercel</b>
            ：サイトとサーバーの運用。サーバーはシンガポールで動かす設定です。Vercelの分析機能でページの閲覧数を数えています。
          </li>
          <li>
            <b>データベースの会社</b>
            ：上に挙げた情報の保存（
            <Fact settings={settings} fact="databaseProvider" ja />）
          </li>
          <li>
            <b>Stripe</b>
            ：決済。メールアドレスとアカウントの内部番号を渡します。Stripeのページに入力した情報はStripeに送られます。
          </li>
          <li>
            <b>Resend</b>
            ：サインイン用メールの配信。メールアドレスとリンクを渡します。
          </li>
          <li>
            <b>Google</b>
            ：Googleでサインインするとき、Googleマップのリンクを開くとき、ストリートビューのある街のページを開くとき。
          </li>
          <li>
            <b>ブラウザの提供元</b>
            ：通知を有効にした場合の配信。
          </li>
        </List>
        <p>日本の外でデータを扱う会社があります。Matchiに広告はありません。</p>
      </Part>
      <Part title="Cookieとブラウザに保存する情報">
        <List>
          <li>
            サインイン用のCookie（{SIGNED_IN_DAYS}
            日間。利用中は更新されます）。Googleやパスキーでのサインイン中には、短時間だけ使うCookieもあります。
          </li>
          <li>昼と夜の配色を覚えるCookie（1年間）。</li>
          <li>
            ブラウザの保存領域に、開いていた会話、条件と回答の控え、非表示や固定にした街、端末に保存した場所を保存します。サインアウトするかアカウントを削除すると消えます。
          </li>
        </List>
      </Part>
      <Part title="データの受け取りと削除">
        <List>
          <li>
            アカウントページの「Download your
            data」で、アカウント、会話、覚えていること、利用量、プランの情報をファイルで受け取れます。サインイン用の秘密情報、Stripeの番号、Matchiが計算した点数は含みません。
          </li>
          <li>
            会話は会話のメニューから1件ずつ、覚えていることは1件ずつまたはまとめて削除できます。
          </li>
          <li>
            「Delete your
            account」を押すと、アカウント、会話、覚えていること、提供した回答をすぐに削除し、プランを終了して、Stripeのお客様情報も削除します。支払いの記録は、Stripeの規則に従ってStripeに残ることがあります。プランを終了できない場合は何も削除せず、そのことをお知らせします。
          </li>
          <li>共有したコピーと、上に書いたIPアドレスの記録は残ります。</li>
        </List>
      </Part>
    </>
  );
}

export default function Page() {
  const settings = billingSettings();
  if (!settings) notFound();
  return (
    <LegalPage
      title="Privacy"
      titleJa="プライバシーポリシー"
      english={<English settings={settings} />}
      japanese={<Japanese settings={settings} />}
    />
  );
}
