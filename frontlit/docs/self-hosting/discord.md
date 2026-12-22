---
title: Create a Discord bot
description: Create and configure your own Discord bot so teams on your FrontLit deployment can connect their servers.
nav_order: 30
---

Self-hosted FrontLit uses your own Discord bot. Create one application per
deployment. Every team on that deployment then connects its own server in
**Settings → Channels**. Without this setup, Discord isn't offered there.

## 1. Create the bot

You need a Discord account. Discord may ask you to solve a captcha or enter a
two-factor code along the way.

### Create the application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications)
   and choose **New Application**.
2. Enter a name, accept Discord's terms and choose **Create**. Discord creates
   the bot together with the application.
3. On **General Information**, add an icon. People see the name and icon in
   their server, so use your product's.

### Copy the client ID and secret

1. Open **OAuth2** and copy the **Client ID**.
2. Choose **Reset Secret** and copy the client secret. Keep it somewhere safe:
   you need it in step 2.
3. Under **Redirects**, add your dashboard's address followed by
   `/settings/channels/discord`, then save. For example:
   `https://app.example.com/settings/channels/discord`. It must match
   `WEB_CLIENT` exactly, including `http` or `https`.

You don't need the URL generator on this page. FrontLit creates the install link
and asks for the permissions below.

### Set up the bot

1. Open **Bot**, choose **Reset Token** and copy the token. Discord won't show it
   again.
2. Under **Privileged Gateway Intents**, turn on **Message Content Intent**.
   Without it, the bot can't connect. Leave the other two off.
3. Keep **Public Bot** on if teams connect servers that you don't own.
4. Leave **Requires OAuth2 Code Grant** off.
5. Save your changes.

### What the bot can do

When a team connects its server, Discord asks them to approve these permissions:

| Permission | Why |
| --- | --- |
| View Channels | See questions in the chosen channels |
| Send Messages | Post in those channels |
| Create Public Threads | Open a thread for each question |
| Send Messages in Threads | Answer in the thread |
| Read Message History | Access messages already in the channel |

Once your bot reaches more than 10,000 users, you must apply to Discord to keep
**Message Content Intent**. See Discord's
[review guide](https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review).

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
production. Both would receive and answer every message. Create an application
for each.

If a token or secret leaks, reset it in the Developer Portal, update the variable
and recreate the API. Connected servers stay connected.

## 3. Connect a server

To check the setup, create a Discord server for testing and connect it by
following [Answer questions on Discord](/docs/teams/discord). Then mention the
bot in a channel you chose. It opens a thread and replies there.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Discord isn't listed in Settings → Channels | All three variables are set, and the API was recreated. |
| Discord shows "Invalid OAuth2 redirect_uri" | The redirect in the Developer Portal matches `WEB_CLIENT` plus `/settings/channels/discord`. |
| The bot appears offline | **Message Content Intent** is on and the token is current. The API log shows the reason. |
| The bot ignores a channel | The channel is chosen in FrontLit, and its page doesn't list missing permissions. |
