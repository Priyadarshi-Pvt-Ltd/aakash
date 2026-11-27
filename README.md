# aakashpriyadarshi.com

Personal website of Aakash Priyadarshi: author of *A Happy Man Who Didn't Cry*, software engineer and AI researcher.
Author side at `/`, developer side at `/developer`, with an animated switch between them.

No framework and no runtime dependencies. `src/build.mjs` turns `content/` + `assets/` into static pages in `dist/`;
`src/server.mjs` serves them (security headers, real 404s) and runs three small APIs. Deployed on Railway from `main`
via the Dockerfile, behind Cloudflare. `package.json` devDependencies are only for tests and QA.

## Edit content (no code needed)

| What | Where |
| --- | --- |
| Release wording | `content/site.json` → `book.releaseDisplay`; keep `releaseConfirmed: false` until the date is official (the site then says "Expected mid-December 2026"). Set `true` and fill `releaseDateISO` once confirmed. |
| ISBN, price, formats, retailer links, trailer, reviews, media kit, book club guide | `content/site.json` → `book` |
| **Free chapter (on/off)** | `content/site.json` → `book.excerpt.enabled`. The text lives in `content/excerpt/excerpt.md`. `false` keeps the reader page but shows "not published yet", removes it from the sitemap and llms.txt, and marks it noindex. |
| Events | `content/site.json` → `events` (`authorAttending: true` only once confirmed) |
| Press coverage, podcasts | `content/site.json` → `press`, `podcasts` |
| **CV download** | put the PDF at `assets/cv/Aakash-Priyadarshi-CV.pdf`, set `person.cvFile` to `/assets/cv/Aakash-Priyadarshi-CV.pdf` and `person.cvUpdated` (e.g. "November 2026"). Remove home address, date of birth and personal phone number from the PDF first. |
| Thoughts Across the Years | `content/quotes.json` (original wording, never corrected). Run `npm run og:quotes` after editing to refresh share images. |
| Career, education, publications, patents, awards, engineering media | `content/career.json`. **Only items with `"verified": true` appear.** `/developer/research` and `/developer/media` appear automatically once they have a verified item. |
| Projects / case studies | `content/projects.json`; screenshots, diagrams, videos and verified results go in each project's `detail.media` / `detail.metrics` (see `_readme` in that file). Never use mock screenshots or unverified numbers. |
| Journal essays | see below |
| Analytics / Search Console | `content/site.json` → `analytics` (Search Console is verified by a DNS TXT record in Cloudflare; nothing to change here) |

Empty values hide their section. Push to `main` and Railway rebuilds.

## Journal

Drafts live in `content/journal/drafts/` and are **never** built for the live site (the Dockerfile deletes them).
To review drafts privately: `npm run preview:drafts` and open http://localhost:8080/journal (drafts show a banner and are noindex).
To publish one: edit it, set `status: ready` and a `date:` (YYYY-MM-DD), optionally add `cover: file.webp` (in `assets/img/journal/`)
and `coverAlt:`, then **move the file** to `content/journal/`. Each essay gets its own URL, reading time, share buttons,
related essays, article metadata and the newsletter signup.

## Newsletter (Kit)

`POST /api/subscribe` validates the request (types, consent, allowed interests), checks Turnstile, then:

1. looks the address up in Kit;
2. **bounced/complained** → refused politely, nothing created or emailed;
3. **active** → only updates topics (tags + `interests` field); never re-added to the form, so no duplicate welcome email;
4. **new / pending / unsubscribed** → stored as inactive and added to form `10250837`, which sends the double opt-in email;
5. applies one Kit tag per topic. Failed tags are retried in the background (1→32 min), and every 6 hours a sweep compares
   each recent subscriber's `interests` field with tag membership and adds anything missing.

All Kit calls have an 8 s timeout and up to 2 retries with exponential backoff (honouring `Retry-After` on 429).
Repeat submissions of the same email + topics within 10 minutes are answered from memory (idempotent).
The response says `partial: true` if some topics could not be saved yet.

Railway variables: `KIT_API_KEY` (required, server-side only), optional `KIT_FORM_ID`, `KIT_TAGS` (JSON map),
`KIT_INTERESTS_FIELD` (default `interests`; create a custom field with that key in Kit so interests are stored durably).

## Contact form (Resend)

`POST /api/contact` → Resend → `author@aakashpriyadarshi.com` (Cloudflare Email Routing → Gmail). Each email carries an
idempotency key so retries never send twice. Variables: `RESEND_API_KEY` or `RESEND_API`, optional `CONTACT_TO`, `RESEND_FROM`.

## Security

- Turnstile (`TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES`): checked server-side for action and hostname. In production a missing or invalid secret **blocks** form submissions (fail closed) and logs `turnstile_blocked_config`.
- APIs accept only `https://aakashpriyadarshi.com` / `www` origins (`ALLOWED_ORIGINS` adds more). Localhost only outside production.
- Visitor IP: Railway's `X-Real-IP`; `CF-Connecting-IP` is trusted only when `X-Real-IP` is a Cloudflare edge address.
- Rate limits: in-memory per instance (fine for one replica) plus a Cloudflare edge rule on the two form APIs.
- Requests on other hostnames (e.g. `*.up.railway.app`) are redirected to the canonical domain.
- Logs never contain emails, names, messages or keys (an email pattern scrubber runs on every log line).
- Fonts are self-hosted; the CSP allows only this site, Cloudflare (Turnstile, analytics) and video embeds.

## Analytics

- Cloudflare Web Analytics (cookie-free page views).
- `POST /api/event` logs allowlisted events to Railway logs (filter by `@type:event`): `pageview`, `mode_switch`, `book_turn`,
  `signup_start/success/error`, `signup_confirmed` (the /subscribed page), `signed_copy_request`, `excerpt_cta/open/progress/end_cta`,
  `retailer_click` (a click, **not** a sale), `notify_click`, `outbound_click`, `download`, `cv_download`, `cv_request`,
  `contact_start/topic/success/error`, `project_filter`, `project_view`, `article_view`, `quote_view`, `share`, `yay_click`.
  Each carries only allowlisted properties and the visitor's first-touch UTM tags; link query strings are stripped.
- UTM-tagged landing URLs are passed to Kit as the subscriber's referrer.

Campaign link example: `https://aakashpriyadarshi.com/book?utm_source=instagram&utm_medium=social&utm_campaign=launch`

## Local, tests and QA

```bash
node src/build.mjs && node src/server.mjs   # http://localhost:8080
npm install                                 # dev tools only (Playwright, axe-core, Lighthouse)
npm test                                    # 56 tests: build/SEO, API (mocked Kit/Resend/Turnstile), browser
npm run qa                                  # screenshots at 360/390/768/1024/1440 + overflow/axe checks → qa/
```

Tests never call the real Kit, Resend or Turnstile, so they cannot email anyone or change real subscribers.
