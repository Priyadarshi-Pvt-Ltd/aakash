# aakashpriyadarshi.com

Personal website of Aakash Priyadarshi: author of *A Happy Man Who Didn't Cry*, software engineer and AI researcher.
Author side at `/`, developer side at `/developer`, with an animated switch between them.

No framework; the only runtime dependency is the Postgres driver (`pg`), used by the shop. `src/build.mjs` turns `content/` + `assets/` into static pages in `dist/`;
`src/server.mjs` serves them (security headers, real 404s) and runs three small APIs. Deployed on Railway from `main`
via the Dockerfile, behind Cloudflare. `package.json` devDependencies are only for tests and QA.

- **[docs/OPERATIONS.md](docs/OPERATIONS.md)**: architecture, development workflow, deployment, testing, environment
  variable names and recovery procedures.
- **[AGENTS.md](AGENTS.md)** / **[CLAUDE.md](CLAUDE.md)**: permanent rules for coding agents (and people): feature branch
  and PR for every change, CodeRabbit review, green CI, the author's approval before merging, no unapproved content,
  nothing confidential, no unnecessary architectural changes, keep the visual identity.

## Edit content (no code needed)

| What | Where |
| --- | --- |
| Release wording | `content/site.json` → `book.releaseDisplay` and `book.releaseDateISO`. Keep `releaseConfirmed: false` for an estimate. `book.releaseUpdate` optionally adds a pre-launch note to the homepage and book page. The launch uses “Out now” and the separate print publication dates in `book.editions`. |
| Short films | Edit `content/films.json`. The first English and Hindi entries are the homepage trailers. Hindi entries use `"lang": "hi"`. Edit `content/film-messages.json` for the accompanying messages. Write each in its own voice and keep the book link. Keep the `for-someone` reader’s cut free of retailer messages. Match each slug to `assets/films/<slug>.mp4` (vertical H.264/AAC), `assets/films/<slug>.vtt` and `assets/img/films/<slug>.jpg`. Run `node tools/og-films.mjs` to regenerate link previews. |
| Reader QR page | Keep `/book/a-happy-man-who-didnt-cry/thank-you` stable for printed copies. Set `book.reviewUrl` to this edition’s HTTPS review link. The request appears only with that link and the author’s explicit launch confirmation (`book.launchConfirmed`). |
| Clever Fox ISBNs, launch prices and Indian store links | `content/site.json` → `book.editions` and `book.retailers`. Match the retailer names to each product in `content/shop.json`. Use a separate link for each binding and leave unverified links blank. |
| KDP marketplace links | Current author-confirmed links are in `content/site.json` → `book.marketplaceListings`, so they appear in the server-rendered worldwide guide, book pages and Markdown. Use **Settings → Book distribution** to replace or retire a market/format listing as availability changes. See the [marketplace listing guide](docs/OPERATIONS.md#marketplace-listings). |
| Amazon A+ Content | Upload-ready English copy and three 1940 × 600 images for the Kindle listing are in [docs/amazon-aplus](docs/amazon-aplus/README.md). |
| Reader letters and sharing | Letters use the contact endpoint and its reader topic. Reply from the author inbox. Only the reader’s separate public field goes on an image. The card generator loads on demand. |
| **First chapter** | Set `book.excerpt.enabled` only after the author confirms the official launch (`book.launchConfirmed`) or confirms Clever Fox's approval for an early preview (`book.excerpt.earlyReleaseApproved`). Dates never publish the excerpt. The text lives in `content/excerpt/excerpt.md`. While disabled, `/read` has a Kit notify form and stays out of the sitemap. Once enabled, the chapter is public in the reader and listed in the sitemap. See the publication steps in docs/OPERATIONS.md. |
| Events | `content/site.json` → `events` (`authorAttending: true` only once confirmed) |
| 50 Cent Apps and DearYou | `content/apps.json` → supported products, launch state, Play link, proposed pricing and support address. See the [DearYou launch checklist](docs/OPERATIONS.md#5d-dearyou-launch) |
| Press coverage, podcasts | `content/site.json` → `press`, `podcasts` |
| **CV download** | put the PDF at `assets/cv/Aakash-Priyadarshi-CV.pdf`, set `person.cvFile` to `/assets/cv/Aakash-Priyadarshi-CV.pdf` and `person.cvUpdated` (e.g. "November 2026"). Remove home address, date of birth and personal phone number from the PDF first. |
| **A decade in the making** (`/journey`) | The chapters live in `src/build.mjs` (`chapters`), photos and clippings in `assets/img/journey-*`. Facts only from the author; strip photo metadata before adding images. Linked from the About page. |
| **Architecture demonstrations** | `content/architecture.json`, keyed by project slug (shown on that project's page). Browser Studio paraphrases its public ARCHITECTURE.md. Wevory is a deliberately simplified public overview: never add implementation details. |
| Thoughts Across the Years | `content/quotes.json` (original wording, never corrected). Run `npm run og:quotes` after editing to refresh share images. |
| Career, education, publications, patents, awards, engineering media | `content/career.json`. **Only items with `"verified": true` appear.** `/developer/research` and `/developer/media` appear automatically once they have a verified item. |
| Projects / case studies | `content/projects.json`; screenshots, diagrams, videos and verified results go in each project's `detail.media` / `detail.metrics` (see `_readme` in that file). Never use mock screenshots or unverified numbers. |
| Journal essays | see below |
| Analytics / Search Console | `content/site.json` → `analytics` (Search Console is verified by a DNS TXT record in Cloudflare; nothing to change here) |

Empty values hide their section. Every change goes through a pull request (see CONTRIBUTING.md); merging to `main` deploys.

## Journal

Drafts live in `content/journal/drafts/` and are **never** built for the live site (the Dockerfile deletes them).
To review drafts privately: `npm run preview:drafts` and open http://localhost:8080/journal (drafts show a banner and are noindex).
To publish one: edit it, set `status: ready` and a `date:` (YYYY-MM-DD), optionally add `cover: file.webp` (in `assets/img/journal/`)
and `coverAlt:`, then **move the file** to `content/journal/`. Each essay gets its own URL, reading time, share buttons,
related essays, article metadata and the newsletter signup.

`date:` is required for a ready essay. A future date schedules it: the essay is left out of pages, the sitemap and the
RSS feed until that day, and the running server checks every 15 minutes and rebuilds itself when the date arrives
(no redeploy needed). It builds into a fresh directory next to `DIST_DIR` and switches to it; nothing is renamed, so it
works on overlay filesystems with a non-root user. After a restart the server republishes within seconds. The feed is at `/journal/feed.xml`. Social images fall back to `assets/img/journal/og/<slug>.jpg`,
then the book cover.

## Newsletter (Kit)

`POST /api/subscribe` validates the request (types, consent, allowed interests), checks Turnstile, then:

1. looks the address up in Kit;
2. **bounced/complained** → refused politely, nothing created or emailed;
3. **already on the list (active or pending)** → nothing in Kit changes from the form. If new topics were chosen, the
   address is emailed a signed link (valid 3 days) to `/preferences`, a read-only page. Topics are added only when the
   owner presses **Confirm** there (a POST); opening the link, including by an email security scanner, changes nothing.
   Pending addresses are re-sent the Kit confirmation;
4. **new / unsubscribed** → stored as inactive, `interests` field written, added to form `10250837` (double opt-in email);
5. applies one Kit tag per topic.

The response is identical in every case, so the form does not reveal who is subscribed. Requests for the same email are
processed one at a time.

**Durability without extra infrastructure:** the Kit `interests` field is the durable record. It is written as
`a,b;pending` (in the same call that creates a new subscriber) before tags are applied, and the `;pending` marker is
cleared once every tag is in place. Failed tags are retried in memory (1→32 min) for speed, but the marker is what
guarantees recovery: the sweep runs two minutes after every start and then every 6 hours, pages through all
subscribers, and finishes only records still marked pending. Retries and the sweep re-read the subscriber first, skip
unsubscribed, bounced or complained addresses, and never write a stale value or re-add a topic that isn't pending, so
an interest removed in Kit is never restored. A preference link carries only the topics being added.
`/subscribed` records only a page view (`confirm_page_view`); confirmation itself is tracked in Kit.

All Kit calls have an 8 s timeout and up to 2 retries with exponential backoff (honouring `Retry-After` on 429).
Repeat submissions of the same email + topics within 10 minutes are answered from memory (idempotent).
The response says `partial: true` if some topics could not be saved yet.

Railway variables: `KIT_API_KEY` (required, server-side only), optional `KIT_FORM_ID`, `KIT_TAGS` (JSON map),
`KIT_INTERESTS_FIELD` (default `interests`; the "Interests" custom field exists in Kit), optional `PREFS_SECRET`
(signs preference links; falls back to a key derived from `KIT_API_KEY`), `KIT_RECONCILE_INTERVAL_MS`.

## Contact form (Resend)

`POST /api/contact` → Resend → `author@aakashpriyadarshi.com` (Cloudflare Email Routing → Gmail). Each email carries an
idempotency key so retries never send twice. Spam protection is Turnstile plus a honeypot; quick submissions
are logged as a soft signal but still delivered. Variables: `RESEND_API_KEY` or `RESEND_API`, optional `CONTACT_TO`, `RESEND_FROM`.

## Security

- Turnstile (`TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES`): checked server-side for action and hostname. In production a missing or invalid secret **blocks** form submissions (fail closed) and logs `turnstile_blocked_config`.
- APIs accept only `https://aakashpriyadarshi.com` / `www` origins (`ALLOWED_ORIGINS` adds more). Localhost only outside production.
- Visitor IP: Railway's `X-Real-IP`; `CF-Connecting-IP` is trusted only when `X-Real-IP` is a Cloudflare edge address.
- Rate limits: in-memory per instance (fine for one replica) plus a Cloudflare edge rule on the two form APIs.
- Requests on other hostnames (e.g. `*.up.railway.app`) are redirected to the canonical domain.
- Logs never contain emails, names, messages or keys (an email pattern scrubber runs on every log line).
- Fonts are self-hosted; the CSP allows only this site, Cloudflare (Turnstile, analytics) and video embeds.

## Analytics

- Cloudflare Web Analytics uses automatic edge injection only. Keep manual beacon installation off.
  The server issues a fresh script nonce in each HTML response for Cloudflare JS Detections.
- Optional GA4 uses `analytics.ga4Id` in `content/site.json`. Visitors can opt in on public pages and change their choice on `/privacy#analytics-settings`. GA4 reports chapter opens and progress, newsletter requests and retailer clicks. Kit is the source for confirmed subscribers.
- `POST /api/event` logs allowlisted events to Railway logs (filter by `@type:event`): `pageview`, `mode_switch`, `book_turn`,
  `signup_start/success/error`, `signup_confirmed` (the /subscribed page), `signed_copy_request`, `excerpt_cta/open/progress/end_cta`,
  `retailer_click` (a click, **not** a sale), `notify_click`, `outbound_click`, `download`, `cv_download`, `cv_request`,
  `contact_start/topic/success/error`, `project_filter`, `project_view`, `article_view`, `quote_view`, `share`, `yay_click`.
  Each carries only allowlisted properties and the visitor's first-touch UTM tags; link query strings are stripped.
- UTM-tagged landing URLs are passed to Kit as the subscriber's referrer.

Campaign link example: `https://aakashpriyadarshi.com/book?utm_source=instagram&utm_medium=social&utm_campaign=launch`

## Agent-readable pages

The build publishes `/llms.txt` and `/llms.md` as a site guide. The homepage, `/book`, `/films`, `/developer` and an approved
`/read` also return a Markdown representation when requested with `Accept: text/markdown`. Their HTML advertises
the direct Markdown URLs. The chapter approval gate applies to both representations. Private pages and drafts have
no Markdown version. This works on the origin without a Cloudflare plan upgrade or a change to crawler permissions.

## Partner programme

Applicants use `/partners`. Review them at `/admin/partners`. The pilot allows ten active partners,
including existing accounts and manual invitations. Pausing a partner frees a place and preserves their history.
The programme switch in Settings controls new applications. Only the author can approve an account.
Partners can create links and download the six films at `/partner`. Each active code has English and Hindi
captions with its referral URL and a commission disclosure.

A link measures engagement. Retailer sales require an independently verified report before the author
can record earnings. See [reconciling retailer sales](docs/OPERATIONS.md#reconciling-retailer-sales).

## Local, tests and QA

```bash
node src/build.mjs && node src/server.mjs   # http://localhost:8080
npm install                                 # dev tools only (Playwright, axe-core, Lighthouse)
npm test                                    # 135 tests: build/SEO, chapter launch gate, visual features, API (mocked Kit/Resend/Turnstile), browser, CSP
npm run test:csp                            # production server (NODE_ENV=production), CSP enforced, not bypassed
npm run test:docker                         # builds the production image and publishes a scheduled essay as USER node
npm run qa                                  # screenshots at 360/390/768/1024/1440 + overflow, overlapping text,
                                            # tap targets and axe-core → qa/ (exits non-zero on any finding)
```

GitHub Actions (`.github/workflows/ci.yml`) runs the build, all tests and QA on every push and pull request.

Tests never call the real Kit, Resend or Turnstile, so they cannot email anyone or change real subscribers.
