# Design playground (prototypes, not production)

Local-only concepts for the visual enhancement phase. Nothing in this folder is built into the site or copied into the
Docker image (the Dockerfile copies only `content/`, `assets/` and `src/`). Concepts become production work only after
the author picks them, each through its own pull request with CodeRabbit review, CI, accessibility and performance checks.

```bash
npm run playground          # http://localhost:8090/playground/ (served with the production CSP)
npm run playground:bundle   # qa/playground/*.html: self-contained preview files that open without a server
```

| Concept | File | Notes |
| --- | --- | --- |
| 01 A decade in the making | `timeline.html` | Scroll-drawn golden line, chapter index, reveals, photo parallax. Facts only from the About page, `content/career.json` and the author. Dashed frames mark photos still needed; chapter VIII needs the author's wording. |
| 02 Thoughts Across the Years | `quotes.html` | Spring-drag card stack, year/theme filters, reading dialog with date, platform, permanent `/quotes/<slug>` URL, share, related-essay count (drafts stay private) and optional reflection. The archive list is the animation-free baseline. |
| 03 Architecture demonstrations | `architecture.html` | Browser Studio (from its `ARCHITECTURE.md`) and Wevory smartstore (from `docs/ARCHITECTURE.md`): animated SVG paths, keyboard-selectable nodes, failure path, "view as role". Labelled as demonstrations, not live activity. |

Principles followed: no scroll hijacking; headings never hidden; content visible without JavaScript or motion;
`prefers-reduced-motion` (and the playground's "Reduce motion" switch) removes reveals, parallax and particles; keyboard
and touch supported; no inline scripts (production CSP); no React.

Motion: `vendor/motion-14.14.0.min.js` from the npm package `motion@14.14.0` (MIT, `LICENSE-motion.md`), self-hosted,
lazy-loaded after first paint, never loaded when reduced motion is requested.
SHA-256 `521cfef8910fdd997463ea9881d4b790e017331e3d2f79c02adfc4d5fe1f2cae`.
