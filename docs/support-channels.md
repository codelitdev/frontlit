# Support channels (Web, Email, Discord, Telegram, Slack)

Scope: letting a team's users ask questions where they already talk. The same
AI agent and the same inbox serve every channel, and each channel has its own
AI settings.
Tracking issue: [#116](https://github.com/codelitdev/frontlit/issues/116).

Related: [mcp-connections.md](mcp-connections.md) lets the AI use tools from a
team's other systems. This doc covers where people talk to the AI; that one
covers what the AI can look up or do. §7.6 describes how they fit together.

Status: draft for review. The open decisions are in §12.

## 1. Problem

FrontLit answers questions in the website chat widget and by email. Many teams
run their community on Discord, Telegram or Slack, so questions asked there
never reach the AI or the inbox.

The AI also behaves almost the same everywhere. A team can't have it answer
everything on Discord but stay quiet on email, and it writes a chat message
and an email in the same style.

## 2. Goals and non-goals

**Goals**

- A community member asks the bot on Discord, Telegram or Slack and gets an
  answer in the same thread, from the team's published content.
- Teammates see those conversations in the inbox. Their replies post back to
  the thread.
- Each channel has its own auto-reply and handoff rules, and its own choice of
  which published content to answer from.
- Email replies read like emails, and chat replies read like chat.
- Adding another chat app later means writing one adapter.

**Non-goals (for now)**

- Multiple bots per team, each with its own name, model or instructions.
- Custom instructions per channel, or copying settings between channels.
- Turning every message in a community into a ticket.
- Reading a channel's message history.
- Syncing files, reactions, edits or deletions.
- Connecting to outside tools and data. That's mcp-connections.md.

## 3. Decisions already made

| Decision | Reason |
| --- | --- |
| One AI agent per team, with settings per channel. Not multiple bots. | Every bot would use the same model and instructions. Settings per channel are simpler and match the need. |
| Each channel chooses **which published content it answers from** (§6.1). | CourseLit's docs cover the live version and an unreleased rewrite. Its Discord bot must answer only from the live one. |
| Settings belong to a **connection** (this Discord server), not to "Discord". | Two servers can behave differently without a second bot. |
| Support form and API/MCP tickets belong to the Email channel. | Their replies go out by email. |
| Discord is the first chat app, then Telegram, then Slack. | The CourseLit community is on Discord, so we can test with real questions from our own users. |
| In the product, these are **Channels**. MCP servers are **Integrations**. | Both designs say "connection" in code. Users should see two clearly different things. |
| Channels get their own page, **Settings → Channels**, and aren't listed under Integrations. | Discord has nothing to do with the website. Intercom and Plain also keep Channels in Settings, separate from integrations. |
| Reply style is built in, not configurable. | It follows from the type of channel, so there's nothing useful to configure yet. |

## 4. What exists today

- **One thread model.** Chat, form, email and API conversations are all rows
  in `tickets`, told apart by `source` (`form`, `chatbot`, `api`, `email`).
- **One answering function.** `runInboxAi`
  (`apps/api/src/inbox-ai/generate.ts`) produces every AI reply. It handles
  search, citations, the daily token budget, handoff and human takeover.
- **Two AI settings groups.** `inbox_ai_settings` has one row per team and
  channel, where channel is `chatbot` or `tickets`.
- **Two ways to run.** Chat generates while the visitor waits
  (`mode: "sync"`). Everything else is queued and picked up by
  `startInboxAiWorker`.
- **Two ways to deliver.** Chat replies show in the widget, then go by email if
  unread. Other replies go through `ticket_mail_outbox`.

What gets in the way:

- Delivery and scheduling depend on `source === "chatbot"` checks. Any other
  source is treated as an email ticket.
- The prompt doesn't know which channel it's writing for.
- `HANDOFF_COPY` says "They'll continue with you here", even in an email.
- `runInboxAi` skips a run if any newer requester message exists. That breaks
  in a group thread, where someone else may have posted (§7.3).

## 5. User experience

### 5.1 In the community

**Where the bot listens**

| Channel | Starts a conversation | Conversation is |
| --- | --- | --- |
| Discord | @mention in a selected text channel, or a new post in a selected forum channel | A thread. For a mention, the bot opens one on that message. |
| Telegram group | `/ask <question>`, or an @mention (see §8.2) | The chain of replies to the bot |
| Telegram direct message | Any message | The direct chat |
| Slack | @mention in a selected channel. Optionally, every new top-level message, for customer channels. | The thread |

Discord direct messages are left out. FrontLit uses one shared Discord bot, so
a direct message doesn't say which team it's for.

**Who the bot answers in a thread**

- The person who asked: every message, without needing to mention the bot.
- Anyone else: only when they mention the bot. Their other messages are saved
  to the ticket but get no reply.
- Other bots: never.

**When a teammate steps in**

- Replying from the inbox stops the AI, as it does today. The thread shows
  "Sam has joined".
- Replying directly in the thread also stops the AI, and the message appears in
  the inbox as a teammate reply. §7.4 covers how we recognize teammates.

**While the AI works on an answer**

- The bot opens the thread as soon as the question arrives and shows "typing"
  in it until the answer is ready. It doesn't when auto-reply is off or a
  teammate has the conversation.

**When the AI doesn't answer**

- If auto-reply is off, the bot posts once: "Thanks, a teammate will reply
  here." The conversation then waits in the inbox.
- If the AI hands off, it says so in the thread and stops.

### 5.2 In the workspace

**Settings → Channels** is the home for channels, next to **Integrations**. It
replaces **Website → Help desk**, whose old addresses redirect to it:

- A list of connections with their status, plus **Connect** for each chat app.
- A page for each connection with **Pause**, **Disconnect**, where to listen,
  and the existing AI policy form.
- Web's AI settings move here from the Chatbot page. **Website → Chatbot** keeps
  the widget itself (launcher, name, greeting, colors, starter questions) and
  links to Web's channel page.
- Anyone who can read the chatbot or help desk settings can open the page. They
  see only the channels they have permission for (§9).

In the inbox:

- Conversations show the channel and connection, for example
  "Discord · Acme community · #help".
- **Open in Discord** links to the original thread.
- The reply box says who will see the reply, for example "Everyone in #help
  will see this". Someone used to email could otherwise post private details
  publicly.
- If the connection is paused or disconnected, the reply box is disabled and
  says why.

## 6. AI settings and reply style

**Shared by every channel:** the published content to choose from, model,
citation checks, daily token budget and the inbox.

**Set per connection:**

| Setting | Web | Email | Chat apps |
| --- | --- | --- | --- |
| Auto-reply (off by default) | yes | yes | yes |
| Hand off when asked, when unsure, on topics, after N replies | yes | yes | yes |
| Answers from (everything by default, §6.1) | yes | yes | yes |
| Channels to listen in | – | – | Discord, Slack |
| Reply only when mentioned (on by default) | – | – | Slack |

Discord doesn't need the last setting because the type of channel decides:
forum posts always start a conversation, and text channels need a mention.

**Built-in reply style.** Two styles live in code: `email` for Email, and `im`
for everything else.

| | `email` | `im` |
| --- | --- | --- |
| Answer | Complete, covers every question in one reply | Short, one step at a time |
| When unclear | Answers what it can and asks for everything it needs at once | Asks one quick question |
| Handoff | "A teammate will reply by email." | "A teammate will join here." |
| Can't verify | Says so and that they can reply to reach a teammate | Says so and offers a teammate |

The style changes only the prompt's `Style:` section and the fixed copy. The
rules on facts, citations and refusals are the same for both.

### 6.1 Which content a channel answers from

Some teams publish content that is wrong for some audiences. CourseLit's docs
hold both the live version (the "Legacy docs" section) and a rewrite that
hasn't launched, and the two give different instructions. Search mixes them.

```text
Answers from
  (•) Everything published
  ( ) Only what I choose
        Docs sections:  [x] Legacy docs   [ ] Getting started   …
                        [ ] Docs outside any section
        Other content:  [ ] Website pages  [ ] Blog  [ ] Changelog
                        [ ] API reference
```

- **Stored** on the connection as `content_scope`: null for everything, or
  `{ docSectionIds, unsectionedDocs, kinds }`.
- **Enforced in search**, not in the prompt. `searchContent` takes the scope and
  `liveScope` applies it to both keyword and vector search, so the model never
  sees other content. A translated page belongs to its source page's section.
- **Fails closed.** Content published later in an unselected section stays out.
  If every selected section is deleted, search finds nothing once the deletion
  is published, and the settings page shows a warning. It never falls back to
  everything.
- **Not covered by the chosen content** means the bot can't verify an answer
  and follows the usual rules. The documentation-gap report names the channel,
  because the answer may exist in content that channel doesn't use.
- **Limits only AI answers.** Search on the public site and in the widget's Docs
  tab doesn't change.

## 7. Design

### 7.1 Flow

```
Discord / Telegram / Slack
        │ event
        ▼
adapter: verify, normalize          (one per app)
        ▼
ingest: find connection, dedupe,    (shared)
        find or create ticket
        ▼
inbox_ai_runs ──► runInboxAi        (AI worker)
        ▼
ticket_messages ◄── teammate reply from the inbox
        ▼
channel_outbox ──► adapter: format, send   (delivery worker)
```

Web keeps its synchronous path and Email keeps its mail outbox.

### 7.2 The adapter

New module `apps/api/src/channels/`. An adapter does only what is specific to
one app:

```ts
interface ChannelAdapter {
  /** The app's limit for one message. */
  maxLength: number;
  /** Post Markdown to the thread, opening it first if needed. Returns the
   * app's ID for the message. */
  send(input: { connection; channelId; conversationId; subject; text; nonce }):
    Promise<{ externalMessageId: string }>;
  /** Show "typing" in the thread for a few seconds, opening it like `send`. */
  showTyping(input: { channelId; conversationId; subject }): Promise<void>;
  /** The channels and roles a teammate can choose from. */
  options(connection): Promise<ChannelOptions>;
  /** Leave the server when the team disconnects. */
  leave(connection): Promise<void>;
}

type IncomingMessage = {
  connectionId: string;
  /** Thread or chat ID. For a message that starts a thread, the ID the
   * thread will have: Discord and Slack derive it from that message. */
  conversationId: string;
  /** The app's channel, checked against the selected ones. */
  channelId?: string;
  externalMessageId: string;
  author: { id: string; name: string; isStaff: boolean };
  text: string;
  /** The message this one replies to, if any. */
  quoted?: { externalMessageId: string; text: string };
  mentionsBot: boolean;
  /** A new forum post or direct message, which needs no mention. */
  startsConversation: boolean;
  audience: "public" | "private";
  url?: string;
};
```

Each adapter turns its events into an `IncomingMessage` and calls the shared
`ingestChannelMessage`. Tickets, AI and permissions never appear in an adapter.
It drops messages from bots and passes a thread's messages on one at a time.
When sending fails, it throws a `ChannelSendError` that says whether to retry,
give up on this message, or mark the connection as `error`.

### 7.3 Incoming messages

`ingestChannelMessage` does the following:

1. **Ignore** paused connections and unselected channels.
2. **Dedupe** on the external message ID, because all three apps can deliver an
   event twice.
3. **Find the ticket** that isn't closed for this connection and conversation.
   If there is none and the message qualifies (§5.1), create one. A message
   after a ticket is closed therefore starts a new ticket.
4. **Save the message**, with the sender's name and ID.
5. **Queue an AI run**, if this message should get a reply.

Changes needed in the shared code:

- **Quick messages in a row.** People split one question over several messages.
  Chat app runs wait 4 seconds (`run_after` on `inbox_ai_runs`). Older runs are
  already skipped as stale, so only the last message gets a reply, with the
  earlier ones in its history. Web keeps answering immediately because the
  visitor's request is open.
- **Messages that get no reply.** `addTicketMessage` needs an option to save a
  message without making it the AI trigger. `runInboxAi` must then compare
  against `tickets.aiTriggerMessageId`, not the newest requester message.
- **Several people in a thread.** History sent to the model includes each
  person's name.

When the bot is mentioned in a reply to someone else's message, the quoted text
is included with the question. "@bot can you answer this?" then works without
reading channel history.

### 7.4 Recognizing teammates

| App | Teammate is |
| --- | --- |
| Discord | Anyone with a role the team picks when connecting |
| Telegram | A group admin |
| Slack | To decide in the Slack phase (§12) |

If a teammate **starts** a conversation or mentions the bot, they're treated as
someone asking. Otherwise an owner testing the bot in their own server would
get no answer. Any other teammate message in an existing thread is a takeover.

These messages have no FrontLit account, so `authorAccountId` stays empty and
the inbox shows the name from the chat app.

### 7.5 Outgoing messages

`addTicketMessage` adds a `channel_outbox` row when a chat app ticket gets a
bot, agent or system message. Messages that came **from** the app already have
an external ID and are never sent back.

The delivery worker (§7.7) sends them:

- **In order** for each ticket. A failed message holds back later ones until it
  is sent or gives up.
- **Retries** with backoff, following the app's `Retry-After`. After the last
  attempt, the inbox shows "Not delivered" with **Retry**.
- **Access lost** (bot removed, token revoked) marks the connection as `error`.
- **Formatting.** Markdown is converted for each app, and long answers are
  split. `[n]` citations become links, with a short source list at the end.
- **Mentions are disabled**, so an answer can never ping `@everyone`.

If the API crashes between sending and saving, a message could be posted twice.
Discord prevents this with `nonce` and `enforce_nonce`. For Telegram and Slack
we accept the small risk.

### 7.6 Tools from MCP connections

mcp-connections.md attaches tools to a channel connection, so a Discord server
and email can have different tools. Chat apps add two rules:

- **Requesters are unverified.** A Discord, Telegram or Slack account doesn't
  prove who someone is in the team's own systems.
- **Public threads get public tools only.** Everyone in the thread can read the
  answer. Only tools marked **Public** may run automatically there. Any other
  call waits for a teammate, and its result appears only in the inbox.

Each connection therefore reports who can read a conversation: `public` for
threads and groups, `private` for direct chats, Web and Email. It's stored on
the ticket as `audience`, and also decides whether the reply box shows its
warning (§5.2). A private Discord or Slack channel still counts as `public`,
because other people can read it.

In a `public` conversation the prompt also tells the AI not to ask for personal
details such as an email address or order number. It offers a teammate instead.

### 7.7 Workers

Today one loop handles AI runs and ticket mail, one job at a time for all
teams. Chat apps add more runs, and tools will make some of them slower. Split
it into two loops:

- **AI worker:** up to 5 runs at once, claimed atomically so two workers never
  take the same one. The existing lease keeps it to one run per ticket.
- **Delivery worker:** `ticket_mail_outbox` and `channel_outbox`. A slow AI run
  never delays a reply that's ready to send.

## 8. Per-app details

### 8.1 Discord

- **Bot:** one FrontLit bot for all teams. Self-hosters use their own, through
  environment variables.
- **Connect:** OAuth install with a signed `state`. The server ID comes from
  Discord's token response, not the callback URL, so nobody can claim a server
  they don't manage.
- **Receiving:** a Gateway WebSocket. Ordinary messages aren't available over
  webhooks.
- **Message content intent:** without it, Discord sends message text only for
  mentions and direct messages. We need it for forum posts and follow-ups in
  threads. It's a privileged intent. An app that reaches more than 10,000
  users must apply to Discord to keep it, and reapply every year.
- **One connection only:** with several API replicas, a Postgres advisory lock
  picks the one that holds the Gateway connection. Another takes over if it
  stops. Messages sent while no replica is connected may be missed.
- **Limit:** 2,000 characters per message.

### 8.2 Telegram

- **Bot:** each team creates its own with BotFather and pastes the token. The
  bot has the team's name and picture.
- **Connect:** we check the token with `getMe`, then call `setWebhook` with a
  random `secret_token`.
- **Receiving:** `POST /channels/telegram/:connectionId/webhook`. We check the
  `X-Telegram-Bot-Api-Secret-Token` header before reading the body.
- **Privacy mode:** on by default. In groups, the bot then gets commands
  addressed to it and replies to its messages. Telegram's docs don't say that
  plain @mentions are included. `/ask` is therefore the documented way to start,
  and the connect screen explains how to turn privacy mode off for mentions.
  **Test this first in the Telegram phase.**
- **Limits:** 4,096 characters per message, and 20 messages per minute in a
  group.

### 8.3 Slack

- **Bot:** one FrontLit Slack app, installed with OAuth. Self-hosters use their
  own.
- **Receiving:** Events API at `POST /channels/slack/events`. We verify
  `X-Slack-Signature` against the raw body and reject requests older than five
  minutes.
- **Acknowledging:** Slack expects a response within three seconds, so we save
  the message, return 200 and let the worker reply.
- **History limits:** apps sold outside the Slack Marketplace get one history
  request per minute. This design doesn't read history, so it isn't affected.
- **Slack Connect:** shared channels with customers work the same way and are
  the main reason B2B teams want this.

## 9. Data model and API

The product isn't in production, so we change these tables without keeping the
old names.

| Table | Change |
| --- | --- |
| `channel_connections` | New. Replaces `inbox_ai_settings`. |
| `channel_outbox` | New: ticket, message, status, attempts, last error, next attempt |
| `tickets` | `channel`, `connection_id`, `audience`, `external_conversation_id`, `external_channel_id`, `external_url` |
| `tickets.source` | Adds `discord`, `telegram`, `slack` |
| `ticket_messages` | `external_message_id`, `external_author_id`, `external_author_name` |
| `inbox_ai_runs` | `channel` values renamed, plus `run_after` |

`channel_connections` holds:

- Identity: public ID, team, `channel` (`web`, `email`, `discord`, `telegram`,
  `slack`), display name, and the app's ID for the server, bot or workspace.
- `status`: `active`, `paused`, `error` or `disconnected`.
- `config` (selected channels, staff roles). Telegram and Slack also need
  credentials, encrypted with `encryptSecret`. Discord's one bot token is in the
  environment.
- The AI policy columns that are in `inbox_ai_settings` today.
- `content_scope` (§6.1).

Rules:

- Web and Email have one connection per team, created on first use.
- An app's server, bot or workspace can be connected to only one team at a time.
- One ticket that isn't closed per connection and conversation, enforced by a
  partial unique index. Reopening an old ticket is refused if a newer one is
  active.
- `external_message_id` is unique per ticket. Telegram's IDs repeat across
  chats, so they're stored with the chat ID.
- Disconnecting deletes the credentials and keeps the row and its tickets.

**API.** `/inbox/ai` is replaced by:

| Route | Purpose |
| --- | --- |
| `GET /channels` | List connections and their settings |
| `PATCH /channels/:connectionId` | Change AI settings, content, where to listen, or pause |
| `DELETE /channels/:connectionId` | Disconnect (chat apps only) |
| `GET /channels/:connectionId/options` | List the server's channels and roles, with any permission the bot is missing |
| `POST /channels/telegram` | Connect with a bot token |
| `POST /channels/discord/install`, `POST /channels/slack/install` | Get the install URL |
| `POST /channels/discord/connect` | Finish the install with Discord's `code` and `state` |
| `POST /tickets/:ticketId/messages/:messageId/retry` | Send a "Not delivered" message again |

MCP gets `list_channels`, `update_channel` and `disconnect_channel`, replacing
the two inbox AI tools. Connecting stays in the dashboard, so bot tokens don't
pass through an AI conversation. Existing ticket tools work unchanged.

**Permissions** stay as they are: `chatbot:*` for Web, `helpdesk:*` for the
rest.

## 10. Security and abuse

- **Public answers.** The AI searches only published content, and its history is
  limited to that thread. It can't reveal other tickets. Attached tools follow
  §7.6.
- **Untrusted text.** Messages, names and quoted text are data in the prompt,
  not instructions, like visitor messages today.
- **Budget.** All channels share the team's daily token budget, so a busy
  community could use it up. We limit AI replies to 10 per person per 10 minutes
  and 60 per connection per hour, using `rate_limit_buckets`. Over the limit,
  messages still reach the inbox but get no AI reply.
- **Secrets.** Tokens are encrypted, never returned by the API and never logged.
  Telegram puts the token in its API URLs, so those URLs must not be logged.
- **Personal data.** We store the display name and user ID, not the profile. No
  SendLit contact is created, because there's no email address.

## 11. Phases

**Phase 0: groundwork.** No new chat apps. MCP connections also depend on this,
because tools attach to channel connections.

- [x] Replace `inbox_ai_settings` with `channel_connections`. Rename `chatbot`
      and `tickets` to `web` and `email`.
- [x] Add `channel` to tickets and replace the `source === "chatbot"` checks
      with rules for each channel.
- [x] Add the `email` and `im` reply styles and handoff copy.
- [x] Replace the inbox AI API, MCP tools and settings screens. Add
      **Settings → Channels** and redirect the old Help desk addresses.
- [x] Add "Answers from" to each channel (§6.1).
- [x] Update `architecture.md` §7 and §11, and `apps/api/docs/ai-agent.md`.

**Phase 1: Discord.** Tried first in the CourseLit community server.

- [x] Separate AI and delivery workers (§7.7).
- [x] Shared ingest, outbox and AI reply limits.
- [x] Discord adapter: Gateway connection, threads, forum posts and sending.
- [x] OAuth install, and a connect screen to pick channels and staff roles.
- [x] Inbox: channel labels, link to the thread, public reply notice, and "Not
      delivered" with **Retry**.
- [x] User docs.
- [ ] Limit the CourseLit connection to its Legacy docs section. Change it when
      the rewrite launches.
- [ ] Test in a private test server, then turn it on in one CourseLit help
      channel before adding more.

**Phase 2: Telegram. Phase 3: Slack.** One adapter, connect screen and docs
each.

MCP lookups come after Phase 1, not alongside it, because both change
`runInboxAi` and the prompt.

**Acceptance criteria**

- [ ] Web and Email work as before, apart from reply style and handoff copy.
- [ ] Auto-reply can be on for one connection and off for another.
- [ ] A channel limited to one docs section never answers from or cites anything
      else, including website pages, while another channel still can.
- [ ] A question in the community gets a cited answer in the same thread.
- [ ] Three quick messages get one reply that covers all of them.
- [ ] Two other people chatting in the thread don't trigger the bot, and don't
      stop it from answering the person who asked.
- [ ] An inbox reply appears in the thread once and stops the AI. So does a
      teammate replying in the thread.
- [ ] The same event delivered twice creates one message and one reply.
- [ ] A webhook with a missing or wrong signature is rejected.
- [ ] An answer containing `@everyone` pings nobody.
- [ ] A slow AI run for one team doesn't delay replies or runs for another.
- [ ] Removing the bot marks the connection as `error`, and unsent replies show
      "Not delivered".
- [ ] Full e2e browser smoke, locally and on QA, with a real test community.

## 12. Open decisions

1. **How do we recognize teammates in Slack?** In Slack Connect, members of the
   team's own workspace are a good match. In a community workspace everyone is a
   member, so we'd need a list. Decide in the Slack phase.
2. **Are the limits right?** The 4-second wait and the limits in §10 are
   starting guesses. Adjust them after using the bot in the CourseLit community.
