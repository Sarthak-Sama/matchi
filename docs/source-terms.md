# Source terms and robots.txt

Checked **Dec 26, 2026**, before any listing page was read. **This is not legal advice.** It records what the pages listed here said on that day. Check again before a reader is enabled.

No listing, search or detail page was opened. The reader named itself `MatchiBot/0.1 (+personal testing; no contact address configured)` and waited at least 3 seconds between requests to a host. Home pages were opened only to find their footer links. goodroom's terms pages show no text without scripts, so they were rendered once each in a headless browser under the same name.

## Verdicts

| Site                | Verdict           | Who it may be used for, under the build plan                                         |
| ------------------- | ----------------- | ------------------------------------------------------------------------------------ |
| Oakhouse            | `no_ban_found`    | Door 1. See the note on the footer line                                              |
| COURI               | `no_ban_found`    | Door 1                                                                               |
| Able                | `no_ban_found`    | Door 2                                                                               |
| Housecom            | `no_ban_found`    | Door 2                                                                               |
| goodroom            | `no_ban_found`    | Door 2. It has terms for the rental site that the plan missed                        |
| Tokyo Sharehouse    | `rights_reserved` | The owner's own testing only. **Read the note: the wording forbids unpermitted use** |
| CHINTAI             | `rights_reserved` | The owner's own testing only. **Same note**                                          |
| R-Store             | `rights_reserved` | The owner's own testing only                                                         |
| BeGood              | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Social Apartment    | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| april moon          | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Modern Living Tokyo | `no_ban_found`    | Door 1. Checked Dec 27. **Read the note on its ownership line**                      |
| Come on UP          | `banned`          | **Never opened.** It forbids any unpermitted use. Checked Dec 27                     |
| Cross House         | `no_ban_found`    | Door 1, furnished flats only. Checked Dec 27                                         |
| J&F Plaza           | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Interwhao           | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Zest share          | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| R-Share             | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| FineSelect          | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Share Place         | `no_ban_found`    | Door 1. Checked Dec 27                                                               |
| Tulip               | `rights_reserved` | **Not read further.** Forbids reposting its photos. Checked Dec 27                   |
| SHARE PARK          | `rights_reserved` | **Not read further.** A listing site whose terms forbid copying. Checked Dec 27      |
| SHARE HOUSE 180°    | `no_ban_found`    | No reader: room tables need scripts. Checked Dec 27                                  |
| Kizunaya            | `no_ban_found`    | No reader: its listed rent is the two-year price. Checked Dec 27                     |
| Rose House          | `no_ban_found`    | No reader: its pages give no address. Checked Dec 27                                 |
| Borderless House    | not checked       | **Never opened.** `robots.txt` could not be reached. Dec 27                          |

How the verdicts were chosen:

- `no_ban_found`: no sentence on the pages read bans automated reading, reuse or commercial use of the listings. This is not permission. A footer copyright line alone counts here.
- `rights_reserved`: the site's terms claim rights in its content and call unpermitted copying infringement, or threaten action, without naming automated reading.
- `banned` or `terms_allow`: none of the eight. No site's terms allow this use either.

No site's `robots.txt` sets a crawl-delay. None of the pages opened carried `noimageindex`, `max-image-preview:none` or an `X-Robots-Tag` header. Listing pages were not opened, so **their page signals are unchecked** and the reader must check each one.

## Two things to decide or fix

1. **Tokyo Sharehouse and CHINTAI forbid more than copying.** Both say that using posted information "or any other use" (利用) without permission is infringement. The plan summarises this as "unauthorised copying". The stated consequence is copyright infringement, which is why the verdict is `rights_reserved` and not `banned`. If the plan's rule "a reuse ban means Matchi does not open the site" is meant to cover this wording, both are `banned`. The plan lists Hituji among refused sites for prohibiting unpermitted reuse, so the owner or lawyer should settle this before either is enabled. **Settled for the owner's own testing only:** they said yes on Dec 27, 2026, knowing this wording. Anyone else's use still needs permission.
2. **Footer lines and the database rule.** Sources marked `rights_reserved` cannot use the stored door (migration 0053). Oakhouse, Able, Housecom, CHINTAI and R-Store all print "All rights reserved" in a footer. The plan's table words Oakhouse as "all rights reserved" but puts it in door 1, so a footer line alone is treated here as `no_ban_found`.

## Photo hosts

Only the hosts seen on home pages are known. **Which host serves listing photos is unverified** for every site, because no listing page was opened. A host's `robots.txt` answering 403 is recorded as a stop: nothing else was asked of it.

| Host                                                      | Seen on                    | Its `robots.txt`      |
| --------------------------------------------------------- | -------------------------- | --------------------- |
| `www.oakhouse.jp`                                         | Oakhouse                   | Same file as the site |
| `oakhouse-moc.s3.ap-northeast-1.amazonaws.com`            | Oakhouse                   | 403 (AccessDenied)    |
| `couri-s.com`                                             | COURI                      | Same file as the site |
| `www.able.co.jp`                                          | Able                       | Same file as the site |
| `img.able.co.jp`                                          | Able                       | 403 (AccessDenied)    |
| `www.housecom.jp`                                         | Housecom                   | Same file as the site |
| `img-hc.s3-ap-northeast-1.amazonaws.com`                  | Housecom, floor plans      | 403 (AccessDenied)    |
| `www.goodrooms.jp`                                        | goodroom                   | Same file as the site |
| `d1sw4fcdq5we39.cloudfront.net`                           | goodroom                   | 404, none             |
| `livingpass-image.goodrooms.jp`                           | goodroom                   | 403 (AccessDenied)    |
| `tokyosharehouse.com`                                     | Tokyo Sharehouse           | Same file as the site |
| `d7r2f1uovvuak.cloudfront.net`                            | Tokyo Sharehouse           | 200, no rules         |
| `s3-ap-northeast-1.amazonaws.com` (`/tsh-resource/`)      | Tokyo Sharehouse           | 403 (AccessDenied)    |
| `www.chintai.net`                                         | CHINTAI                    | Same file as the site |
| `img.chintai.net`, `thumbnail.chintai.net`                | CHINTAI, listings          | 403                   |
| `cf.r-store.jp`                                           | R-Store                    | 200, `Allow: /`       |
| `bgoodjapan.s3.amazonaws.com`                             | BeGood, listings           | 403 (AccessDenied)    |
| `sa-site-production-strg.s3.ap-northeast-1.amazonaws.com` | Social Apartment, listings | 403 (AccessDenied)    |
| `aprilmoon.tokyo`                                         | april moon, listings       | Same file as the site |
| `pub-10606840d46041678456183a40a1950a.r2.dev`             | Modern Living Tokyo        | 404, none             |

An object store often answers 403 when a file simply does not exist. On Dec 27, 2026 the owner agreed to read that answer as RFC 9309 does, as no rules, for hosts that only hold pictures. A picture that is itself refused still stops the reader.

## Oakhouse

**Verdict: `no_ban_found`.**

Pages read:

- https://www.oakhouse.jp/robots.txt
- https://www.oakhouse.jp/ (footer links)
- https://www.oakhouse.jp/sitemap
- https://www.oakhouse.jp/about
- https://www.oakhouse.jp/privacy
- https://www.oakhouse.jp/tradelaw
- https://www.oakhouse.jp/smart/agreement (a rent discount scheme for tenants; nothing about the website)
- https://www.oakhouse.jp/helpcenter

Wording: no site terms were found. The footer says:

> Copyright © OAKHOUSE All Right Reserved.

Meaning: a plain copyright line. Nothing found on copying, automated reading, linking or commercial use.

`robots.txt`, group `*`: `Disallow: *p=`, `*?fid=`, `*/booster/`.

- `/house/{id}` and `/apartment/{id}`: allowed.
- Sitemap: allowed (listed in the file).
- Any address containing `p=` is closed, so never add such a query.

Plan table: "No site terms found; all rights reserved". Agrees.

Reader (Dec 26, 2026): works. Stored door.

- Homes come from the pages sitemap (1,277 building pages). Lists are empty without scripts, so a search opens nothing.
- 30 saved pages gave 546 rooms with no row dropped. A 25-page crawl and a repeat changed no stored room.
- Page signals: no `noimageindex` seen.
- Photos are on `www.oakhouse.jp/uploads/`, which `robots.txt` allows.
- Not kept: the surcharge for a second person, a second signing fee, the move-out settlement fee, fire insurance, and monthly extras written in the notes.

## COURI

**Verdict: `no_ban_found`.**

Pages read:

- https://couri-s.com/robots.txt
- https://couri-s.com/ (footer links)
- https://share-company.com/robots.txt
- https://share-company.com/ (the operator)
- https://share-company.com/privacypolicy/

Wording: no site terms were found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer links a privacy policy, a harassment policy (on Google Sites, not opened) and the operator.

`robots.txt`, group `*`: `Disallow: /wp-admin/`, `Allow: /wp-admin/admin-ajax.php`.

- `/house/{name}/`: allowed.
- Photo folder `/wp-content/`: allowed.

Page signal: `max-image-preview:large` on the COURI and operator pages.

Plan table: "Only a privacy policy is linked". Agrees.

Reader (Dec 26, 2026): written, checked on two house pages only. Stored door.

- The third house page was taken for a human check, and the source paused. The two pages read load an invisible reCAPTCHA for the contact form, and the opener counts a short page with the word "captcha" as a check. That is the likely cause, not a proven one. No full crawl has run.
- Page signals: `max-image-preview:large`, no `noimageindex`.
- Photos are on `share-park.com`, whose `robots.txt` has not been read.
- Not kept: insurance, campaigns, and discounts for long stays. A cleaning fee given before tax is kept before tax.

## Able

**Verdict: `no_ban_found`.**

Pages read:

- https://www.able.co.jp/robots.txt
- https://www.able.co.jp/ (footer links)
- https://www.able.co.jp/policy/
- https://www.able.co.jp/privacy/

Wording, from the site policy:

> 本サイトを利用される前に以下のご利用条件をお読み頂き、これらの条件にご同意された場合のみご利用ください。

Meaning: use the site only if you accept these conditions. The conditions that follow cover how adverts are checked, personal data, security, browsers, printing and cookies. None mentions copying, automated reading, reuse, linking or commercial use.

> 複数の不動産業者が媒介にあたっている部屋につきましては、情報の鮮度を保つため14日間の掲載期間をもって、一旦Web広告上から自動的に削除させております。

Meaning: rooms shared with other agents come off the web adverts after 14 days.

The footer says "Copyright © ABLE INC. All rights reserved."

`robots.txt`, group `*`: `Disallow: /servlet/qr/QrcodeServlet`, `/display/`, `/api/`, `/common/api/`.

- `/list/?…` and `/detail/Detail.do?bk=…`: allowed.
- Photo host: the plan's "`awsorg` images" host is unverified. `img.able.co.jp` answers 403 for `robots.txt`.

Plan table: agrees ("no ban on reading or reuse"). New: the footer copyright line, and the `img.able.co.jp` 403.

**Reader: live (kept 24 hours), built Dec 26, 2026.** At most 17 pages were opened.

- Page signals: no `noimageindex`, `max-image-preview:none` or `X-Robots-Tag` on the list and room pages read.
- Photos and floor plans come from `img.able.co.jp`, whose `robots.txt` answers 403. Opened since Dec 27, 2026 with the owner's yes.
- Filters: wards, layout, size, age, walk and the tick boxes were applied. The rent limit is ignored by the site, so it is not sent; lists are read cheapest first. "2F and up" did not narrow houses. A search that finds nothing appears to answer 404.
- One flat appears once for each shop that lets it (14 of 100 rows on one page were repeats).
- Not read: key, disinfection and support charges, insurance, and guarantor fees stated as a share of rent.

## Housecom

**Verdict: `no_ban_found`.**

Pages read:

- https://www.housecom.jp/robots.txt
- https://www.housecom.jp/ (footer links)
- https://www.housecom.jp/sitemap/
- https://www.housecom.jp/about-housecom/
- https://www.housecom.jp/solicitationpolicy/
- https://www.housecom.jp/privacy/

Wording: no terms page was found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer says:

> 当社を名乗る偽サイトにご注意ください

Meaning: beware of fake sites using our name.

> Copyright © Housecom. All Rights Reserved.

`robots.txt`, group `*`: `Disallow: /js/`, `/faq/readmore/`, `/faq/favorite/`, `/here/map/`, `/toiawase/*/`, `/*/pdf/`, `/*/print/`. A second group is for bingbot only.

- `/tokyo/{ward}ku-city/?…`, `/room_{id}/`, `/build_{id}/`: allowed.
- Inquiry, map, print and PDF pages: closed.
- Photo host: see below.

Plan table: agrees.

**Reader: live (kept 24 hours), built Dec 26, 2026.** At most 21 pages were opened.

- Page signals: `robots` is `index` on the list, building and room pages read; no `noimageindex` or `X-Robots-Tag`.
- Photos and floor plans come from `img-hc.s3-ap-northeast-1.amazonaws.com`, whose `robots.txt` answers 403. Opened since Dec 27, 2026 with the owner's yes.
- Filters: rent, size, age, layout and tags were applied, several tags together. `cc_byr` and `cc_wtm` are codes, not years or minutes; only walk codes 1 to 3 are used. `cc_wtm=7` answers 404.
- Lists show each room once; a building's page repeats it for each shop. Past rents on that page are not read.
- A dash for the fee, deposit or key money means none; a dash for renewal, cleaning or contract fee is left unknown.
- Not read: other one-off charges, monthly support plans, insurance and guarantor fees.

## goodroom

**Verdict: `no_ban_found`.**

Pages read:

- https://www.goodrooms.jp/robots.txt
- https://www.goodrooms.jp/ (footer links)
- https://lp.livingpass.goodrooms.jp/robots.txt (`Allow: /`)
- https://lp.livingpass.goodrooms.jp/202305001 (index of all terms)
- https://lp.livingpass.goodrooms.jp/202305001/2 (privacy, linked from the footer; its text was not read beyond a keyword search of the page source)
- https://lp.livingpass.goodrooms.jp/202305001/3 (**terms of the rental site**)
- https://lp.livingpass.goodrooms.jp/202305001/4 (subscription stay terms, the footer's "サービス利用規約")
- https://lp.livingpass.goodrooms.jp/202305001/12 (app policy, which repeats the rental terms)

The rental terms say they cover every service offered to **viewers** of the rental brokerage site goodroom. The banned acts include:

> 当社、広告主及び第三者の財産権（特許権、商標権、著作権等のあらゆる知的財産権を含む）またはプライバシーに関する権利等、あらゆる法的権利を侵害する行為

Meaning: do not infringe anyone's property, copyright, privacy or other legal rights.

> 本サービスの運営、当社の経営を妨げる恐れのある一切の行為

Meaning: do nothing that might obstruct the service or the company's business.

> その他、当社が不適切と判断する一切の行為

Meaning: nothing else the company judges inappropriate. The company may then stop serving that user.

No sentence names copying, automated reading, reuse of listings, linking or commercial use. The last two sentences are wide: goodroom could decide that automated reading falls under them.

The subscription terms (page 4) ban "commercial" **bookings** and reserve intellectual property in the site; they cover paid stays, not the rental listings.

`robots.txt`: Amazonbot is banned entirely. Group `*` closes account, API, auth, contact, favourite, inquiry, mypage, payment, preview, reservation, subscribe and several feature paths.

- `/search?pref=…&max=…&layout=…`: allowed.
- `/tokyo/detail/001/{id}/`: allowed.
- Photo host: unverified (see the table above).

Plan table: **differs.** The plan says "The only published terms cover its own subscription stays". There are published terms for the rental site too (page 3).

Reader (Dec 26, 2026): works. Live door.

- Ward, rent, layout, size and walk filters were checked on the results. Feature codes were checked only against the settings the search page shows back, apart from separate bath and pets on two room pages.
- A ward must be sent without the prefecture, or the two mean either.
- A list card shows one room of each building. On six saved lists that was 206 of 347 rooms.
- Page signals: no `noimageindex` seen.
- Photos are on `livingpass-image.goodrooms.jp`. Its `robots.txt` answers 403. Opened since Dec 27, 2026 with the owner's yes.

## Tokyo Sharehouse

**Verdict: `rights_reserved`. Owner's own testing only.**

Pages read:

- https://tokyosharehouse.com/robots.txt
- https://tokyosharehouse.com/jpn/ (footer links)
- https://tokyosharehouse.com/jpn/pages/terms/
- https://tokyosharehouse.com/jpn/pages/privacy/
- https://tokyosharehouse.com/jpn/pages/link/
- https://tokyosharehouse.com/jpn/company/

Wording, terms section 5:

> 本サイトに掲載されるすべての情報に関する特許権、商標権、著作権、プログラムその他の知的財産権は、当社及びその他の権利者に帰属します。無断での実施、使用、複製、転載、改変、その他の利用は著作権侵害となり、著作権侵害となり、法的に罰せられるほか、損害賠償を請求されることがあります。

Meaning: all rights in all posted information belong to the company and other holders. Unpermitted working, use, copying, reposting, alteration **or any other use** is copyright infringement, punishable by law, and damages may be claimed.

Section 9 also bans acts that obstruct the site's operation (本サイトの運営を妨げる行為) and anything else the company judges inappropriate.

Linking page:

> 「東京シェアハウス」はリンクフリーですが、リンクを貼って頂いた場合は、こちらのメールアドレスにご一報いただけると幸いです。

Meaning: linking is free; they would like to be told.

No sentence names automated reading or commercial use.

`robots.txt`, group `*`: no `Disallow` lines. Every plan address (area lists, `/house/room/{house}/empty/`, `/house/detail/{house}/`) is allowed.

Plan table: "call unauthorised copying infringement; I found no ban on automated reading". The second half agrees. The first half **understates**: the sentence covers any use, not only copying.

**Reader: live (kept 24 hours), built Dec 27, 2026, for the owner's own testing only.** 8 pages were opened, the last refused.

- Page signals: `index,follow`; no `noimageindex` or `max-image-preview` on the list, house and room-list pages read.
- Room photos come from `s3-ap-northeast-1.amazonaws.com` (`/tsh-resource/`), whose `robots.txt` answers 403, so none are kept or shown.
- Area lists show houses with a rent range, free ones first, then opening soon, then full. Rooms are read from each house's own page, which shows **at most three** free rooms.
- Filters: only the area is used. Their other filters were not tried, so none is sent.
- **Refused once:** a room-list page (`/house/room/{id}/empty/`) with few free rooms was taken for a login page, which paused the site for 24 hours. Every page carries a hidden login box, and such a page is short, so this is probably our check and not their refusal. The reader does not ask for those addresses.
- Not read: who lives in a house, and guarantee fees stated as a share of rent.

## CHINTAI

**Verdict: `rights_reserved`. Owner's own testing only.**

Pages read:

- https://www.chintai.net/robots.txt
- https://www.chintai.net/ (footer links)
- https://www.chintai.net/site_info/policy/
- https://www.chintai.net/site_info/privacy/

Wording, site policy section 1:

> 本サイト上で明示されている場合または当社・その他の権利者の許可を得ているものを除き、掲載情報およびこれに関する知的財産権を無断で実施、使用、複製、転載または改変その他の利用を行うことは著作権侵害となり、法的に罰せられることがあります。

Meaning: unless the site says otherwise or permission is given, working, using, copying, reposting, altering **or otherwise using** the posted information and its rights is copyright infringement and may be punished.

No sentence on automated reading, linking or commercial use.

`robots.txt`, group `*`: `Disallow: /inquiry/`.

- `/list/area/tokyo/{ward}/?…` and `/detail/bk/{id}/`: allowed.
- `/api/` is not closed by `robots.txt`; the plan does not open it.
- Photo hosts: `img.chintai.net` and `thumbnail.chintai.net` (seen on listing pages Dec 27).

Page signals: the site policy page is `noindex, follow`; the home page is `index, follow`.

Plan table: same understatement as Tokyo Sharehouse.

**Reader: live (kept 24 hours), built Dec 27, 2026, for the owner's own testing only.** 46 pages were opened.

- Page signals: list pages are `noindex`, room pages `index, follow`; no `noimageindex` or `max-image-preview`.
- Photos come from `img.chintai.net` and `thumbnail.chintai.net`, whose `robots.txt` answers 403, so none are kept or shown.
- Filters: wards, rent (monthly fee included), layout, size, age, walk and tick boxes were echoed back as ticked by the site. The rent menu jumps from ¥250,000 to ¥300,000. A list card can show a station farther than the walk asked for.
- One flat is advertised by several shops and is read once, on the best terms. Buildings with no name are common.
- Not read: rooms behind "残りN件", and agency fees stated as a share of rent.

## R-Store

**Verdict: `rights_reserved`. Owner's own testing only.**

Pages read:

- https://www.r-store.jp/robots.txt
- https://www.r-store.jp/ (footer links)
- https://www.r-store.jp/privacy/ (titled "privacy policy and intellectual property")
- https://www.r-store.jp/sitemap/
- https://www.r-store.jp/company/

Wording:

> 本サービスを通じて提供されるコンテンツの知的財産権は、全て当社又は当社に使用許諾を与えた第三者に帰属するものとします。

Meaning: all rights in the content belong to R-Store or its licensors.

> 目的の如何を問わず、当社のコンテンツの無断複製、無断転載、その他の無断二次利用行為等の国内及び国外の著作権法及びその他の法令により禁止される行為が発見された場合には、当社は直ちに法的措置をとるものとします

Meaning: whatever the purpose, if unpermitted copying, reposting or other secondary use **that law forbids** is found, they will take legal action at once.

No sentence on automated reading, linking or commercial use.

`robots.txt`, group `*`: `Allow: /`. Search and room pages are allowed; the photo host `cf.r-store.jp` also allows all.

Plan table: agrees.

**Reader: live (kept 24 hours), owner's own testing only, built Dec 26, 2026.** At most 45 addresses were opened, 31 of them the site's scripts, searched for the name of the vacant-only filter.

- Page signals: search pages are `noindex, follow`; no `noimageindex` or `X-Robots-Tag`.
- Photos come from `cf.r-store.jp`, whose `robots.txt` allows all.
- Filters: wards, rent with fees, size, age, walk, layout and the tick boxes were echoed back as applied. "Vacant only" (`sb_get_full`) returned nothing for every value tried, so it is not sent.
- Most listed flats are taken (about 95 in 100 in one ward). Lists are read newest first, at most 8 pages; taken flats are left out.
- A taken flat's own page gives no room and shows no rent, so a later check reports it as not found, not as closed.
- A list card gives rent and monthly fee only; the other fees come from the flat's page.

## Wave 2 sites

Checked **Dec 27, 2026**, before any of their listing pages was opened, under the same reader name and gap. Only `robots.txt`, the home page (for its footer links) and company and policy pages were opened.

## BeGood

**Verdict: `no_ban_found`.**

Pages read:

- https://bgj.co.jp/robots.txt
- https://bgj.co.jp/ (footer links)
- https://bgj.co.jp/company/
- https://bgj.co.jp/company/privacy/
- https://bgj.co.jp/qa/
- https://bgj.co.jp/wp-sitemap.xml, `wp-sitemap-posts-page-1.xml`, `wp-sitemap-posts-qa-1.xml` (to look for an unlinked terms page; there is none)

Wording: no site terms exist. The footer says:

> ©2023 BeGoodJapan Inc. All Rights Reserved.

The privacy policy, on why the site uses reCAPTCHA:

> 当社は、当社のWebサイトにおける不正アクセスや自動化された不正な操作等を防止するため、reCAPTCHAを利用しています。

Meaning: to stop unauthorised access and automated **improper** operations. It describes their own guard and sets no condition on visitors. Reading public pages slowly under our own name is not taken to be what it describes. A captcha that is actually shown stops the reader.

`robots.txt`, group `*`: `Disallow: /wp-admin/`, `Allow: /wp-admin/admin-ajax.php`. A sitemap is listed.

Page signal on the pages read: `max-image-preview:large`.

Reader (Dec 27, 2026): works. Stored door.

- A list of 8 pages names each house twice, its own page (stations, house rules) and its rooms page (every room). Both are filed under the rooms page's address. A full crawl is 120 pages for 56 houses; two houses outside Tokyo are dropped by their line names.
- 16 houses read live: 250 rooms, 30 free, none dropped. 50 rooms compared with the saved page, no field wrong. The first list also leaves one empty record a house, which ranking never sees.
- A rule that a house is for women only is stated only in the house rules on its own page.
- Page signals: `max-image-preview:large`.
- Photos are on `bgoodjapan.s3.amazonaws.com`, whose `robots.txt` answers 403. Opened since Dec 27, 2026 with the owner's yes.
- Not read: utilities, which the FAQ says the monthly fee includes, and move-in fees.

## Social Apartment

**Verdict: `no_ban_found`.**

Pages read:

- https://www.social-apartment.com/robots.txt
- https://www.social-apartment.com/ (footer links)
- https://www.social-apartment.com/privacy
- https://www.social-apartment.com/customer_harassment_policy
- https://www.global-agents.co.jp/robots.txt
- https://www.global-agents.co.jp/ (the operator)

Wording: no site terms were found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer says:

> Copyright © Global Agents All Rights Reserved.

`robots.txt` holds only a comment, so nothing is closed. `/sitemap.xml` answers 404.

Reader (Dec 27, 2026): works. Stored door.

- One list of every house, then one page for each with its free rooms. Only the 24 houses in the 23 wards are read, 25 pages a crawl; the other 20 are never served.
- A full crawl of all 44 houses read 59 rooms with none dropped, and a repeat changed nothing. All 59 matched the saved pages on rent, management fee, size, layout and date. 7 rooms looked at closely matched on utilities, deposit and key money.
- The advertised rent is the two-year plan's. One year costs 4,000 yen a month more and a shorter stay 8,000 more, which is not kept. Nor are the early-exit charge, guarantor, insurance and cleaning.
- Utilities shown as 0 yen are kept as unknown: the management fee covers only the shared areas.
- Page signals: none. Photos are not read; the room pages load theirs from `sa-site-production-strg.s3.ap-northeast-1.amazonaws.com`.

## april moon

**Verdict: `no_ban_found`.**

Pages read:

- https://aprilmoon.tokyo/robots.txt
- https://aprilmoon.tokyo/ (footer links)
- https://aprilmoon.tokyo/about/company-profile/
- https://aprilmoon.tokyo/about/company-profile/privacy-policy/
- https://aprilmoon.tokyo/wp-sitemap.xml and `wp-sitemap-posts-page-1.xml` (to look for an unlinked terms page; there is none)

Wording: no site terms were found. The privacy policy covers personal data only. It mentions refusing users who break 「本サービスの利用規約」 or use the service for improper ends (不正・不当な目的), but no such terms page is published. The pages end:

> (C) 2022 株式会社aprilmoon

`robots.txt`, group `*`: `Disallow: /wp-admin/`, `Allow: /wp-admin/admin-ajax.php`.

The reader opens only pages under `/sharehouse/` and the list of houses.

Reader (Dec 27, 2026): works. Stored door.

- One list of 22 houses, then each house's rooms view, which lists only free and coming rooms. A full crawl is 23 pages.
- 28 rooms, none dropped, a repeat changed nothing. All 28 compared: one field was wrong (two-person entry "please ask" kept as no, 4 rooms), and is fixed.
- Not read: the address (on another view), utilities and the handling fee. A room for men is read from its entry line (性別) or the 男性専用物件 tag.
- Page signals: `max-image-preview:large`. Photos are on `aprilmoon.tokyo`, which `robots.txt` allows.

## Modern Living Tokyo

**Verdict: `no_ban_found`. Taken in place of Come on UP.**

Pages read:

- https://modernlivingjapan.com/robots.txt
- https://modernlivingjapan.com/en (footer links)
- https://modernlivingjapan.com/en/terms
- https://modernlivingjapan.com/en/privacy
- https://modernlivingjapan.com/en/cancellation

Wording, terms of use (last updated January 2025), the whole of its section on rights:

> Our Service and its original content, features, and functionality are and will remain the exclusive property of Modern Living Tokyo and its licensors.

The terms also say that using the site means accepting them. No sentence names copying, reproduction, automated reading, reuse, permission, linking or commercial use.

**This is a judgement.** The line claims ownership and forbids nothing, so it is treated like a footer copyright line. Anyone reading it as a ban on reuse should set this source to `none`.

`robots.txt`, group `*`: `Allow: /`, `Disallow: /admin/`, `/api/`, `/dashboard/`, `/*/dashboard/`. A sitemap is listed. Nothing under `/api/` is ever asked for.

The site publishes figures about who lives in its houses. They are never read or kept.

Reader (Dec 27, 2026): works. Stored door.

- The sitemap names 91 Japanese building pages, each listing every room with its state and rent. A full crawl is 92 pages. Flats are read once a day, and so are the share houses, since their addresses do not tell them apart.
- 411 rooms in 89 buildings, none dropped. All 411 agreed with the data behind the site's own list on rent, size, floor, state and date.
- A date marked 予定 (expected) is kept as a plain date. A room offered only on inquiry, or not yet published, has an unknown status.
- During a move-in campaign the usual rent is kept, not the first 90 days' rent.
- Page signals: `index, follow`. Photos are not read; they are on `pub-10606840d46041678456183a40a1950a.r2.dev`, whose `robots.txt` answers 404.
- Not read: fees (the pages draw only a move-in total) and utilities, which are extra.

## Come on UP

**Verdict: `banned`. Matchi does not open it.**

Pages read:

- https://www.comeonup-house.com/robots.txt
- https://www.comeonup-house.com/ (footer links)
- https://www.comeonup-house.com/company
- https://www.comeonup-house.com/privacypolicy

Wording, in the privacy policy under 著作権・肖像権:

> 当社Webサイト内の文章や画像、すべてのコンテンツは著作権・肖像権等により保護されています。無断での使用や転用は禁止されています。

Meaning: all text, images and content are protected by copyright and likeness rights. **Use** or diversion without permission is forbidden.

`robots.txt`: `Disallow:` (nothing closed). Linking is allowed by the policy.

Plan table: **differs.** The plan says "Only a privacy policy is linked"; that policy carries the ban. No listing page was opened, so its photo host is unchecked.

## Cross House

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://x-house.co.jp/robots.txt
- https://x-house.co.jp/ (footer links)
- https://x-house.co.jp/policy/ (privacy only)
- https://x-house.co.jp/sitemap/

Wording: no site terms were found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer says:

> © 2026 XROSS HOUSE

`robots.txt`: a group naming AI crawlers (GPTBot, ClaudeBot and others) closes their `/ajax/`, `/fee/` and `/map/` paths and allows `/*/city/*/*/`. Our reader is not named there. Group `*` closes only addresses with sort, page, campaign, gender, room type, city or area queries.

Plan table: **differs.** The plan says to ask, because vacancies load through `/ajax/`. A furnished flat's own page states its rent, fees, size and whether it is free without that request.

Reader (Dec 27, 2026): works, for furnished flats (家具家電付きアパートメント). Stored door. 15 pages were opened.

- The sitemap names about 1,090 house pages in Tokyo. Flats and share houses share one kind of address, so a full crawl opens them all. Of 9 house pages opened, 7 were flats (not a fair sample).
- 7 flats compared with their pages: one field was missing (a women-only rule written in the title, 1 flat) and is fixed.
- Share-house rooms are **not read**: the page names one rent without saying which room it is for, and the room list arrives by a POST request the reader does not make.
- A flat is free or let as the page's room heading says. The day it falls free is not on the page, so it stays unknown.
- The monthly support fee is kept as the monthly fee. The entry fee is the usual one, not a campaign's. The re-contract fee is before tax, as written.
- Not kept: the 50,000 yen (before tax) move-out handling fee, the guarantor fee, utilities, and early-application penalties.
- Page signals: none seen. Photos are on `x-house.co.jp/storage/`, which `robots.txt` allows.

## J&F Plaza

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://jafplaza.com/robots.txt
- https://jafplaza.com/ (footer links)
- https://jafplaza.com/policy/ (personal data only)
- https://jafplaza.com/wp-sitemap.xml and `wp-sitemap-posts-page-1.xml` (to look for an unlinked terms page; there is none)

Wording: no site terms were found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer says:

> Copyright©J&F Plaza Co., Ltd. All Rights Reserved.

`robots.txt`, group `*`: `Disallow: /wp/wp-admin/`, `Allow: /wp/wp-admin/admin-ajax.php`. A sitemap is listed.

Reader (Dec 27, 2026): works. Stored door. 10 pages were opened.

- One sitemap of share houses, then one page each, with a table of every room. A small company: three houses in the 23 wards (38 rooms). Houses in Osaka, Aichi and Saitama are left out by their addresses.
- 15 rooms compared with the saved pages, no field wrong.
- The entry fee (入居費) is kept as the contract fee. A deposit is kept only where the house states one sum; a range is left unknown.
- Not read: utilities, the guarantor fee, flats it lets or brokers, and photos.
- Page signals: none seen.

## Interwhao

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://www.interwhao.co.jp/robots.txt
- https://www.interwhao.co.jp/ (footer links)
- https://www.interwhao.co.jp/us (company)
- https://www.interwhao.co.jp/sitemap_index.xml and `page-sitemap.xml` (to look for a terms or privacy page; there is none)

Wording: no site terms were found, and no sentence about copying, automated reading, reuse, linking or commercial use. The footer says:

> © 2005-2026 インターナショナルハウス（シェアハウス）ならインターワオ All Rights Reserved.

`robots.txt` names group `*` and closes nothing.

Reader (Dec 27, 2026): works. Stored door. 12 pages were opened.

- One list of the 14 houses in Tokyo, then one page each, with a table of the rooms being shown. A house outside the 23 wards is left out by its address. Kanagawa, Chiba and Saitama houses are not listed there.
- 16 rooms compared with the saved pages. Two faults found and fixed: a women-only toilet had marked three houses as women-only, and a date already past still read as coming soon.
- The first fee (入居管理料) is kept as the contract fee. Utilities are zero where the page says the monthly fee includes them.
- Rooms state their size in mats, and only some in square metres.
- Not read: deposit and key money, which the house pages do not state, and the area of an address beyond its block.
- Page signals: none seen. Photos are on `www.interwhao.co.jp`, which `robots.txt` allows.

## Zest share

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://www.zestshare.jp/robots.txt
- https://www.zestshare.jp/ (footer links)
- https://www.zestshare.jp/privacy/
- https://www.zestshare.jp/company/
- https://www.zestshare.jp/sitemap.xml (to look for a terms page; there is none)

Wording: no site terms were found. The privacy page is about personal information only, and no sentence about copying, automated reading, reuse, linking or commercial use was found on the pages read.

`robots.txt` closes only `/wp-admin/`.

Reader (Dec 27, 2026): works. Stored door. 13 pages were opened.

- One list of 24 houses, then one page each. A house outside the 23 wards is left out by its address. Most houses are for women only.
- A page prices only its free rooms, so a room that is let is not read.
- Six rooms compared with the saved pages: all six were right on rent, monthly fee, size, state, address and station.
- A mixed house states a rule for each floor, and a room takes its floor's rule.
- Not read: deposit, contract fee and minimum stay, which the house pages do not state, and the area of an address beyond its block.
- Page signals: `max-image-preview:large`, no `noimageindex`. Photos are on `www.zestshare.jp`, which `robots.txt` allows.

## R-Share

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://r-share-house.com/robots.txt
- https://r-share-house.com/ (footer links)
- https://r-share-house.com/privacy/
- https://r-share-house.com/page_sitemap/ (to look for a terms page; there is none)
- https://r-share-house.com/qa/

Wording: no site terms were found. The privacy page is about personal information only, and no sentence about copying, automated reading, reuse, linking or commercial use was found on the pages read. The footer says:

> Copyright（C）2025 Rバンク All Rights Reserved.

`robots.txt` closes nothing.

Reader (Dec 27, 2026): works. Stored door. 14 pages were opened.

- A paged list of houses, then one page each, showing only the rooms that are free or will be. Houses outside the 23 wards are left out by their address. Only two of the four list pages were opened.
- The address is the ward, sometimes with the district, never the block.
- The questions page says the monthly fee includes power, water, gas and internet, so utilities are zero.
- The part of the deposit that is kept is the cleaning fee. Where a house states a second figure for some rooms, it is left unknown.
- Eight rooms compared with the saved pages. Faults found and fixed: a coming room lost its date, a mixed house was not marked as mixed, and the conditions and fittings were not read.
- Not read: the guarantor fee, which depends on the company that accepts the person.
- Page signals: `max-image-preview:large`, no `noimageindex`. Photos are on `r-share-house.com`, which `robots.txt` allows.

## FineSelect

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://fineselect.jp/robots.txt (answered 404, so there are no rules)
- https://fineselect.jp/ (footer links)
- https://fineselect.jp/privacy/
- https://fineselect.jp/sitemap.html (to look for a terms page; there is none)
- https://fineselect.jp/company/

Wording: no site terms were found. The privacy page is about personal information only, and no sentence about copying, automated reading, reuse, linking or commercial use was found on the pages read. The footer says:

> Copyright © 2020 FINE SELECT Inc. All Rights Reserved.

Reader (Dec 27, 2026): works. Stored door. 15 pages were opened.

- One list for each of the 23 wards, then one page for each house. The company also has houses in Chiba, Kanagawa and Saitama, which are not opened. Its own house pages speak of about 90 to 150 houses. Only the Setagaya list and the list of all houses were opened, so how many are in the 23 wards is not known.
- A house's page tables only its free rooms. The address is the ward and district.
- Ten rooms compared with the saved pages: all ten were right on rent, monthly fee, deposit, size in mats, state and station.
- A note states what is kept from the deposit (償却) or only what is returned (返金). The second gives no figure for the kept part, so it stays unknown.
- Not read: what the monthly fee includes, the contract fee and the minimum stay, which the house pages do not state.
- Page signals: none seen. Photos are on `fineselect.jp`, which has no `robots.txt`.

## Share Place

**Verdict: `no_ban_found`.**

Pages read (Dec 27, 2026):

- https://rooms.rebita.co.jp/robots.txt and https://www.rebita.co.jp/robots.txt
- https://rooms.rebita.co.jp/ (footer links)
- https://www.rebita.co.jp/policy/ and https://www.rebita.co.jp/policy/web/ (the operator's website policy)

Wording: the website policy is about personal information, cookies and access logs. No sentence about copying, automated reading, reuse, linking or commercial use was found. The footer says:

> copyright©ReBITA All Rights Reserved

Neither `robots.txt` closes anything.

Reader (Dec 27, 2026): works. Stored door. 15 pages were opened across the two hosts.

- The property sitemap, then one page for each share house. Houses outside the 23 wards are left out by their address. The `path-` pages are ordinary rentals and are not read.
- A house's page lists its free rooms with rent and fee, above the deposit, the part of it kept, key money and renewal fee that every room shares.
- Nine rooms compared with the saved pages: all nine were right on rent, monthly fee, size, deposit and key money.
- The move-in date stays unknown. A room's own page carries a note such as "12月中旬入居可能見込み", but it gives no year and lacks the stations, so it is not read.
- The contract term stays unknown: a house page says two years where one of its rooms says one.
- Not read: utilities, the guarantor fee (a share of the rent), and what the house page says about who lives there.
- Page signals: `max-image-preview:large`, no `noimageindex`. Photos are on `rooms.rebita.co.jp`, which `robots.txt` allows.

## Tulip

**Verdict: `rights_reserved`. Stopped at the home page.**

Pages read (Dec 27, 2026): https://tulip-e.com/robots.txt and https://tulip-e.com/.

The footer says:

> copyright Tulip Real Estate Co., Ltd.全ての著作権はチューリップ不動産が所有します。※写真の無断転載を禁じます。

`robots.txt` closes only its WordPress admin and one plugin file. The sentence forbids reposting photos without permission. Whether its rooms may be read without photos is the owner's decision.

## SHARE PARK

**Verdict: `rights_reserved`. Stopped at the terms.**

Pages read (Dec 27, 2026): `robots.txt`, the home page, https://share-park.com/pages/sitepolicy/ and https://share-park.com/pages/company.

It is a listing site run by 株式会社シェアカンパニー, not an owner. Its terms say:

> 本サイトで掲載している写真、図面、画像、イラスト、プログラム、ロゴマーク、商標等の著作権、その他の知的財産権は、すべて当社およびその他の権利者に帰属します。本サイト上で掲載されている場合、又は、当社およびその他の権利者の許可を得ている場合を除き、著作権、その他の知的財産権を無断で使用、複製、送信、配布、転載または改変その他の利用を行うことは著作権侵害となり法的に罰せられるほか、損害賠償を請求される

## SHARE HOUSE 180°

**Verdict: `no_ban_found`. No reader was built.**

Pages read (Dec 27, 2026): `robots.txt`, the home, privacy, company and Kanto vacancy pages, the sitemaps, one house page and one ward page. No terms page was found, and `robots.txt` closes nothing.

A house page states the address, stations, monthly fee, utilities and size range for the whole house, and loads its room table by script. The one page that lists every vacancy gives rent and room number but no address or fee. A reader would need both, so none was built.

## Borderless House

**Not checked (Dec 27, 2026).** `robots.txt` could not be reached: the connection failed twice on `www.borderless-house.jp` and once on `borderless-house.jp`, though both names resolve. No page was opened.

## Kizunaya

**Verdict: `no_ban_found`. No reader was built.**

Pages read (Dec 27, 2026): `robots.txt`, the home, company, sitemap, privacy and house list pages, and two house pages. No terms page was found. `robots.txt` closes only `/wp-admin/`. The footer says:

> © KIZUNAYA,Inc.

A house page gives everything a reader needs: the address, stations, each free room's size and rent, the monthly fee, the contract fee and the cleaning fee. But it says:

> サイト表記家賃価格は2年割適用金額となります

The listed rent is what someone staying two years pays. A shorter stay pays ¥6,000 a month more, or ¥3,000 more from six months. A reader can state only one rent, and each figure must be written on the page, so it would show every shorter stay as cheaper than it is. It needs rent by length of stay.

## Rose House

**Verdict: `no_ban_found`. No reader was built.**

Pages read (Dec 27, 2026): `robots.txt` (it closes `/app/` and `/j/` and asks for 5 seconds between pages), the home, guide, house list and two house pages. No terms page was found. The privacy page is under a closed path and was not opened.

The house pages give no address, saying 防犯上、地図は掲載いたしません, and no rent. Free rooms are named only on the home page, without a ward, so they cannot be placed.
