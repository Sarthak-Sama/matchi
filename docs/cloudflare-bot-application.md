# Cloudflare verified bot application: draft

**Nothing has been sent.** The owner sends this from their own Cloudflare account, after the list below is done. Text in `[brackets]` is theirs to fill in. Approval is not guaranteed, and it does not replace a site's permission.

Sources: [Web Bot Auth](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/) and [Verified bots](https://developers.cloudflare.com/bots/concepts/bot/verified-bots/), read for this draft. Check them again before sending.

## Before sending

1. **Be a business.** Cloudflare accepts an organisation or business, not a person running a bot for their own use.
2. **Make a key**, once, and keep it out of the repository and chat:

   ```sh
   node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"
   ```

3. **Set these** for both the worker (which signs requests) and the website (which serves the page and the public key, and signs that response, so it needs the private key too):

   ```sh
   BOT_SIGNING_KEY=        # the line from step 2. Unset: nothing is signed, no key is served
   BOT_SITE_URL=           # https://your-domain, with no path
   BOT_OPERATOR_NAME=      # website only: the business
   BOT_CONTACT_EMAIL=      # website only: until set, /bot says so and is not indexed
   ```

4. **Publish** `https://[domain]/bot` and `https://[domain]/.well-known/http-message-signatures-directory`, over HTTPS, with no login or bot challenge in front. A shared hosting domain such as `*.vercel.app` does not count.
5. **Publish a privacy policy and terms** that agree with `/bot`. Cloudflare checks them against each other, and Matchi has neither yet.
6. **Do what `/bot` promises.** When somebody writes to stop, set `enabled = false` for their source. Settle the sources allowed only for the owner's own testing (`docs/source-terms.md`): a business reading for others needs their permission, or leaves them off.
7. Optional: test a signed request against `https://crawltest.com/cdn-cgi/web-bot-auth` (401 means well formed and not yet known).

## The form

In the Cloudflare dashboard: BotBase, Submission form.

| Field                       | Answer                                                                            |
| --------------------------- | --------------------------------------------------------------------------------- |
| Identity attestation method | Web Bot Auth                                                                      |
| Signature URL               | `https://[domain]/.well-known/http-message-signatures-directory`                  |
| Bot name                    | MatchiBot                                                                         |
| Operator                    | [business name and address]                                                       |
| Contact                     | [email address]                                                                   |
| Documentation               | `https://[domain]/bot`                                                            |
| User agent                  | `MatchiBot/0.1 (+https://[domain]/bot)`                                           |
| Behaviour                   | Search (keeps an index of homes) and Agent (looks up pages for a person)          |
| Access                      | Direct: only [business name] can send requests as MatchiBot, from its own servers |

### Description

> MatchiBot reads property and share house websites in Japan for Matchi, a service that helps people find a home in Tokyo. People compare homes in Matchi and go to the advertising site to inquire.
>
> It reads only sites added to its list by hand: their sitemaps, list pages, pages of single homes, robots.txt and, where allowed, pictures, which are not kept. Some sites are read every six hours; others only while a person is searching or waiting for news of new homes, and what is read from those is shown for at most 24 hours.
>
> It obeys robots.txt, including Crawl-delay and rules naming MatchiBot, and honours noimageindex. It waits at least 3 seconds after a page before its next request to a site. A 401, 403, 407, 429, CAPTCHA or login page stops it on that whole site for at least 24 hours. It only fetches pages: no logins, forms, cookies or CAPTCHA solving. Requests are signed, and each signature lasts 60 seconds.
>
> To stop it: disallow `MatchiBot` in robots.txt, or write to [email address].
