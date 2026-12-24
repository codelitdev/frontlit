---
title: Run a tool automatically
description: Send every new lead or conversation to another system, such as your CRM or team chat, without anyone doing it by hand.
nav_order: 50
---

Some work has to happen every time: save each new lead in your CRM, tell your
team chat when a customer needs a person, or log each finished conversation. An automation runs a tool of a server you
connect through MCP whenever that event happens.

AI doesn't decide whether it runs, but it can write what is sent, such as a
[summary](#let-ai-write-an-input). If the right step depends on what a customer asks for, use an
[action](/docs/teams/actions) instead.

## Add an automation

1. [Connect the server](/docs/teams/lookups#connect-a-server), if you haven't yet.
2. Open **Settings → Integrations** and choose **Manage** next to the server.
3. Under **Automations**, choose **Add an automation**.
4. Under **When this happens**, choose an event.
5. Under **Run this tool**, choose the tool.
6. Under **What to send**, say where each input comes from.
7. Choose **Save automation**.

It runs for everything that happens from then on, not for earlier leads or
conversations.

You need permission to manage integrations.

## Events

| Event | When | Details you can send |
| --- | --- | --- |
| **Someone signs up with their email** | A visitor leaves their email in a form on your website | Their email and the page |
| **A new conversation starts** | Someone writes to you in any channel, or a teammate creates a ticket for them | The customer's name, email and IDs, the first message, the channel, and the conversation's subject and link |
| **A conversation is handed to your team** | The customer asks for a person, or AI hands the conversation over | The same, the whole conversation so far, and why it was handed over |
| **A conversation is marked as done** | A teammate chooses **Mark done**, or it's closed through the API | The same as for a new conversation, the whole conversation, and the assigned teammate's email |

A conversation is handed over at most once. If AI doesn't answer in a channel,
your team already gets every conversation there, so use **A new conversation
starts**. A conversation that is reopened and marked as done again runs its
automations again.

Of a very long conversation, only the start and the end are sent.

For each input, choose:

| Choose | What happens |
| --- | --- |
| **Always the same value** | You enter the value |
| **From the lead** or **From the conversation** | FrontLit fills in one of the details above |
| **Written by AI** | AI writes it from the conversation. See [below](#let-ai-write-an-input) |
| **Leave out** | The input is never sent |

A detail can be missing. A Discord conversation has no email, for example. An
optional input is then left out. If the tool requires it, that run fails and says
which input was empty.

## Let AI write an input

For events about a conversation, choose **Written by AI** and say what you want,
such as "A summary in two sentences, and what the customer wants next." If you
leave that empty, AI goes by the tool's own description.

AI reads the text of the conversation, not the files in it. It writes only the
inputs you leave to it, and can't change the others.

You need an AI provider under **Settings → AI**. The choice isn't there without
one, or with OpenCode, which can't fill in tools. Each run uses some of the same
daily AI limit as replies to customers. If AI can't write, nothing is sent, and
FrontLit tries again for about a day.

## Before you turn it on

An automation runs every time, without approval. Anyone can type any name or
email address on your website, so the details may not be true. Avoid tools that
cost money, delete something or change an account. Nobody checks what AI writes
either, and a customer's message can influence it.

Each automation runs at most 300 times an hour, so that two systems can't keep
triggering each other. Runs above that fail, and say why.

## See what ran

**Recent runs** on the same page shows what was sent and what came back. FrontLit
deletes runs after 30 days. Only people who can manage integrations see them,
because they hold customers' details.

- **Waiting**: it runs in a few seconds. If the other system or your AI provider
  couldn't be reached, FrontLit tries again for about a day, and shows when the next try is.
- **Done**: the tool ran.
- **Failed**: the other system refused it, or a required input was empty. If it
  was refused, **Try again** sends the same details once more.
- **Check if it worked**: the request was sent, but no answer came back. Look in
  the other system before you choose **Try again**, or it could happen twice.

If the server changes a tool or has to be reconnected, runs wait for about a day.
Choose **Mark as reviewed** or reconnect the server, and they go through at their
next try.
