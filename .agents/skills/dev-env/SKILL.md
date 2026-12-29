---
name: dev-env
description: Run the Karakeep dev environment (web + workers) inside a git worktree and log in as a seeded user. Use when asked to start/run the app, verify a change in the browser, take a screenshot of the web UI, or when the dev server fails to boot (port conflicts, login redirects to another worktree, stale migrations, EMFILE watcher loops, tsx EPERM).
---

# Running the Karakeep dev env in a worktree

Many worktrees run dev servers on this machine at once. Use `pnpm dev:worktree` (`scripts/dev-worktree.sh`), not `pnpm web` / `pnpm workers`: it sets up `.env` and the seed data, migrates, picks a free port in 3100–3199, and prints the URL, the seed users and the log paths. Read the script for its overrides (`PORT`, `DEV_HOST`, `WATCHPACK_POLLING`).

## Start and stop

Run it in the background with a log named after the worktree (the temp dir is shared by every session, `$TMPDIR` is often unset, and zsh `noclobber` refuses to overwrite). Set `LOG` in both commands, since shell variables don't persist between them:

```sh
LOG=${TMPDIR:-/tmp}/karakeep-$(basename $PWD)-dev.out; pnpm dev:worktree >| $LOG 2>&1; echo "dev:worktree exited" >> $LOG   # run_in_background
LOG=${TMPDIR:-/tmp}/karakeep-$(basename $PWD)-dev.out; for i in $(seq 1 150); do grep -qE "is ready|exited|didn't become" $LOG && break; sleep 2; done; tail -20 $LOG
```

If it exits, it prints the log tail and hints for known causes. Web changes hot-reload; restart for worker changes. Stop it by stopping the background task. Don't touch other worktrees' processes (`lsof -a -p <pid> -d cwd` shows a process's worktree). Never copy `.env` or `data/` from the main checkout. To reset the data, stop the script, move `data/` aside and run `pnpm dev:worktree setup`.

## Log in

Password `test1234` for every seed user. Go to `/signin`, fill `input[type='email']` and `input[type='password']`, press Enter, wait for `/dashboard`.

- The browser must use the host in `NEXTAUTH_URL`. If it reaches the app through anything but `localhost` (a LAN IP, `127.0.0.1`), restart with `DEV_HOST=<that host>`, or sign-in goes elsewhere and Next blocks HMR.
- Cookies are per host, not per port. Landing on `/signin` with `JWT_SESSION_ERROR` in the web log is another worktree's cookie; log in again.
- The dashboard's accessibility tree is huge. Save snapshots to a file and read only the PNG.

## Not running in dev

Without `MEILI_ADDR`, search uses the basic database fallback; set it to test Meilisearch (`docker run -p 7700:7700 getmeili/meilisearch:v1.55.0`; the port may belong to another worktree). Crawling runs without a browser, which only matters for new links. No inference without `OPENAI_API_KEY`.
