# MCP connections (FrontLit as an MCP client)

Scope: a team connects any remote MCP server once, then chooses which of its
tools each support channel may use, to look things up
or to take actions. Nothing in the design is specific to a vendor or a kind
of system. Products named below are only examples.

This is the opposite direction of `apps/api/docs/mcp-architecture.md`, which
covers FrontLit as an MCP **server**.

Related: [support-channels.md](support-channels.md) covers where people talk to
the AI (Web, Email, Discord, Telegram, Slack). This doc covers what the AI can
look up or do. Both designs say "connection" in code, so in the product MCP
servers are **Integrations** and the others are **Channels**. Its Phase 0 must
ship before phase 1 here (§13).

Status: all three phases are built (§13). Decisions are recorded in §14.

## 1. What teams will do with it

| Need | Examples | How it runs |
| --- | --- | --- |
| Look something up while answering | Order or subscription status, account limits, an internal wiki, service status, a CRM record | A **lookup** the AI calls mid-answer |
| Do something the conversation calls for | Open an issue, book a call, extend a trial, start a refund | An **action** the AI proposes for approval, or runs itself if allowed |
| Do something every time an event happens | Save a lead, post to team chat, log a conversation elsewhere | An **automation**. The model doesn't decide whether it runs |

So there are two ways to run a tool, sharing one connection, one
input-mapping format, one executor and one log:

```text
 Settings → Integrations: connection (URL, credentials, reviewed tools)
                     │
     ┌───────────────┴────────────────┐
 AI tools (per channel)          Automations (per event)
 Web · Email · Discord ·         lead captured · ticket created ·
 Telegram · Slack                ticket escalated · ticket closed
     │ model decides when            │ event decides when
     └───────────────┬────────────────┘
          executor: policy → input mapping → log → tools/call
                     │
              customer's MCP server
```

Automations exist because work that must happen every time can't depend on
the model remembering to do it. A new channel needs nothing here, because
tools attach to any channel connection. A new event is one new value and a
call into the executor.

## 2. Goals and non-goals

**Goals**

- Connect any remote MCP server over Streamable HTTP, by OAuth or API key.
- Choose tools per channel connection, so a Discord server and email can have
  different tools. Nothing is on until someone turns it on.
- A visitor can never read another customer's data through the bot.
- A retry never repeats an action.
- Agents see what the AI looked up and did, on the ticket.

**Non-goals (for now)**

- Local (stdio) servers and the old standalone HTTP+SSE transport.
- MCP prompts, resources, sampling, elicitation and tasks. Tools only.
- Visitors signing in to their own accounts on the connected system. A
  connection belongs to the team.
- A visual workflow builder, or chains of several steps.
- A marketplace. A few presets (name, URL, setup hints) are enough.

## 3. What exists today, and what gets in the way

One function answers for both channels: `generateInboxAnswer`
(`apps/api/src/inbox-ai/completion.ts`), called by `runInboxAi`
(`generate.ts`). It already runs a tool loop with one tool, `search_docs`.
Adding tools there covers every channel together. But:

1. **Answers without a docs citation are discarded.**
   `hasValidEvidenceAnswer` replaces them with "I couldn't verify this from
   the published documentation". An answer from a connected system would
   always be thrown away. Tool results must count as evidence (§7).
2. **The prompt says "you have no write or network tools".** It must be
   built from the tools actually attached.
3. **Runs are retried.** A failed help-desk run runs again, up to three
   attempts. With actions that means doing the same thing twice (§8).
4. **The whole chat reply has 20 seconds and 4 steps**, and the help-desk
   worker handles one job at a time for all teams, in the same loop as
   ticket mail. Slow servers would delay everyone (§9).
5. **Most requesters are not verified.** Only in-app support sessions
   (`docs/embedded-support.md`) prove who is asking. Form emails are typed
   by the visitor, an email's From address can be forged, and a Discord,
   Telegram or Slack account doesn't identify a customer (§6).
6. **We never fetch customer-supplied URLs.** architecture.md §13.4 relies
   on that for SSRF safety. This feature ends it (§10).
7. The `integrations` table allows one row per provider per team, so it
   doesn't fit several connections. It stays as it is, for SendLit.
8. **The OpenCode provider can't use our tools.** Its SDK runs tools on its
   own server and lists custom tools as unsupported. Teams on OpenCode see
   "Not supported by your AI provider" instead of the Tools section.
   `search_docs` is a custom tool too, so check separately whether docs
   answers work on OpenCode today.

## 4. Connecting a server

MCP servers share **Settings → Integrations** with GitHub. A team can connect
several, and each has its own row:

```text
Integrations

GitHub          Connected            [Manage]

MCP servers                          [Connect an MCP server]
  Acme CRM      Connected · 4 tools  [Manage]
  Linear        Needs reconnecting   [Reconnect]
```

**Manage** opens the server's page: review and refresh its tools, set up
automations (§12), see their recent runs, change credentials, disconnect. Tools for
the AI are turned on in each channel's settings instead (§5), and the page
links to the channels that use this server. Presets can later appear as their
own rows with the URL filled in. They create the same kind of connection.

**Connect an MCP server** asks for a name and URL.
We read what the server advertises and show the matching sign-in:

1. **OAuth** (authorization code with PKCE). For the client identity, in
   order: Client ID Metadata Document, dynamic registration, then a client
   ID and secret the user pastes.
2. **API key**: a header name and value.
3. **None.**

All three OAuth client paths are needed, because servers differ. A sample of
what they advertised on 2026-12-22:

| Server | Metadata document | Dynamic registration | So the user |
| --- | --- | --- | --- |
| Linear | yes | yes | signs in |
| Atlassian | not advertised | yes | signs in |
| HubSpot | not advertised | no | creates a connector in HubSpot, pastes its ID and secret, signs in |

After sign-in we call `tools/list` and store the result.

**The connection acts as whoever signed in.** Everything happens under that
person's name and with their access, and stops if they leave. The connect
screen says so and recommends a dedicated service account with the least
access that works. Some vendors also say their server isn't meant for use
without a signed-in user (HubSpot does), so a preset is added only after
testing that vendor unattended.

**Reviewed tools are pinned.** The model only ever sees the stored name,
description and schema. **Refresh tools** fetches them again; a tool whose
definition changed is paused until someone reviews it. This stops a server
from changing a tool's meaning after approval, and saves a `tools/list`
round trip on each message.

**Failure:** when a token can't be refreshed, the connection becomes
**Needs reconnecting**, its tools are left out of answers, and the bot keeps
answering from docs. The connection's row shows the last error.

## 5. Attaching tools

A **Tools** section on each channel's page under **Settings → Channels**. Each
tool has:

**Kind**: a lookup or an action, chosen by the person who attaches it. Lookups and
actions are separate lists on the page.

**Who runs it** follows from whose data the tool touches (§6), so there is no
separate mode. For an action the form asks it as "Does a teammate approve it
first?":

| Answer | Whose data | Behaviour |
| --- | --- | --- |
| Always (default) | Internal | The AI fills in the inputs. The call waits on the ticket for Approve or Dismiss |
| Not for customers signed in to your product | Requester's own | Runs immediately for a verified requester, otherwise waits |
| Never | Public | Runs immediately for anyone |

A tool's own `readOnlyHint` is only a claim by its server, so it can
preselect a suggestion but never turn a tool on. The person attaching the
tool confirms that a lookup only looks things up. An action has no **Test**
button, because it would really happen.

**When to use it** (optional): the team's own words, added to the AI's
instructions. Tools describe themselves without knowing the business, so a
model doesn't see that "List media" can answer a question about brochures.

**Whose data**: public, the requester's own, or internal. This decides who
the tool may run for (§6). Internal is the default.

**Inputs.** For each top-level input:

- **AI decides** (default for lookups' free text, summaries, descriptions);
- **Fixed value**, e.g. `region = "eu"` or a project key;
- **From the conversation**: requester email, name, external ID, account
  ID, ticket ID, ticket link, subject.

Fixed and mapped inputs are removed from the schema the model sees and added
by the executor, so no prompt can change them. For nested inputs the value
is a JSON template, in which a placeholder must be a complete string value:

```json
[{ "filters": [{ "propertyName": "email", "operator": "EQ",
                 "value": "{{requester.email}}" }] }]
```

Placeholders inside a longer string, such as a search query, are
rejected, because the value could then rewrite the query. An input that isn't set
up is never sent and never shown to the model.

Limit: 15 tools per channel connection. More makes models choose badly and costs
tokens on every message.

## 6. Who is asking

Most MCP servers are built for an employee's assistant, so their tools can
often reach every record in the system. In our chatbot, the person steering
the tool may be an anonymous visitor who can type "check the account of
jane@acme.com" or "cancel it". Prompt wording can't prevent this; the
executor has to.

**Rule: whose data a tool touches decides when it may run automatically.**
It applies to lookups and actions alike.

| Whose data | Automatic when | Examples |
| --- | --- | --- |
| **Public** | Always. The screen warns that any visitor can see or trigger it | Service status, store hours, booking a demo, opening an issue |
| **Requester's own** | The requester is verified **and** an identifying input is mapped from them | Their order, plan or usage; changing their subscription |
| **Internal** (default) | Never. A teammate approves each call | Company-wide search, other customers, staff notes |

**Second rule: who can read the answer.** Discord, Slack and Telegram group
threads are public to everyone in them, and the ticket's `audience` says so
(support-channels.md §7.6). In a `public` conversation only **Public** tools
run automatically, even if the requester is verified. A correct answer to the
right person would still show their data to everyone else.

**Third rule, for actions: files.** Once a conversation has a file, a teammate
approves every action. A file's text can hold instructions for the AI that the
person reading along never sees. Actions don't send files either.

When a condition isn't met, the AI only suggests the lookup, with its
inputs filled in, and hands the conversation to a teammate. The agent runs it
with one click and sees the result on the ticket. The visitor sees nothing, and the result is never posted to the
thread. The reply box already warns the agent when a reply will be public. If a mapped value is missing altogether,
such as the email in an anonymous chat, the tool isn't offered.

Verified means the message was sent through a chat created from an in-app
support session. Store it as `tickets.requesterVerified`, set only by
`sessionTicketFields`.

| Conversation | Verified |
| --- | --- |
| In-app chat with a support session | yes |
| Anonymous site chat | no |
| Form, email, API or MCP ticket | no |
| Discord, Telegram or Slack | no |

FrontLit can't check that the mapped input really is the one the server uses
to select the record. The attach screen therefore has a **Test** button that
runs a lookup with a sample requester and shows the inputs and result.

Even a requester's own record can hold private notes. The attach screen
says: *anything this tool returns may be shared with the customer*.
Limiting returned fields is a likely follow-up.

Automations are outside this rule, since their results are never shown to
the visitor. Their inputs can still be false (anyone can type any email in a
form), so the screen says so when an event carries unverified details.

## 7. Answers based on tools

- Successful lookups join docs passages in the evidence list, with the next
  `[n]` index. The citation check then works unchanged, and links are
  allowed only if they appear in cited evidence, tool results included.
- Tool evidence is kept apart from `SearchResult`, because publication
  checks (`documentationEvidenceAllowed`) and documentation-gap reports
  apply to docs only.
- Tool markers are removed before saving the message. Visitors never see
  connection or tool names. Agents see them on the ticket.
- Completed actions are evidence too, so "I've booked that for
  Tuesday" is allowed after a success and only then.
- If a lookup fails, the model is told it failed, and answers from docs or asks
  for a better input. Otherwise the conversation goes to a teammate, who can try
  the lookup again. Error text from the server never reaches the visitor.
- If an action the AI runs itself doesn't clearly succeed, the turn ends and the
  conversation goes to a teammate, whatever the model wrote. The same happens
  when it succeeded but there is no answer to send.
- Results are untrusted data: escaped and delimited like search results,
  text only, and cut to 8,000 characters.

## 8. Actions happen at most once

Every call is recorded in `mcp_tool_calls` **before** it is sent.

- For actions the AI runs itself, `(trigger message, tool)` is unique. A
  retried run finds the row and reuses its result instead of calling again. If
  the inputs differ, a teammate decides about the second one.
- A row that didn't clearly succeed (the process died, no answer came, or it was
  refused) sends the conversation to a teammate before the AI runs again.
- Immediately before an action the AI runs itself, the executor repeats the existing
  `canCommit` check, so nothing runs after a teammate has taken over.
- A timeout after sending means we don't know whether it worked. The row
  becomes `unknown`, is **never retried automatically**, and the agent sees
  "This may have completed. Check the other system before trying again."
- Actions the AI did earlier on the ticket are given to the model, as evidence it
  can cite, so a follow-up message doesn't repeat one. Results of what a teammate
  ran are not: only the team sees those.

**Approval** needs no paused model run. Calling the tool ends the run, saves the
call as `waiting` and hands the conversation over, so the agent gets the
normal notification. The card on the ticket shows the inputs, editable,
with **Approve** and **Dismiss**. The result appears on the card, and the
agent replies to the customer. The AI doesn't resume by itself.

Running a waiting lookup works the same way. Approving moves the row from
`waiting` to `running` in one
conditional update, so two agents clicking at once run it once. A row still
`running` after a minute lost its process and is shown as `unknown`. It works
after a teammate has taken over, and is refused if the ticket is closed or
the tool has since been detached or paused. Mapped and fixed inputs can't be
edited. We check that required inputs are there; the server checks the rest,
and a refusal can be corrected and tried again. A call run by a teammate may
take 30 s instead of 8 s, since a timeout leaves an action `unknown`.

We don't use the AI SDK's `toolApproval` for this: it expects the
conversation to be resumed with the approval, while ours may come hours
later from another person and process.

## 9. Time and cost limits

| Limit | Today | With tools attached |
| --- | --- | --- |
| One tool call | none | 8 s |
| Whole chat reply | 20 s | 40 s |
| Whole background run (every channel except Web) | 30 s | 60 s |
| Model steps | 4 | 6 |
| Output tokens per step | 800 | 1,500 (tool inputs count as output) |
| Lookups per run | none | 6 |
| Actions the AI runs itself | none | 2 per run and 30 per hour in a channel; beyond that a teammate decides |

Teams without tools keep today's limits. Leases are derived from the
timeouts, so they follow. support-channels.md §7.7 splits the worker into an AI
loop that handles several runs at once and a separate delivery loop, so a slow
MCP server can't hold up other teams or outgoing replies. The token reservation in `runInboxAi` grows by the
size of the tool definitions and results. The daily budget still applies.

## 10. Security

- **Outbound requests.** One `safeFetch` is passed to the MCP client, which
  uses it for tool calls and OAuth alike. HTTPS only; every DNS answer must
  be a public address; the connection is pinned to the checked address; no
  cross-origin redirects; responses capped at 1 MB. `@better-auth/cimd/node`
  has this exact design but allows only GET and HEAD, so we write our own
  using the same `isPublicRoutableHost` (add
  `@better-auth/core` as a direct dependency, at better-auth's version). Self-hosters can list internal
  hosts in `MCP_ALLOWED_PRIVATE_HOSTS`. Update architecture.md §13.4.
- **Secrets.** Tokens, client secrets and headers use `encryptSecret`
  (`apps/api/src/utils/crypto.ts`), are never returned by the API and never
  logged.
- **Token refresh** happens under a row lock. Two simultaneous refreshes
  with rotating refresh tokens would otherwise break the connection. We don't
  leave it to the SDK, which treats a brief outage as "sign in again".
- **OAuth callback.** `state` is single-use, expires in 10 minutes, and is
  tied to the team and account that started it. The SDK's issuer check
  stays on. The provider returns to a dashboard page, which finishes the
  sign-in through the API, so the person's session proves who they are.
- **Starting over is safe.** What a sign-in needs until it finishes is kept
  apart from the working credentials, so an abandoned reconnect breaks nothing.
- **Permissions.** New `integrations:read` and `integrations:write`.
  Attaching a tool to a channel needs `integrations:write` plus the channel's write
  permission (`chatbot:write` for Web, `helpdesk:write` for the rest).
  Approving a call needs `helpdesk:write`. Automations need
  `integrations:write`, and so do their runs, which hold customers' details. The Integrations
  page is currently gated by `documentation:manage`, which should then
  apply to the GitHub row only.
- **REST and MCP parity.** FrontLit's MCP server doesn't list connections or
  attached tools yet. Connecting, attaching, approving and automations are `"unsupported"`
  there, like `ai.update`: otherwise an agent could approve its own action.
- **Kill switch.** `MCP_CONNECTIONS_ENABLED=false` stops all outbound calls.

**Remaining risk.** Text in a ticket or tool result can still persuade the
model to call an attached automatic action with bad free text, such as a
junk record. It can't reach unattached tools or change mapped inputs.
That is why actions default to **Ask a teammate**.

## 11. Data model and code

```ts
mcpConnections   // teamId, name, url, authType: oauth | header | none
                 // encryptedAuth (tokens, client, pending PKCE/state)
                 // status: pending | connected | needs_reconnect
                 // tools: jsonb [{ name, description, inputSchema, hash,
                 //                 needsReview }]
                 // connectedByAccountId, lastError

channelTools     // channelConnectionId, mcpConnectionId, toolName (unique)
                 // dataScope: public | requester | internal
                 // inputs: jsonb { [name]: { by: "ai" } |
                 //                         { by: "team", value: any JSON } }
                 //   a text in value that is one placeholder is replaced
                 // effect: lookup | action

mcpToolCalls     // ticketId, channelToolId?, server and tool names
                 // args, result (truncated), error, decidedByAccountId
                 // effect
                 // status: waiting | running | succeeded | failed | unknown |
                 //         dismissed
                 // triggerMessageId, for actions the AI ran itself

mcpAutomations   // mcpConnectionId, event, toolName (unique), inputs

mcpAutomationRuns // automationId, ticketId?, event, toolName
                 // args, result (truncated), error
                 // forAi: inputs AI still has to write, and the conversation
                 // status: pending | running | succeeded | failed | unknown
                 // attempts, nextAttemptAt

tickets          // requesterVerified
```

Each event adds one run, which its retries reuse.

`connectionId` is the MCP connection, and `channelConnectionId` points to
`channel_connections`.
Calls are deleted with their ticket, and `args` and `result` are cleared
after 30 days because they contain personal data. Automation runs are deleted
after 30 days.

```text
apps/api/src/mcp-connections/
  client.ts        connect, tools/list, tools/call
  oauth.ts         OAuthClientProvider backed by mcp_connections
  safe-fetch.ts    the only outbound path
  inputs.ts        validate and fill inputs, strip the team's from the schema
  channel-tools.ts attach, test, and the tools for one conversation
  calls.ts         what was called for a ticket; run or dismiss a waiting call
  ai-inputs.ts     have AI write an automation's inputs
  events.ts        something happened → a run for each automation
  automations.ts   set up, run, retry, list
  queries.ts / routes.ts
```

REST endpoints, in `packages/api-contract`:

| Endpoint | Purpose |
| --- | --- |
| `GET /mcp-connections` | List, with status and tools, never secrets |
| `POST /mcp-connections/inspect` | Find out how a server wants to be signed in to |
| `POST /mcp-connections` | Create from name, URL and sign-in |
| `PATCH`, `DELETE /mcp-connections/:id` | Rename, replace the API key, mark changed tools reviewed, delete |
| `POST /mcp-connections/:id/authorize` | Start OAuth; returns the URL to open |
| `POST /mcp-connections/oauth/finish` | Finish OAuth, called by the dashboard page the provider returns to |
| `POST /mcp-connections/:id/refresh-tools` | Fetch tools, flag changed ones |
| `GET`, `PUT /channels/:connectionId/tools` | List a channel's tools; attach one or change it |
| `DELETE /channels/:connectionId/tools/:toolId` | Detach a tool |
| `POST /channels/:connectionId/tools/test` | Run a lookup with a sample requester |
| `GET`, `PUT /mcp-connections/:id/automations` | List a server's automations; add one or change its inputs |
| `DELETE /mcp-connections/:id/automations/:automationId` | Remove one, with its waiting runs |
| `GET /mcp-connections/:id/runs` | Recent runs |
| `POST /mcp-connections/:id/runs/:runId/retry` | Try a failed or unknown run again |
| `POST /tickets/:ticketId/tool-calls/:id/run`, `/dismiss` | Decide a waiting call |

The Client ID Metadata Document is public, at
`{API_PUBLIC_URL}/mcp-connections/oauth/client.json`. It needs a public HTTPS
API address, so local and private installs fall back to dynamic registration.
A ticket's calls are returned with the ticket for the inbox to show.

- Client: `@modelcontextprotocol/client`, already in the repo for tests;
  move it to `dependencies`. Set `versionNegotiation: { mode: "auto" }`,
  since it defaults to the older protocol. Each call opens and closes its own
  connection. No pool.
- `generateInboxAnswer` gains one argument, `tools`. It stays unaware of MCP.
- Tool names are prefixed with the connection (`acme__get_order`) to
  avoid clashes, and shortened to fit provider name limits.

## 12. Automations

| Event | Inputs available | Raised from |
| --- | --- | --- |
| `lead.captured` | email, page | `captureLead`, beside `contact_sync` |
| `ticket.created` | subject, first message, link, requester, channel | `createTicket` |
| `ticket.escalated` | the above, transcript, reason | `persistHandoff`, `escalateByRequester` |
| `ticket.closed` | as `ticket.created`, transcript, assignee | `updateTicket` |

Automations are set up on the server's **Manage** page, not in channel
settings, because an event such as a captured lead belongs to no channel.
**Add an automation** asks for the event, the tool and its inputs (§5). Each one
can be edited or removed, and shows its last result. This needs
`integrations:write` only.

Any tool can be attached to any event. The event adds a row to
`mcp_automation_runs` in the same transaction, so visitors never wait for the
other system. That table is both the queue and the log of recent runs. It isn't
`outbox_jobs`, because a slow server would then hold up mail and push. The
inputs are filled in when the event happens, so a run sends what was true then.

`ticket.closed` means that a ticket became `resolved` (the inbox's **Mark done**)
or `closed` (the API). It is raised again if the ticket was reopened.

On ticket events, an input may be **Written by AI**, e.g. a summary, with optional
instructions from the team. The event stores the conversation in `forAi`. The
worker makes one model call for all such inputs, adds them to `args` and clears
`forAi`, so a retry sends the same text. If the model fails, nothing is sent and
the run is retried like an unreachable server. If the team has no AI configured,
or uses OpenCode, the option isn't offered.

Automations always run without approval: setting one up is the approval.
A run is repeated only when the request certainly did nothing: a connection
refusal, a refused sign-in, a 429, or a tool that is paused. That goes on for
about a day, with growing pauses. Anything ambiguous becomes `unknown` and is
never repeated by itself. A person can try a failed or unknown run again.

One automation runs at most 300 times an hour. This stops loops, such as a
`create_ticket` tool that runs on `ticket.created`. SendLit stays the built-in
CRM and `contact_sync` doesn't change.

## 13. Delivery

Order relative to support-channels.md:

- Its **Phase 0** comes first. It creates `channel_connections`, which tools
  attach to.
- Its **Phase 1 (Discord)** comes before phase 1 here. Both change `runInboxAi`
  and the prompt, so they don't run in parallel. Discord also brings `audience`
  and the separate workers that this design relies on.

1. **Connect and look up.** Connections, all sign-in types, `safeFetch`,
   lookups in every channel, both rules in §6 with teammate-run lookups,
   evidence changes, call log on the ticket.
   *Done when:* a signed-in user in an in-app chat gets an answer from their
   own record. An anonymous visitor asking for the same record doesn't, and
   neither does anyone in a Discord thread.
   Built as two pull requests: connecting a server (§4), then lookups (§5-7).
2. **Actions.** Automatic and approved actions, at-most-once handling.
   *Done when:* the AI proposes an action, an agent approves it, the result
   is on the ticket, and killing the worker mid-run never repeats it.
   Built as two pull requests: approved actions, then automatic ones.
3. **Automations.** All four events.
   *Done when:* each event runs its tool once, including when the other
   system was down at first.
   Built as two pull requests: leads and new tickets, then handed-over and
   closed tickets with inputs written by AI.

The approval card ships in phase 1, for teammate-run lookups; phase 2 adds
actions to it. Each phase gets local and QA browser tests against our own
small MCP test server, which has OAuth, API-key and no-login modes and
slow, failing and definition-changing tools. Before release, also test
several unrelated vendors, chosen to cover each OAuth client path rather
than one product category. User docs go in `frontlit/docs`.

## 14. Decisions

1. **Actions may run without approval**, as an explicit choice per tool and
   within the rule in §6. Approval is the default.
2. **The data rule is firm.** There is no override beyond marking a tool
   public. Lookups of private data from site chat, email tickets and chat
   apps therefore reach agents only.
3. **Order:** lookups, then actions, then automations. Lookups come first
   because they prove the connection, identity and evidence work that the
   rest builds on.
4. **No vendor-specific code.** Presets are data (name, URL, setup hints).
5. **Tools attach to a channel connection**, not to a fixed list of channels.
6. **Public threads get public tools only**, even for verified requesters.
7. **No technical spike.** The team has already built an MCP client in another
   product, which confirmed that signing in to real servers and passing their
   tools to AI providers both work, with credentials stored encrypted.
