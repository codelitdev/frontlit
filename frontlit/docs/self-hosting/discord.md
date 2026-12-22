---
title: Set up the Discord bot
description: Create your own Discord application so teams on your FrontLit deployment can connect their servers.
nav_order: 30
---

Self-hosted FrontLit uses your own Discord bot. Create one application per
deployment. Every team on that deployment then connects its own server in
**Settings → Channels**. Without this setup, Discord isn't offered there.

## 1. Create the application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications)
   and choose **New Application**. People see its name and icon in their server.
2. Open **OAuth2**. Copy the **Client ID**, then choose **Reset Secret** and copy
   the client secret.
3. Under **Redirects**, add your dashboard's address followed by
   `/settings/channels/discord`, for example
   `https://app.example.com/settings/channels/discord`. The address must match
   `WEB_CLIENT` exactly.
4. Open **Bot**, choose **Reset Token** and copy the token.
5. On the same page, turn on **Message Content Intent**. Without it, the bot
   can't connect.
6. Keep **Public Bot** on if teams connect servers that you don't own.

Discord requires verification before a bot can join 100 or more servers.

## 2. Configure FrontLit

Set all three values in the root `.env` for Docker Compose, or in
`apps/api/.env` for local development:

```dotenv
DISCORD_CLIENT_ID=your_client_id
DISCORD_CLIENT_SECRET=your_client_secret
DISCORD_BOT_TOKEN=your_bot_token
```

Keep the secret and token on the API only, outside version control. Then
recreate the API:

```bash
docker compose up -d frontlit-api
docker compose logs frontlit-api
```

The log shows `Discord connected`.

The bot connects out to Discord, so it needs no webhook or public address of
its own. You can run several API instances: one holds the connection, and
another takes over if it stops.

Don't use the same bot token in two deployments, such as staging and
production. Both would receive every message. Create an application for each.

## 3. Connect a server

Follow [Answer questions on Discord](/docs/teams/discord).

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Discord isn't listed in Settings → Channels | All three variables are set, and the API was recreated. |
| Discord shows "Invalid OAuth2 redirect_uri" | The redirect in the Developer Portal matches `WEB_CLIENT` plus `/settings/channels/discord`. |
| The bot appears offline | **Message Content Intent** is on and the token is current. The API log shows the reason. |
| The bot ignores a channel | The channel is chosen in FrontLit, and its page doesn't list missing permissions. |
