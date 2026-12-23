---
title: Answer questions on Discord
description: Connect your Discord server so AI and your team can answer questions in threads, from your FrontLit inbox.
nav_order: 20
---

Connect your Discord server and people can ask the FrontLit bot questions
there. AI answers from your published content, and every conversation also
appears in your inbox, so your team can step in at any time.

## Connect your server

You need the **Manage Server** permission in Discord, and permission to manage
the help desk in FrontLit.

1. Open **Settings → Channels**, find **Discord** and choose **Connect**.
2. Discord opens. Choose your server, then **Authorize**.
3. Back in FrontLit, under **Where it listens**, choose at least one channel.
   The bot ignores every channel you don't choose.
4. Turn on **Reply with AI** if you want AI to answer. If the switch is
   unavailable, set up a provider in **Settings → AI** first.
5. Choose **Save changes**.

If you host FrontLit yourself and don't see Discord there,
[create a Discord bot](/docs/self-hosting/discord) first.

You can connect more than one server. Each has its own settings, and a server
can be connected to only one FrontLit team at a time.

If a channel you chose is private or restricted, the page lists the permissions
the bot is missing there. Add them in that channel's settings in Discord.

## How people ask

| Channel | How to ask |
| --- | --- |
| Text channel | Mention the bot with a question. It opens a thread on that message and answers there. |
| Forum channel | Create a post. The bot answers it without a mention. |

While AI works on an answer, the thread shows that the bot is typing.

In the thread, the person who asked can keep writing without mentioning the
bot. Anyone else has to mention it to get an answer. The bot doesn't answer
direct messages.

To ask about someone else's message, reply to it and mention the bot. It reads
the message you replied to.

When AI replies are off, the bot says that a teammate will reply, and the
conversation waits in your inbox.

## Reply from the inbox

Discord conversations show the server and channel. **Open in Discord** takes
you to the thread.

Your reply is posted in the thread by the bot, and AI stops answering there.
Everyone who can see the channel can read it, so don't include private details
such as an email address or order number.

If Discord refuses a reply, it shows **Not delivered** with the reason. Fix the
problem, then choose **Retry**.

Files, reactions, edits and deleted messages aren't copied between Discord and
FrontLit.

## Reply in Discord

Your team can also answer in the thread itself. Under **Your team's roles**,
choose the Discord roles your teammates have. When someone with one of them
writes in another person's thread, AI stops and the message appears in the
inbox as a reply from your team.

A teammate who starts a thread or mentions the bot is treated like anyone else
who asks, so you can try the bot in your own server.

## Choose what AI answers from

**Answers from** limits the AI to parts of your published content, such as one
documentation section. Use it when some of your content doesn't apply to the
people in this server. It doesn't change search on your website.

The bot limits how many AI replies it gives one person, and one server, in a
short time. Messages over the limit still reach your inbox.

## Pause or disconnect

- **Pause** makes the bot ignore new messages until you choose **Resume**.
- **Disconnect** removes the bot from your server. Your conversations stay in
  the inbox, but you can't reply to them in Discord any more.

If someone removes the bot in Discord, its page shows that it's no longer
connected. Choose **Reconnect** to add it again. Your settings are kept.
