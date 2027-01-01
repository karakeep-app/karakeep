---
sidebar_label: "Minimal Installation"
description: Run Karakeep as a single container without Meilisearch, Chrome, or AI. Learn which features you give up and get a minimal Docker Compose file.
---

# Minimal Karakeep Installation

:::warning
Unless necessary, prefer the [full installation](/installation/docker) to leverage all the features of Karakeep. You'll be sacrificing a lot of functionality if you go with the minimal installation route.
:::

Karakeep's default installation has a dependency on Meilisearch for the full text search, Chrome for crawling and OpenAI/Ollama for AI tagging. You can however run Karakeep without those dependencies if you're willing to sacrifice those features.

- If you run without meilisearch, search falls back to a basic search over titles, URLs, link descriptions, notes, summaries, text bookmarks, file names and tags. It doesn't search crawled page content, it only ignores case for unaccented Latin letters (searching for `über` won't find `Über`), and it gets slower as the number of bookmarks grows.
- If you run without chrome, crawling will still work, but you'll lose ability to take screenshots of websites and websites with javascript content won't get crawled correctly.
- If you don't setup OpenAI/Ollama, AI tagging will be disabled.

Those features are important for leveraging Karakeep's full potential, but if you're running in constrained environments, you can use the following minimal docker compose to skip all those dependencies:

```yaml
services:
  web:
    image: ghcr.io/karakeep-app/karakeep:release
    restart: unless-stopped
    volumes:
      - data:/data
    ports:
      - 3000:3000
    environment:
      DATA_DIR: /data
      NEXTAUTH_SECRET: super_random_string
volumes:
  data:
```

Or just with the following docker command:

```bash
docker run -d \
  --restart unless-stopped \
  -v data:/data \
  -p 3000:3000 \
  -e DATA_DIR=/data \
  -e NEXTAUTH_SECRET=super_random_string \
  ghcr.io/karakeep-app/karakeep:release
```

:::warning
You **MUST** change the `super_random_string` to a true random string which you can generate with `openssl rand -hex 32`.
:::

If you plan to expose Karakeep to the internet, read [Exposing Karakeep to the internet](../06-administration/01-security-considerations.md#exposing-karakeep-to-the-internet) first. With `docker run`, the loopback-only form is `-p 127.0.0.1:3000:3000`.

Check the [configuration docs](../03-configuration/01-environment-variables.md) for extra features to enable such as full page archival, full page screenshots, inference languages, etc.
