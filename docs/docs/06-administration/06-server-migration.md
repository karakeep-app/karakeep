---
description: Move your bookmarks, lists, tags, feeds, rules, and settings from one Karakeep server to another with the migrate command of the official CLI.
---

# Migrating Between Servers

This guide explains how to migrate all of your data from one Karakeep server to another using the official CLI.

## What the command does

The migration copies user-owned data from a source server to a destination server in this order:

- User settings
- Lists (preserving hierarchy and settings)
- RSS feeds
- AI prompts (custom prompts and their enabled state)
- Webhooks (URL and events)
- Tags (ensures tags by name exist)
- Rule engine rules (IDs remapped to destination equivalents)
- Bookmarks (links, text, and assets)
  - After creation, attaches the correct tags and adds to the correct lists

Notes:
- Webhook tokens cannot be read via the API, so tokens are not migrated. Re‑add them on the destination if needed.
- Asset bookmarks are migrated by downloading the original asset and re‑uploading it to the destination. Only images and PDFs are supported for asset bookmarks.
- Link bookmarks on the destination may be de‑duplicated if the same URL already exists.

## Prerequisites

- Install the CLI:
  - NPM: `npm install -g @karakeep/cli`
  - Docker: `docker run --rm ghcr.io/karakeep-app/karakeep-cli:release --help`
- Collect API keys and base URLs for both servers:
  - Source: `--server-addr`, `--api-key`
  - Destination: `--dest-server`, `--dest-api-key`

## Quick start

```
karakeep --server-addr https://src.example.com --api-key <SOURCE_API_KEY> migrate \
  --dest-server https://dest.example.com \
  --dest-api-key <DEST_API_KEY>
```

The command is long‑running and shows live progress for each phase. You will be prompted for confirmation; pass `--yes` to skip the prompt.

### Options

- `--server-addr <url>`: Source server base URL
- `--api-key <key>`: API key for the source server
- `--dest-server <url>`: Destination server base URL
- `--dest-api-key <key>`: API key for the destination server
- `--batch-size <n>`: Page size for bookmark migration (default 50, max 100)
- `-y`, `--yes`: Skip the confirmation prompt

## What to expect

- Lists are recreated parent‑first and retain their hierarchy.
- Feeds, prompts, webhooks, and tags are recreated by value.
- Rules are recreated after IDs (tags, lists, feeds) are remapped to their corresponding destination IDs.
- After each bookmark is created, the command attaches the correct tags and adds it to the correct lists.

## Caveats and tips

- Webhook auth tokens must be re‑entered on the destination after migration.
- If your destination already contains data, duplicate links may be de‑duplicated; tags and list membership are still applied to the existing bookmark.

## Troubleshooting

- If the command exits early, you can re‑run it, but note:
  - Tags and lists that already exist are reused.
  - Link de‑duplication avoids duplicate link bookmarks. Notes and assets will get re-created.
  - Rules, webhooks, rss feeds will get re-created and you'll have to manually clean them up afterwards.
  - The progress log indicates how far it got.
- Use a smaller `--batch-size` if your source or destination is under heavy load.

## Moving the Docker volumes instead

If both servers run Karakeep with Docker Compose, you can also move the
whole instance at the storage level by copying its Docker volumes. Unlike
the CLI migration above, this carries over everything, including webhook
tokens, sessions, and assets that the API can't export.

Use the volume copy when you're moving an instance between hosts without
changing versions. Prefer the CLI migration when the two servers run
different Karakeep versions or storage backends, or when you only want to
move one user's data into an existing instance. Copying volumes is not a
way to upgrade: pin the destination to the exact versions running on the
source, and upgrade afterwards following the usual guides. Note that the
default `KARAKEEP_VERSION=release` tag moves over time, so set
`KARAKEEP_VERSION` in `.env` to the fixed version the source is running
(or use the same image digest) before starting the destination, or the
move can silently turn into an upgrade that runs database migrations.

With the default `docker-compose.yml`, an instance keeps its state in two
named volumes: `data` (mounted at `/data` in the `web` container, holding
the SQLite database and uploaded assets) and `meilisearch` (mounted at
`/meili_data`). Your `.env` file matters just as much: keep the same `NEXTAUTH_SECRET`
on the destination, or existing sessions (and signed asset links) will
stop working, and keep `MEILI_MASTER_KEY` matching between the web
container and Meilisearch. Karakeep API keys live in the database, so
they carry over with the `data` volume regardless. If the destination is
reachable at a different public address, update `NEXTAUTH_URL` to the new
address while keeping the secrets unchanged, so OAuth callbacks and
email links point at the new host.

### Steps

1. On the source host, stop the stack so nothing is writing to the
   database:

   ```
   docker compose down
   ```

   This matters if you enabled `DB_WAL_MODE`: with WAL, recent writes may
   live in `db.db-wal` next to `db.db`, so copying only `db.db` from a
   running instance can lose data. Stopping the containers lets SQLite
   checkpoint the WAL into the main database file.

2. Archive both volumes. Named volumes are prefixed with the Compose
   project name, so they are usually called `<project>_data` and
   `<project>_meilisearch` (run `docker volume ls` to confirm):

   ```
   docker run --rm -v <project>_data:/from -v "$PWD":/to alpine \
     tar czf /to/karakeep-data.tgz -C /from .
   docker run --rm -v <project>_meilisearch:/from -v "$PWD":/to alpine \
     tar czf /to/karakeep-meilisearch.tgz -C /from .
   ```

   If you changed the volume mappings to bind-mounted directories, copy
   those directories instead.

3. Copy the archives, your `docker-compose.yml`, and your `.env` to the
   destination host.

4. On the destination, restore the archives into volumes with the same
   names. The easiest way is to keep the same Compose project name (the
   directory name by default, or set `COMPOSE_PROJECT_NAME`), create the
   volumes by running `docker compose up --no-start` once, then extract:

   ```
   docker run --rm -v <project>_data:/to -v "$PWD":/from alpine \
     tar xzf /from/karakeep-data.tgz -C /to
   docker run --rm -v <project>_meilisearch:/to -v "$PWD":/from alpine \
     tar xzf /from/karakeep-meilisearch.tgz -C /to
   ```

   If the project name differs, adjust the volume names in the commands
   above to the destination's `<project>_data` and
   `<project>_meilisearch`.

5. Start the stack on the destination with `docker compose up -d`, and
   check that you can log in and that search returns results.

### Notes

- Meilisearch databases are tied to the Meilisearch version that wrote
  them. If the destination runs a newer Meilisearch image, follow
  [Upgrading Meilisearch](./10-meilisearch-upgrade.md) instead of starting
  it directly on the copied volume. Alternatively, skip copying the
  `meilisearch` volume and rebuild the index from the `data` volume:
  this is not automatic, so after starting the destination, run
  `Reindex All Bookmarks` under `Admin Settings > Background Jobs` (and
  `Regenerate Embeddings for All Bookmarks` if embeddings are enabled),
  as described in the upgrade guide.
- Keep the source instance stopped (or at least don't write to it) once
  the destination is live, so the two don't diverge.
