# aakashpriyadarshi.com

Personal website of Aakash Priyadarshi: author of *A Happy Man Who Didn't Cry*, software engineer and AI researcher.
Author side at `/`, developer side at `/developer`, with an animated switch between them.

No framework. `src/build.mjs` turns `content/` + `assets/` into static pages in `dist/`; `src/server.mjs` serves them
(security headers, real 404s) and runs two small APIs. Deployed on Railway from `main` via the Dockerfile.

## Edit content (no code needed)

| What | Where |
| --- | --- |
| Release date, ISBN, price, formats, retailer links, trailer, reviews, media kit, book club guide | `content/site.json` → `book` |
| Events (book fairs, readings) | `content/site.json` → `events` (`authorAttending: true` only once confirmed) |
| Press coverage, podcasts | `content/site.json` → `press`, `podcasts` |
| CV download | put the PDF in `assets/` and set `person.cvFile` (e.g. `/assets/Aakash-Priyadarshi-CV.pdf`) |
| Projects / case studies | `content/projects.json` |
| Journal essays | `content/journal/<slug>.md` with `status: ready` (drafts live in `content/journal/drafts/` and are never published) |
| Free excerpt | add `content/excerpt/excerpt.md` **after publisher approval**, then set `book.excerpt.enabled: true` |
| Analytics / Search Console | `content/site.json` → `analytics` |

Empty values hide their section. Push to `main` and Railway rebuilds.

## Newsletter (Kit)

`POST /api/subscribe` → Kit v4: look up subscriber (never downgrades active ones) → upsert as inactive → add to form
`10250837` (sends the double opt-in confirmation) → apply interest tags. Success is shown only after Kit accepts the form signup.

Railway variables: `KIT_API_KEY` (required, server-side only), optional `KIT_FORM_ID`, `KIT_TAGS` (JSON map).
Tags: Book launches, Author updates, Signed copies, Events, Technical articles. Kit automation
"Website signup → welcome email" adds the tag *Source: website* and the *Website welcome* sequence.

## Analytics

- Cloudflare Web Analytics (cookie-free page views, referrers, countries).
- `POST /api/event` logs JSON lines to Railway logs: `signup_start/success/error`, `retailer_click`, `notify_click`,
  `outbound_click`, `excerpt_open`, `excerpt_progress` (25/50/75/100), `mode_switch`, `project_filter`, `download`, `cv_request`,
  each with the visitor's first UTM parameters. Filter Railway logs by `@type:event` (or search "event").
- UTM-tagged landing URLs are also passed to Kit as the subscriber's referrer, so Kit shows which campaign each subscriber came from.

Campaign links: `https://aakashpriyadarshi.com/book?utm_source=instagram&utm_medium=social&utm_campaign=launch`

## Local

```bash
node src/build.mjs && node src/server.mjs   # http://localhost:8080
```
