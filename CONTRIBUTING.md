# Working on aakashpriyadarshi.com

`main` is production: every push to `main` deploys to Railway. So all changes go through a pull request.

1. Branch from `main` (`fix/…`, `content/…`, `chore/…`).
2. Run `npm test` locally (and `npm run test:docker` / `npm run qa` when relevant).
3. Open a pull request. GitHub Actions runs the full CI; CodeRabbit reviews it using `.coderabbit.yaml`.
4. Fix or reply to every CodeRabbit finding until its threads are resolved and CI is green.
5. The repository owner merges manually (squash merge). There is no automatic merging.
6. After merge, check the Railway deploy logs and the live site.

Never commit secrets; they live in Railway variables. Journal drafts stay in `content/journal/drafts/` and the book
excerpt stays disabled until the author (and, for the excerpt, Clever Fox Publishing) approves publication.
