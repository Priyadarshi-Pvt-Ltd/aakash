# Working on aakashpriyadarshi.com

`main` is production: every commit on `main` deploys to Railway. So all changes go through a pull request, and nobody
(person or coding agent) pushes to `main` directly. The full rules are in [AGENTS.md](AGENTS.md); operations are in
[docs/OPERATIONS.md](docs/OPERATIONS.md).

1. Branch from the latest `main` (`feature/…`, `fix/…`, `content/…`, `chore/…`).
2. Add tests for behaviour changes and a regression test for every bug fix. Run `npm test` locally (and
   `npm run test:docker` / `npm run qa` when relevant).
3. Open a pull request with the template. GitHub Actions runs the full CI; CodeRabbit reviews it using `.coderabbit.yaml`.
4. Fix or reply to every CodeRabbit finding until its threads are resolved and CI is green.
5. The author approves and merges manually (squash merge). There is no automatic merging.
6. After merge, check the Railway deploy logs and the live site.

Never commit secrets; they live in Railway variables. Journal drafts stay in `content/journal/drafts/` until the author
approves each essay. The first chapter stays disabled until the author confirms the official book launch. Nothing
confidential (such as SkyGuard submission material) is published, and the existing visual identity is preserved.
