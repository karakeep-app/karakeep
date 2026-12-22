---
sidebar_label: "NoctHost"
---

# Host Karakeep on NoctHost

[NoctHost](https://nocthost.com/apps/karakeep) provides a one-click Docker deployment of Karakeep on an hourly Linux VPS (including Meilisearch and headless Chrome for page snapshots and full-text search).

### Requirements

- A [NoctHost](https://nocthost.com) account with a prepaid balance (card or crypto).
- A VPS plan with at least 2 GB RAM and 25 GB storage (for example `nh-small` or larger on NoctHost Cloud in Amsterdam or Frankfurt, or any supported partner cloud region).

### 1. Deploy Karakeep

Open the [Karakeep one-click page](https://nocthost.com/apps/karakeep), choose your region and plan size, attach your SSH key, and deploy the server.

### 2. Access your instance

Karakeep starts bound to `127.0.0.1:3000` with locally generated `NEXTAUTH_SECRET` and `MEILI_MASTER_KEY` values in `/opt/nocthost/karakeep/.env`:

```bash
ssh -N -L 3000:127.0.0.1:3000 root@YOUR_SERVER_IP
```

Open `http://localhost:3000` to create your first account. For public HTTPS access, place Karakeep behind a reverse proxy (such as Caddy or Nginx), update `NEXTAUTH_URL` in `/opt/nocthost/karakeep/.env`, and run `docker compose up -d`.
