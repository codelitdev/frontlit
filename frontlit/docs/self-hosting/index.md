---
title: FrontLit Self Hosting Guide
description: Run FrontLit, SendLit, and their dependencies from one Compose file.
nav_order: 10
---

The root Compose file is the self-host stack. It runs:

- PostgreSQL with separate `frontlit` and `sendlit` databases;
- Redis for SendLit's delivery and automation workers;
- the SendLit API at `http://localhost:3001`;
- the FrontLit API at `http://localhost:4000`;
- the FrontLit dashboard at `http://localhost:3000`; and
- public sites at `http://localhost:3002`.

FrontLit still talks to SendLit only over REST (`SENDLIT_API_URL`). Inside
Compose that URL is the Docker network name `http://sendlit-api:3001`. Each
FrontLit team is provisioned as a dedicated SendLit team.

## Prerequisites

Install Docker Compose and have a checkout of FrontLit.

For a public deployment, place the published HTTP ports behind an HTTPS
reverse proxy. Do not expose Postgres or Redis on a public interface.
Postgres is published on loopback (`127.0.0.1:5433`) so a host process can
still reach it; Redis stays on the Compose network.

## Start the stack

Create the Compose environment file:

```bash
cp .env.example .env
```

Generate independent secrets, for example with `openssl rand -base64 48`, and
set these values in `.env`:

```bash
BETTER_AUTH_SECRET=
PROVISIONING_SECRET=
SUPER_ADMIN_EMAIL=admin@example.com

SENDLIT_BETTER_AUTH_SECRET=
SENDLIT_PIXEL_SIGNING_SECRET=
SENDLIT_ESP_CREDENTIALS_ENCRYPTION_KEY=
SENDLIT_SUPPRESSION_HASH_KEY=
SENDLIT_SUPER_ADMIN_EMAIL=admin@example.com
```

`SUPER_ADMIN_EMAIL` creates the initial FrontLit administrator.
`SENDLIT_SUPER_ADMIN_EMAIL` creates the initial SendLit administrator and
organization.

Start everything and confirm health:

```bash
docker compose up --build -d
curl http://localhost:4000/health
curl http://localhost:3001/health
```

The expected responses are JSON containing `"status":"ok"`. The first startup
creates both databases and runs migrations. These actions are idempotent, so
later `docker compose up -d` commands are safe.

## Connect FrontLit to SendLit

On its first boot, SendLit logs a one-time, scoped organization API key:

```bash
docker compose logs sendlit-api
```

Find the `organizationApiKey` value. It has the `sl_org_live_` prefix and is
only shown when created. Set it in the root `.env`:

```bash
SENDLIT_API_URL=http://sendlit-api:3001
SENDLIT_ORGANIZATION_API_KEY=sl_org_live_...
```

Then recreate the FrontLit API so it reads the new value:

```bash
docker compose up -d frontlit-api
```

New FrontLit teams will then be provisioned in the SendLit organization
automatically. The organization key is used only to provision and manage
those teams; FrontLit stores the separate, team-scoped SendLit key returned
for each provisioned team.

`SUPER_ADMIN_EMAIL` likewise prints a FrontLit team API key once:

```bash
docker compose logs frontlit-api
```

## Production configuration

Use real domains and HTTPS before enabling production mode for SendLit:

```bash
SENDLIT_NODE_ENV=production
SENDLIT_API_PUBLIC_URL=https://sendlit-api.example.com
SENDLIT_WEB_CLIENT=https://sendlit.example.com
SENDLIT_PROTOCOL=https
SENDLIT_DOMAIN=sendlit.example.com
```

And point FrontLit at the public origins:

```bash
API_PUBLIC_URL=https://api.example.com
WEB_CLIENT=https://app.example.com
WEB_BASE_URL=https://app.example.com
SITES_BASE_URL=https://sites.example.com
PLATFORM_SITE_DOMAIN=example.com
ENABLE_TRUST_PROXY=true
```

`ENABLE_TRUST_PROXY=true` trusts one reverse-proxy hop for the client address.
If there is more than one hop, or you want to name the proxies, set
`TRUST_PROXY` instead: a hop count, `true`, `false`, or addresses and subnets
such as `loopback, 10.0.0.0/8`. When it is set, it takes precedence over
`ENABLE_TRUST_PROXY`.

To send support agents push notifications for new customer messages, add a
Web Push key pair. Generate one with `npx web-push generate-vapid-keys` and
set:

```bash
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:admin@example.com
```

Push needs the web app served over HTTPS. Without these keys, agents get
notifications only while a FrontLit tab is open.

To let teams answer questions in their Discord server, follow
[Set up the Discord bot](/docs/self-hosting/discord).

Better Auth rejects HTTP login URLs in production mode. Keep the root `.env`
out of version control and use unique, high-entropy secrets for every
deployment.

## Local Bun development

To connect documentation to GitHub, follow
[Set up the documentation GitHub App](/docs/self-hosting/github-app). It covers
App registration, repository permissions, event subscriptions, callbacks,
webhooks and verification.

Do not run `bun run dev:api`, `bun run dev:web`, or `bun run dev:sites` against
this file — `frontlit-api` / `frontlit-web` / `frontlit-sites` bind the
same ports. Use the local dependency stack instead:

```bash
docker compose -f docker-compose.local.yml up
```

Then start FrontLit from the checkout. See
[Getting Started](/docs/getting-started/overview).

## Operations

```bash
docker compose ps
docker compose logs -f frontlit-api
docker compose logs -f sendlit-api
```

The `frontlit-postgres-data` and `sendlit-redis-data` Docker volumes persist
data across restarts. Back up the Postgres volume before upgrades or
destructive maintenance. Do not run `docker compose down -v` unless you
intend to delete all self-hosted FrontLit and SendLit data.

## Troubleshooting

### Email or Contacts says the team is not connected to SendLit

The SendLit container being healthy is not enough. Each FrontLit team is
connected only after FrontLit provisions a matching SendLit team and stores
that team's API key. If `/email` or `/contacts` shows that the team is not
connected:

1. Confirm the root `.env` has the **current** `SENDLIT_ORGANIZATION_API_KEY`
   from `docker compose logs sendlit-api`. SendLit prints this key only when
   it first creates the super-admin organization. A later SendLit reset
   issues a new key; the old one returns `401 unauthorized`.
2. Recreate `frontlit-api` after changing that env var. The process reads
   the environment at startup and will keep using a stale key until it
   restarts.
3. Reset any exhausted provisioning retries. Failed `provision_sendlit`
   outbox jobs stop after eight attempts and are not picked up again:

```sql
UPDATE outbox_jobs
SET status = 'pending',
    attempts = 0,
    last_error = NULL,
    next_attempt_at = NOW()
WHERE type = 'provision_sendlit'
  AND status = 'failed';
```

The API worker polls every few seconds. When the job succeeds, `integrations`
has a `sendlit` row for the team and the workspace pages show as connected.
