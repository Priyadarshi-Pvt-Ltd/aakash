# Operations guide

How aakashpriyadarshi.com is built, changed, deployed, tested and recovered. For editing content, see the
[README](../README.md). For the rules every contributor and coding agent follows, see [AGENTS.md](../AGENTS.md).

## 1. Architecture

```
Visitor ──► Cloudflare (DNS, proxy, WAF/bot features, edge rate-limit rule, Email Routing)
              │
              ▼
           Railway service "website" (Docker, one replica, region asia-southeast1)
              │  node src/server.mjs  — one runtime dependency (pg, for the shop's database)
              │   ├─ serves the static pages in DIST_DIR (/app/site/dist) with security headers and real 404s
              │   ├─ POST /api/subscribe        → Kit v4 (subscribers, form 10250837 double opt-in, tags)
              │   ├─ GET  /api/preferences/status, POST /api/preferences → signed preference links (read-only page + explicit Confirm)
              │   ├─ POST /api/contact          → Resend → author@aakashpriyadarshi.com (Cloudflare Email Routing → Gmail)
              │   ├─ POST /api/event            → allowlisted analytics events in the Railway logs
              │   └─ GET  /healthz              → Railway health check
              │
              └─ Turnstile siteverify (every form), Kit and Resend APIs (server-side keys only)
```

- **Static generator:** `src/build.mjs` turns `content/` + `assets/` into `dist/` (pages, sitemap, robots, RSS,
  llms.txt, manifest). No framework.
- **Server:** `src/server.mjs`. Scheduled journal essays are published by the running server: every 15 minutes it
  checks for essays whose date has arrived, builds into a fresh `dist-build-<timestamp>` directory beside `DIST_DIR`
  and switches to it (no rename, so it works on overlay filesystems as the `node` user).
- **State:** none on disk that matters. The Kit `interests` custom field is the durable record of subscriber topics
  and any unfinished tag work (`a,b;pending:b`). In-memory state (rate limits, idempotency cache, retry queue) may be
  lost on restart by design.
- **Client:** `assets/site.js` and `assets/site.css`, self-hosted fonts, strict CSP. Page-specific modules load only where
  used (`journey.js` on /journey, `quotes-stack.js` on /quotes, `arch.js` on project pages with a demonstration).
  Motion (`assets/vendor/motion-14.14.0.min.js`, MIT, pinned, SHA-256 checked by a test) is loaded lazily by those
  modules and never when `prefers-reduced-motion` is set. Every enhanced page is complete without JavaScript.
- **Keys in Railway (`src/keys.mjs`):** the one list of every key and secret the site reads from Railway. `/admin/settings`
  → *Keys in Railway* shows, for each, whether it is set and (button *Check keys*) the HTTP status its service returns to
  one harmless read-only request made with it: 200 means the key works. Secrets with no service to ask (webhook secrets,
  `AUTH_SECRET`, `PREFS_SECRET`) show as set or not set. Values are never shown or logged.

  **Rule for every new key:** any pull request that makes the site read a new key, token or secret from Railway also
  adds it to `src/keys.mjs` in the same PR, with a read-only check whenever the service has one (a list or "who am I"
  request; never one that sends, charges, creates or changes anything), and adds a test for it in `tests/keys.test.mjs`.
  A test fails if a key the code reads is missing from the list.
- **Visual identity:** the author / developer dual design, typography, palette, 3D book, reader themes. Preserve it;
  changes to the look need the author's request.

### Content gates

| Content | Stays hidden until | Mechanism |
| --- | --- | --- |
| Journal drafts (`content/journal/drafts/`) | The author approves each essay individually | Never built; the Dockerfile deletes the folder. Publishing = move the file to `content/journal/` with `status: ready` and a `date:` in a PR that states the approval. |
| First chapter (`content/excerpt/excerpt.md`) | The author confirms either the official book launch or Clever Fox's explicit early preview approval | Live when `book.excerpt.enabled` is `true` and either `book.launchConfirmed` or `book.excerpt.earlyReleaseApproved` is `true`. Dates never enable it. |
| SkyGuard AI submission material | Never (confidential submission) | No repository link, results, diagrams or evidence in `content/projects.json` or `assets/`. |

## 2. Development workflow

`main` is production: Railway deploys every commit on `main`.

1. Branch from the latest `main`: `feature/…`, `fix/…`, `content/…`, `chore/…`. Never push to `main` directly.
2. Make the change with regression tests (every bug fix gets one). Run `npm test` locally, plus `npm run test:docker`
   if the Dockerfile, start-up or publishing changed, and `npm run qa` if pages or styles changed.
3. Open a pull request using the template. CI (GitHub Actions) and CodeRabbit (`.coderabbit.yaml`) run automatically.
   CodeRabbit pauses after several pushes; comment `@coderabbitai review` to resume.
4. Address every CodeRabbit finding: fix it, or reply with the reason. Resolve the threads once addressed.
5. The PR is ready when CI is green, CodeRabbit's pre-merge checks pass and no review thread is unresolved.
6. **The author approves and merges** (squash merge). No automatic merging; agents never merge without the author's
   explicit approval for that PR.
7. After merging, check the deploy (section 3).

GitHub plan note: the `Protect main` ruleset exists but GitHub enforces rulesets on private repositories only on paid
plans, so this workflow is followed by convention, by CodeRabbit's checks and by the agent instructions.

### Marketplace listings

Open **Settings → Book distribution** to manage Amazon listings for each marketplace and format. The author-confirmed Kindle, paperback and hardcover listings are recorded in `book.marketplaceListings` in `content/site.json`, which keeps all country links visible in the initial HTML and Markdown. India’s existing Amazon, Flipkart and Ziffybees print links remain in the Indian catalog. A saved dashboard entry for the same marketplace and format takes precedence, so an edition can be replaced or taken offline there. Enter an ASIN from the KDP Bookshelf and use the preview to verify the title, format and buy button. Enter an ISBN and local price only if you can verify them. Select the publishing checkbox and save to add the link to the public pages. Clear the checkbox and save to take a listing offline. Optional dates are inclusive for the first day to show and exclusive for the first day to hide, using the India calendar.

The six Clever Fox print links in India come from the existing book configuration. For Kindle in India, Amazon.in links expire on 27 February 2027. The Amazon.com Kindle listing serves India only if you confirm Indian Kindle account eligibility in the editor. Verify this with an eligible Amazon account. The US price is shown in USD.

The worldwide directory, book page, shop, chapter and AI-readable files use the same approved catalogue. The next request to the saving Railway replica gets the new links. Other replicas use the existing settings refresh interval. The public responses that contain catalogue fragments and the separate country lookup set `Cache-Control: no-store`. Preserve this behavior in any future Cloudflare cache rules. Automatic selection uses `CF-IPCountry` from the trusted proxy path. The selector remembers a manual choice on that browser. The admin preview uses a region parameter for that visit.

When testing a new listing, use the raw HTML of `/book/worldwide` and `/book` to verify the direct destination and compare it with the equivalent Markdown. Verify that the directory appears in the sitemap and that the page works with JavaScript disabled. In Search Console, inspect the directory and compare the fetched HTML with the live listing. Amazon controls purchases and availability on its own storefronts.

## 3. Deployment

- **Trigger:** a merge to `main` on `Priyadarshi-Pvt-Ltd/aakash`. Railway builds the `Dockerfile` and replaces the
  running deployment once `/healthz` answers (60 s timeout). Enable **Wait for CI** (Railway service → Settings →
  Source) so a commit deploys only after GitHub Actions passes.
- **Image:** `node:22-alpine`, `NODE_ENV=production`, the site built at image build time into `/app/site/dist`,
  journal drafts deleted, runs as `USER node`; only `/app/site` is writable.
- **Domain:** `aakashpriyadarshi.com` and `www` → Railway (port 8080) through Cloudflare. Other hostnames redirect to
  the canonical domain.
- **Verify after deploy:**
  1. Railway → Deployments: the new deployment is `SUCCESS` and the previous one `REMOVED`.
  2. Deploy logs show `start` with no `server_error`, `turnstile_blocked_config` or `scheduled_publish_failed`.
  3. Open the changed pages on the live site (and `/healthz`).

### Book launch analytics

The GA4 web stream ID is public and goes in `analytics.ga4Id` in `content/site.json`. Clear it to disable GA4. In
the stream settings, turn off Enhanced Measurement for this stream so the site controls which interactions it sends
and avoids duplicate clicks and form events. The site loads the Google tag only after opt-in on public pages and keeps
it off private pages and the privacy settings page. It sends one `page_view` per tracked page, plus `excerpt_cta`,
`excerpt_open`, `excerpt_progress`, `excerpt_end_cta`, `generate_lead` and `retailer_click` when those actions occur.
Retail clicks carry store, binding and placement where known. `review_click` measures a visit to the review form.
`reader_letter_sent` counts acceptance by the mail provider. Reader letters use the existing private contact route
and Reply-To. They are independent of Kit and Collector’s Box orders. `card_download`, `copy_link` and `share`
record actions on the reader’s device. A share handoff cannot confirm that someone published a post.
Check the public card preview before saving. Never add free text from a letter or a card to event properties.
Mark `generate_lead` and `excerpt_open` as key events in GA4 and check Realtime after going live. `generate_lead`
counts newsletter requests accepted by the site. Check Kit separately for confirmed subscribers. Retailer sales are
reported by the retailers. Use `utm_source=kit&utm_medium=email&utm_campaign=chapter_one` in the launch email link.

Film engagement uses the same analytics consent. `video_start` counts playback and `video_complete` counts reaching
the end. `video_whatsapp`, `video_copy_link`, `video_copy_message`, `video_download` and `video_share` describe sharing actions.
File sharing includes the film’s own language-specific text. Some apps discard captions, so the same message can
be copied separately. Keep message text out of analytics.
The `film` parameter identifies the clip or the library. `chapter_read_click` and `purchase_click` record a click
through to the free chapter or the edition picker. Use retailer click events for outbound visits. Sales are
reported separately by the retailers.

## 4. Testing

| Command | What it covers |
| --- | --- |
| `npm test` | Build/SEO/privacy of the output, the first-chapter launch gate, APIs against mocked Kit/Resend/Turnstile, Playwright browser tests (development server), CSP-enforced production server |
| `npm run test:unit` | Build, chapter gate, visual-feature (journey, quotes, architecture; confidentiality) and API tests |
| `npm run test:ui` / `npm run test:csp` | Browser tests incl. drag, keyboard, reduced motion (development server) / CSP-enforced production server |
| `npm run test:docker` | Builds the real Dockerfile, checks the initial build, publishes a scheduled essay as `USER node`, checks it survives a restart |
| `npm run qa` | Screenshots at 360–1440 px plus overflow, overlapping text, tap-target and axe-core checks → `qa/` |

The shop's tests need a throwaway Postgres: set `TEST_DATABASE_URL` (CI starts one as a service container; locally, any empty
database works, e.g. `postgres://postgres@127.0.0.1:5432/apt_test`). Each test server gets its own schema in it.

CI runs all of them on every pull request and push to `main`. Tests never contact the real Kit, Resend or
Turnstile, so they cannot email anyone or change real subscribers. Live checks on production use only the dedicated
test address, and the test subscriber is unsubscribed afterwards.

Needs: Node 22, `npm ci`, `npx playwright install chromium`, Docker for `test:docker`.

## 5. Environment variables (names only)

Values live in Railway → service `website` → Variables. Never commit them or put them in client code.

| Name | Required | Purpose |
| --- | --- | --- |
| `KIT_API_KEY` | yes | Kit v4 API key |
| `RESEND_API_KEY` or `RESEND_API` | yes | Resend API key (either name) |
| `TURNSTILE_SECRET` | yes (production) | Turnstile siteverify secret; forms fail closed without it |
| `TURNSTILE_HOSTNAMES` | set | Hostnames accepted from siteverify (default the two site hostnames) |
| `PORT` | set by Railway | Listen port (8080) |
| `ADMIN_EMAILS` | for the admin area | Comma-separated addresses that may sign in at `/login` (case-insensitive). Empty: sign-in is off |
| `AUTH_SECRET` | for the admin area | At least 32 random characters; signs session cookies and the HMAC of emailed codes. Changing it signs everyone out (passwords stay) |
| `PARTNER_PAYOUT_KEY` | for partner payout details | 32 random bytes encoded as 64 hexadecimal characters. Separate from `AUTH_SECRET`. Keep a secure recovery copy. Without it, payout setup is unavailable |
| `DATABASE_URL` | for the shop | Connection string of the Railway Postgres database (orders, letters, partners, settings). Unset: the shop stays off. In Railway, reference the database service's private URL (`${{Postgres.DATABASE_URL}}`) |
| `DATABASE_SCHEMA`, `DATABASE_CONNECT_DELAYS_MS` | tests only | Use a separate schema inside the database; override the start-up retry waits |
| `STRIPE_SECRET_KEY` | for live Stripe payments | Live Stripe secret key (`sk_live_…`, or a restricted `rk_live_…` with Checkout Sessions write access). Used when `STRIPE_MODE` is `live`, or when no sandbox key is set. Server-side only |
| `STRIPE_WEBHOOK_SECRET` | for live Stripe payments | Signing secret (`whsec_…`) of the **live** account's webhook endpoint `https://aakashpriyadarshi.com/api/shop/stripe-webhook`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` |
| `STRIPE_TEST_SECRET_KEY` | for sandbox testing | Sandbox key (`sk_test_…` / `rk_test_…`). A live key here is refused. While it is set (and `STRIPE_MODE` is not `live`) the shop takes sandbox payments: only the signed-in preview can buy |
| `STRIPE_TEST_WEBHOOK_SECRET` | for sandbox testing | Signing secret of the **sandbox** webhook endpoint at the same address and events. The endpoint accepts events signed with either secret; each order is looked up with the key of its own environment |
| `STRIPE_MODE` | optional | `test` or `live`: which set of Stripe credentials takes new payments. Unset: the sandbox when `STRIPE_TEST_SECRET_KEY` is set, otherwise live. Launch = set `STRIPE_MODE=live`; the sandbox keys can stay |
| `SMOKE_WEBHOOK_WAIT_MS` | optional | How long the admin payment smoke test waits for Stripe's webhook (default 20000) |
| `PAYMENT_PROVIDER` | optional | `stripe` or `razorpay`: which provider takes new payments when both have keys. Unset: Stripe if `STRIPE_SECRET_KEY` is set, otherwise Razorpay. Existing orders always settle with the provider they were made with |
| `RAZORPAY_KEY_ID` | for the shop (Razorpay) | Razorpay key id (`rzp_test_…` for test mode, `rzp_live_…` for live). The only Razorpay value the browser sees |
| `RAZORPAY_KEY_SECRET` | for the shop (Razorpay) | Razorpay key secret. Server-side only: creates orders and verifies payment signatures |
| `RAZORPAY_WEBHOOK_SECRET` | for the shop (Razorpay) | Secret of the Razorpay webhook (`https://aakashpriyadarshi.com/api/shop/webhook`, events `payment.captured` and `order.paid`). Settles payments if a buyer closes the tab before the browser confirms |
| (all keys above) | | Listed with a live check on `/admin/settings` → *Keys in Railway* (`src/keys.mjs`). A new key must be added there too (see Architecture) |
| `PREFS_SECRET` | optional | Signs preference links; defaults to a key derived from `KIT_API_KEY` |
| `KIT_FORM_ID` | optional | Double opt-in form (default `10250837`) |
| `KIT_TAGS` | optional | JSON map interest → tag id, overrides the built-in ids |
| `KIT_DEARYOU_FORM_ID` | optional | Separate Kit double opt-in form for DearYou release emails. Set with `KIT_TAGS.dearyou_release` to show signup |
| `KIT_INTERESTS_FIELD` | optional | Custom field holding interests (default `interests`) |
| `KIT_RECONCILE`, `KIT_RECONCILE_DELAY_MS`, `KIT_RECONCILE_INTERVAL_MS` | optional | Recovery sweep on/off, first run (2 min) and interval (6 h) |
| `KIT_RETRY_BASE_MS`, `KIT_RETRY_TICK_MS`, `MAIL_RETRY_BASE_MS` | optional | Retry backoff tuning |
| `CONTACT_TO`, `RESEND_FROM`, `RESEND_DOMAIN` | optional | Contact email recipient and sender |
| `ALLOWED_ORIGINS`, `EXTRA_HOSTS`, `TRUST_PROXY` | optional | Extra API origins, extra served hostnames, client-IP trust mode |
| `DIST_DIR`, `NODE_ENV` | set in Dockerfile | Output directory, production mode |
| `KIT_API_BASE`, `RESEND_API_BASE`, `TURNSTILE_VERIFY_URL` | tests only | Point the server at mocks |
| `BUILD_DRAFTS`, `BUILD_DATE` | local/tests only | Private draft preview; fixed build date for tests |

Public identifiers in the repository (Turnstile site key, Kit form and tag ids) are not secrets.

## 5a. Sign-in (`/login`) and the private admin area (`/admin`)

- `/login` is the site's sign-in page for admins and partners. Signed-out visits to `/admin/*` go there. Signed-in admins
  go to `/admin` and signed-in partners go to `/partner`. The sign-in page links to `/partners` when joining or applications are open.
- **Sign-in is an email address and a password** (admins in `ADMIN_EMAILS`, and active partners). Signing in sends no
  email, which keeps Resend's free monthly allowance for orders. Passwords are kept only as scrypt hashes in the
  `accounts` table (at least 10 characters); the sign-in form is protected by Turnstile (action `login`).
- **Email is used only to prove an address**: a 6-digit code for **Set or reset your password**, or to join the partner
  programme (`/partners`). Codes are stored only as an HMAC (`auth_codes`),
  last 10 minutes, allow 5 tries, work once, and the newest code replaces the last. The code form uses Turnstile action
  `reset`; joining uses `join`.
- Setting or resetting a password signs out every other session for that address (sessions made before the change are
  refused; the change is picked up by other processes within a minute).
- Every form gives the same answer for any address. Limits: sign-in 10 tries per 15 minutes per IP and 8 per address;
  codes 5 requests per 15 minutes per IP, 3 emails per hour per address, and at most 100 code emails a day for
  non-admin addresses (admins are never blocked by that budget). A failed send doesn't count.
- Sign-in sets an HttpOnly, Secure, SameSite=Lax cookie (`__Host-ap_admin`) for 14 days. Sign out from the admin bar.
- Sign-in needs the database (`DATABASE_URL`). The old link addresses (`/login/verify`, `/admin/auth`) just lead to `/login`.
- Gmail usually files code emails under the **Updates** tab, not Primary.
- Admin pages are built into `dist/.admin/` (never served as static files) and sent by the server only after sign-in,
  with `noindex` and `no-store`. `/admin` and `/login` are disallowed in `robots.txt` and absent from the sitemap.
- To sign everyone out, change `AUTH_SECRET`. To remove access, remove the address from `ADMIN_EMAILS`.
- Tools: **Email signature** (`/admin/signature`), a live signature builder that copies a Gmail-ready signature.

## 5b. Shop, collector's letters and partners

> **Switches (since the settings page):** the author controls the features at **`/admin/settings`**, stored in the
> database and applied at once on the server that saved them; any other running server process picks them up within a minute
> (the site runs as one replica, so this only matters while a deploy overlaps the old one). `content/shop.json` only holds the defaults.
> - **Shop pages** (`visible`): `/book/buy` and `/book/collectors-edition` are public as a showcase. Off: visitors are
>   sent to `/book`; the author can still preview.
> - **Partner programme** controls applications. With `partners.open` set to false, the server ignores
>   any old `join` setting in Postgres. The admin switch now writes `applications`. Turning it on never
>   enables automatic membership in this configuration. The admin settings API retains the `join` field
>   for that switch. Public `/api/shop/config` reports `join: false` and `apply: true` when accepting applications.
> - **Checkout**: takes orders only when the switch is on **and** nothing is missing: storage, the payment provider's keys and
>   webhook secret (Stripe or Razorpay), a price and shipping for the Collector's Box, confirmed box contents, and the two numbers in the shop
>   terms (days to dispatch, days to report damage). The page lists what is still missing. These replace the old
>   build-time `[CONFIRM]` checks; where the notes below say "set in shop.json", the settings page now does it.
> - **Storage on Railway:** a Postgres database service in the same Railway project; the website service gets its
>   `DATABASE_URL` as a variable reference. The tables are created on first start (and are left alone afterwards); the
>   server tries a few times to reach the database at start-up and, if it cannot, logs `store_unavailable
>   connect_failed` and keeps serving the site with the shop off. **Rollbacks need care:** only a build that reads
>   PostgreSQL can settle and email the orders stored there (see "Bad deploy" in section 6).
> - **Direct order commission:** no commission is recorded on a partner's own order (same mailbox, or signed in as that
>   partner). That cannot catch a second address, so look at the buyer before paying: commission is only owed after
>   delivery, and every payout is made by hand.
> - **Partner payout details**: set `PARTNER_PAYOUT_KEY` in Railway to enable the form at `/partner`. The author can
>   view the selected partner's details under `/admin/partners` → *Record a payout* → *View payment details*. Check
>   the recipient in your bank or UPI app before sending. Settle against the gross commission in the payout ledger.
>   If withholding applies, keep the gross, tax, net transfer and reference in your accounting records.
>   Keep the encryption key securely alongside your recovery plan for the database. If the key is lost and cannot
>   be restored, ask partners to save their payout details again with the replacement key.
> - **Collector's Edition page:** item pictures are transparent WebP files in `assets/img/box/`; positions are in
>   `assets/shop.js` (`WIDE` / `TALL`). With reduced motion or no JavaScript the same items show as a plain grid.

Everything is **off** until all of these are true: `"enabled": true` in `content/shop.json`, and the server has
`DATABASE_URL` and one payment provider's keys and webhook secret (Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`;
or Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`). `/admin/settings` has a setup checklist
with the exact steps and shows which variables are set (never their values). A signed-in admin can preview the shop and
place preview orders with test keys (`rk_test_…` / `sk_test_…` / `rzp_test_…`). Stripe sandbox checkout is available only to signed-in admins.

- **Editions** (`content/shop.json`): the Collector's Box is the only edition sold here. Paperback, Kindle and Hardcover
  are handled by the publisher and link to their listings in `site.json` → `book.retailers` when available. Set the box's
  price and shipping in rupees at `/admin/settings`. Boxes are limited (`limit`) and numbered in payment order.
- **Pictures**: each edition shows an animated scene drawn around the real cover (a floating paperback, an e-reader,
  a turning signed hardcover, a numbered box whose lid lifts as it comes into view). To use a photo instead, add
  `assets/img/<name>.jpg` and `<name>.webp` (4:3, about 1600×1200) and set that edition's `"image": "<name>"` in
  `content/shop.json`; the build swaps it in. All motion stops with reduced motion and pauses off-screen.
- **Payments**: the server computes every amount. With **Stripe**, it creates a Checkout Session (Stripe's hosted page,
  no SDK, no Stripe script on the site) using the Collector's Box catalog product ID in `content/shop.json` and an inline
  price for the server-computed total, including shipping and any discount. Use that same product ID in the sandbox and the live Stripe account.
  The buyer pays there and returns to the order page; the
  order is marked paid only when Stripe reports that session paid for this order's amount and currency, either on the
  return or through the signed webhook (`Stripe-Signature`, five-minute tolerance). The order's access key is kept in the
  buyer's browser and never sent to Stripe. An expired, unpaid session releases its reservation at once. A Stripe page stays open at least 31 minutes, so with Stripe connected the stock hold is at least 33 minutes (a unit stays reserved while it can still be paid for). `STRIPE_API_BASE` / `RAZORPAY_API_BASE` (tests only) must be `https://` (or a loopback address); anything else switches that provider off, so a key is never sent in clear text. With
  **Razorpay**, it creates the Razorpay order; the browser opens Razorpay Checkout; the order is marked paid only when
  the HMAC signature checks out **and** Razorpay reports the payment captured (an authorised payment is captured for
  the exact amount), or when a signed webhook for a captured payment arrives. Either way, exactly once. Each order
  remembers its provider (`orders.provider`; `rzp_order` / `rzp_payment` hold that provider's references). Orders remember the key mode: test orders never count against live stock, numbering, coupon
  limits or commission, and their emails say `[TEST]`. Unpaid checkouts hold stock (and one-use codes) for
  `holdMinutes`. A payment that arrives after an edition filled is kept but left unnumbered, logged as
  `order_oversold_error` and flagged in the author's alert, to refund or fulfil. Cancelling a numbered order releases its number; the next paid box takes the lowest free number.
- **Emails**: confirmation to the buyer (with their private order link), new-order alert to `CONTACT_TO`, a tracking
  email when an order is marked shipped. These are written to an outbox in the same transaction as the change and
  retried with backoff (fixed idempotency keys, capped at a few hours, never abandoned) until Resend accepts them; the order detail shows their state and has **Send now**. Resend remembers an idempotency key for 24 hours, so an email that was marked "sending" and is still unsent after 20 hours is not sent again by itself (it could already have been delivered): the log says `outbox_needs_review` with the order; check the order, then press **Send now**. Also:
  the letter copy on request and partner invitations.
- **Letters** (Collector's Box only): after payment, the order page and receipt invite readers to write privately to
  Aakash. Aakash writes back himself and seals his reply in the box. With no submission, include the letter to readers
  (`letters.readerLetter` in `content/shop.json`, printable from the private order screen).
  In `/admin/orders`, open the order to read the submission and write by hand or print a reply on letterhead. The
  print composer does not save the reply. Include it in the box, check **I included my personal reply in the box**,
  then mark the order packed. If the buyer edited or withdrew the note, reopen the order to see the latest choice.
  Existing `personal` letters keep their original fulfilment. New notes for Aakash use `reply` in the existing mode
  column. An optional copy goes to the buyer by email. The shop deletes their text `keepDaysAfterShipping` days
  after shipping or cancellation (daily sweep). The support line comes from `letters.helpline`.
- **Partners**: added at `/admin/partners` (or approved from `/partners` applications when `applicationsOpen`). They
  sign in at `/login` like the admin and land on `/partner`: their codes and links (`/r/CODE`, a 30-day cookie),
  clicks, orders, sales and commission. Direct commission becomes payable on delivery. Record payouts by hand. Partners
  never see customer details. Pausing a partner signs them out and stops their codes.
- **Admin**: `/admin/orders` (filter, address, letter + print, status: paid → packed → shipped (tracking required) →
  delivered, or cancelled; CSV export). Refunds are made in the Stripe or Razorpay dashboard, then mark the order cancelled.
- **Backups**: orders, letters, partners and payouts live only in the Postgres database. Turn on **Railway's backups
  for the database service** (service → Backups) and test a restore before real orders arrive; that is the recovery
  copy. The CSV is an order report (for packing and accounts): it can't restore order links, letters, partners or payouts.
- If the database can't be reached, the log says `store_unavailable connect_failed` (the reason and error code, never the
  connection string): the site stays up and the shop stays off until it is back; restart the website service once the
  database is healthy.

**Go-live checklist** (each needs the author's decision):
1. Set the price and shipping for the Collector's Box and confirm its contents.
2. Fill every `[CONFIRM: …]` in the shop terms (`termsPage` in `src/build.mjs`) and set `"termsPublic": true`, so
   `/shop/terms` is public for Razorpay's review while the shop is still off. The build refuses `termsPublic` or
   `enabled` while a `[CONFIRM]` remains, and `enabled` while a direct edition lacks a price, shipping (0 = free) or
   confirmed contents. Update the privacy notice at the same time.
3. Railway: add the Postgres database service to the project, give the website service `DATABASE_URL` (a variable
   reference to the database's private URL), turn on database backups, and check the deploy log for `store ready`.
4. Payments: run the **payment smoke test** in `/admin/settings` for each connected provider (Stripe sandbox, Stripe live, Razorpay). It needs no order and charges nothing: it checks the key, creates a ₹1 payment page with the catalog product, reads it back and closes it, and for Stripe waits for the signed `checkout.session.expired` webhook, so a wrong or swapped webhook secret shows up here. Then Stripe (keys and the webhook `/api/shop/stripe-webhook`), or Razorpay once it approves the account (it
   reviews the public terms, privacy, contact and refund pages; keys and the webhook `/api/shop/webhook`, events
   `payment.captured`, `order.paid`). Follow the checklist in `/admin/settings`. Rehearse the whole flow with test keys
   from the admin preview (Stripe test card 4242 4242 4242 4242). Test orders are kept apart from live ones automatically, but they stay in the database
   and admin list (marked test); a separate deployment and database for rehearsals keeps production completely clean.
5. Add the publisher's Paperback, Kindle and Hardcover listing links in `site.json` once they exist. Add the shop (order details, letters, Stripe or Razorpay, couriers) to the privacy notice.
6. Set `"enabled": true` (and `partners.applicationsOpen` when wanted) in a PR.

### Reconciling retailer sales

1. At `/admin/partners`, review the application and verify the email matches before approval. Assign a
   code or let the partner create it. Existing accounts count towards `partners.maxActive`. New approvals,
   invitations and resumptions share the same limit. If there are already ten or more, review the list before
   pausing anyone. Waiting applicants receive no access. No existing account is removed by the migration.
2. Agree the rate and attribution method in advance. A partner code is an internal label, not a retail coupon.
   Arrange publisher reporting or eligible affiliate tracking separately. Maintain a mapping from each
   external campaign ID to a partner code. A reader click, screenshot or self-report alone cannot establish a sale.
   Each link tracks daily visits per code. Subsequent chapter opens, plays and retailer clicks are aggregate events
   attributed to the last referral cookie for up to 30 days. They never create a payable entry.
3. From a settled retailer or publisher report, remove customer data, returns, duplicate claims and self-orders.
   Use a stable non-personal line reference across all reports and a separate reference for each independently
   refundable item. Keep the original report privately. Under **Reconcile retailer sales**, paste 1 to 50
   comma-separated rows without a header, quotes or currency symbols. Each row contains the retailer
   (`amazon`, `flipkart`, `ziffybees` or `kindle`), partner code, reference, copies, total net author royalties
   in INR for that row and `verified` or `refunded`. For example, `flipkart,READS10,STATEMENT-001,2,100.00,verified`
   credits ₹10 at a 10% rate. Use one retailer classification consistently per item.
4. The import uses the partner's current commission percentage, rounded down to whole paise, and saves
   the amount. References are hashed and unique per retailer without regard to case. Identical rows are
   skipped. Conflicting data rejects the batch. To reverse, repeat the original row with `refunded`. A reversed
   reference stays reversed. A refund after payment can produce a negative balance carried forward.
5. Review the retail balance and recent entries. Pay manually and choose **Verified retailer sales** when
   recording the payout. This ledger is independent of direct test and live orders. A retail import always
   records actual earnings, even with checkout disabled. Use only an isolated local database for tests.

After deployment, confirm one Cloudflare analytics script, a fresh CSP nonce and no blocked detection
script in a clean browser. Check the sitemap while applications are open and verify the public checkout
and signup flags. Do not submit a real application as a smoke test.

## 5c. Email templates

- **Resend:** Every website email runs through `sendMail` and the shared `src/mail.mjs` layout. Give new messages a
  complete plain text body and use `mailButton` for actions. Escape dynamic values in any custom HTML. The layout adds
  an author signature, links and site-hosted images. Keep all actions readable with images off, and preview a mocked
  send at a narrow width before review. Keep click tracking off on the transactional domain so private sign-in,
  preference and order URLs go directly to the website.
- **Kit:** Kit owns the newsletter confirmation email. The [Kit HTML template](kit-email-template.html) is ready to
  preview in Kit's Email Templates editor. Keep `message_content`, the physical mailing address variable and the
  unsubscribe link. Review the account's default template before changing it because the confirmation email and new
  campaigns can inherit that default. Preserve the existing built-in confirmation button and double opt-in. See
  [Kit confirmation email setup](https://help.kit.com/en/articles/2502655-the-confirmation-email) and
  [Kit HTML template requirements](https://help.kit.com/en/articles/2810363-creating-a-custom-html-email-template).
- **Proposed Kit confirmation copy:** Subject “Confirm your updates from Aakash Priyadarshi”. Body “Thanks for signing
  up. Confirm your email below to receive the updates you chose about the book, my writing or upcoming events.”
  Button “Confirm my subscription”. Closing line “If you didn’t sign up, you can ignore this email.” The template
  provides the signature. Review this exact copy and the design with the author before changing a live Kit email.

## 5d. DearYou launch

- `/apps` lists the announced products in `content/apps.json`. `/apps/dearyou` is the stable destination for organic and printed links.
- Release signup stays hidden until `KIT_DEARYOU_FORM_ID` points to a dedicated Kit form and `KIT_TAGS` includes a distinct numeric `dearyou_release` tag. The server also checks the site's existing mail and Turnstile configuration. Keep the existing mappings when editing `KIT_TAGS`.
- Set up double opt-in on the DearYou form. Preview the incentive email with the approved Kit template and Aakash's signature before enabling it. The release form asks for email and explicit consent. Existing subscribers must confirm the new preference through the existing emailed link. Segment release broadcasts by the `dearyou_release` tag and use only confirmed subscribers. Use only the author's dedicated test address if a live test is approved. Preserve Kit's unsubscribe link.
- Keep `status` at `coming-soon` until the app is published. Then set `status` to `available` and `playUrl` to the actual `https://play.google.com/store/apps/details?id=…` listing in the same PR. Review the feature and pricing copy against the published build. Android subscriptions use Google Play Billing.
- The public privacy policy is at `/apps/dearyou/privacy`. It covers the initial Android build with the Plus backend disabled. Before Play submission, confirm the signed build matches the policy, link it from the app and Play Console, and complete Data safety with matching disclosures. Pay particular attention to the optional internet voice and user-selected export destinations.
- Before enabling DearYou Plus, update the policy and Data safety disclosures for purchase verification, AI providers, data transfers, retention and deletion. Confirm in-app and web deletion options as applicable to the release. Review the terms against the shipping app. The public terms draft stays out of the sitemap until finalised.
- Launch artwork is under `assets/img/apps/`. `node tools/og-apps.mjs` rebuilds the two social share images and the reusable announcement banner. The QR PNGs are 1800 × 1800 at 300 DPI. `dearyou-qr.png` goes to the canonical product page. `dearyou-qr-bookfair.png` adds `utm_source=new_delhi_world_book_fair`, `utm_medium=qr` and `utm_campaign=dearyou_launch`. The campaign code is ready for an approved print layout.

## 6. Recovery procedures

**Bad deploy.** Railway → Deployments → previous `SUCCESS` deployment → *Redeploy* (or *Rollback*). Roll back only to a build that reads PostgreSQL: an older build from before the PostgreSQL change reads `DATA_DIR/shop.sqlite`, so it cannot settle or email orders that exist only in PostgreSQL (a customer could pay and never be confirmed). Before any such rollback, turn Checkout off in `/admin/settings` and reconcile Razorpay payments against `/admin/orders`, or fix forward instead. A rollback to a build that reads PostgreSQL leaves the stored orders as they are. Then open a PR
that reverts the faulty commit, so `main` matches what is running.

**DearYou signup cutover and rollback.** Railway\'s Rollback action restores the selected deployment\'s custom variables with its code, so removing `KIT_DEARYOU_FORM_ID` before using Rollback to a pre-availability deployment will not keep signup closed. If old code must be restored, remove `KIT_DEARYOU_FORM_ID` from the active Railway service and deploy that variable change while the available build is still running. Then restore the code through a reviewed PR; the new deployment will use the active, unset variable. Do not use Railway\'s Rollback action for this code recovery. Verify `/apps/dearyou` has no `data-signup="dearyou"` form and a DearYou signup `POST /api/subscribe` returns `503`. If a Rollback has already restored the form, remove the ID from the active service and deploy that variable change, then repeat both checks before considering signup closed. Keep the form ID unset until a reviewed PR deliberately reopens release signup.\n\n**DearYou Kit records at cutover.** The `dearyou_release` tag alone is not proof of confirmed consent or enrolment in the dedicated Kit form. Automatic Kit reconciliation completes pending interest tags but does not enrol a reader in the release form or send the initial opt-in email. After cutover, inspect Kit for incomplete DearYou enrolments. Do not manually add, delete or email a real subscriber to repair one; ask the author to review the record and consent history before making any change.

**Site down / health check failing.** Check Railway deploy logs for `server_error`, then Cloudflare (DNS records
proxied, SSL mode Full) and Railway domain status. Restarting the service is safe: it rebuilds nothing on start and
republishes due scheduled essays within seconds.

**Scheduled essay did not appear.** Look for `scheduled_publish_failed` in the logs. Restart the service; the start-up
check republishes. If it still fails, run `npm run test:docker` locally to reproduce.

**Kit outage or failed tags.** Nothing to do by hand in most cases. Unfinished work stays marked in the subscriber's
`interests` field (`…;pending:…`); retries run in memory and the sweep finishes it after every start and every 6 h,
re-reading each subscriber and never restoring a removed interest. Logs: `kit_write_queued`, `kit_write_recovered`,
`reconcile`. To force a pass, restart the service. Records that cannot be fixed log `kit_retry_dropped` /
`reconcile_failed`; fix those in Kit directly.

**Resend outage.** Contact submissions return an error so the visitor can retry; preference emails retry with backoff
(`prefs_mail_failed`, `prefs_mail_recovered`, `prefs_mail_gave_up`). Check the Resend dashboard and domain DNS.

**Forms rejected (Turnstile).** `turnstile_blocked_config` means `TURNSTILE_SECRET` is missing or wrong; fix the
Railway variable (the widget lives in the Cloudflare dashboard). `invalid_token` bursts usually come from bots or
automated browsers.

**Secret rotation.** Create the new key in the provider (Kit, Resend, Cloudflare Turnstile), update the Railway
variable, let Railway redeploy, check the logs, then revoke the old key. Rotating `KIT_API_KEY` without `PREFS_SECRET`
invalidates outstanding preference links (they expire within 3 days anyway).

**Repository access lost.** The repository is `Priyadarshi-Pvt-Ltd/aakash` (private). Railway, CodeRabbit and CI are
connected to it through their GitHub apps; reinstall the app for the organisation if a connection breaks.

## 7. First chapter and book launch

For a publisher approved early preview, record the author's confirmation in the PR and set
`book.excerpt.earlyReleaseApproved` and `book.excerpt.enabled`. Keep the upcoming book status and its release
settings as they are. Follow steps 2 and 3 below, checking for a launch signup at the end of the chapter when there
are no retailer links. Once `/read` is live, the author can approve a Kit broadcast to confirmed subscribers on the
Book launches topic with the preview link and a note that the book is coming soon.

Only after the author confirms the official launch:

1. Branch `content/launch`. In `content/site.json` set `book.launchConfirmed: true`, `book.excerpt.enabled: true`,
   `releaseConfirmed: true`, `releaseDateISO`, `releaseStatus: "released"`, and the confirmed retailer URLs in
   `book.retailers` (a retailer with an empty `url` shows no button).
2. Run `npm test`: the pre-launch tests build their own fixtures and the reader tests adapt to the live chapter, so
   no test needs changing. Open the PR, stating the author's launch confirmation. CI + CodeRabbit + the author's approval, then merge.
3. Check `/read` (chapter, reader controls, retailer buttons at the end), `/book` and `/sitemap.xml` (`/read` listed).
4. Only then may the author send the prepared Kit announcement (draft "Chapter One is free to read"). It is never
   sent automatically.
