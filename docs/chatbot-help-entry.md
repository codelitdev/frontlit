# Chatbot as the Help entry point — PRD

Status: draft.
Scope: make the FrontLit chat widget good enough to replace a product's
"Help" link. Two small widget additions — a **Docs** link in the widget
header and team-written **starter questions** — plus MediaLit as the first
product to switch its sidebar Help item to the widget.
Builds on: [Embedded support](embedded-support.md) (loader, `FrontLit.open`,
support sessions), which is already built.

## 1. Problem

MediaLit's dashboard has a **Help** item in the left sidebar. It's a plain
link to `https://medialit.cloud/docs/quick-start`. A user who is stuck has to
find the right page on their own, and if the docs don't help, there's no
way to reach a person from there.

The FrontLit chat widget already answers from the team's docs, cites its
sources, and hands off to a human. But if Help opens the chat instead of
the docs, two things get worse:

1. **Docs access is lost.** Users who wanted to read the docs now land in a
   chat with no way to get to them.
2. **The empty chat gives no hint.** The user sees a greeting and an empty
   text box, with no idea what the bot can answer.

## 2. What others do (research summary)

| Product | Docs in the widget | Starter questions |
|---|---|---|
| Intercom | Help tab: browse and search the Help Center | — |
| Crisp | Articles tab (browse + search) and an AI Search tab | Yes |
| HubSpot | Help tab (paid plans) | — |
| Help Scout Beacon | Docs search first; contact options can stay hidden until a search fails | — |
| Kapa.ai | Optional Search mode; off on Kapa's own site | Yes, team-configured |
| Inkeep | Search / Ask AI toggle | — |
| Mintlify | Chat only; citations link out to the docs | Yes, team-configured |
| Chatbase | Chat only | — |

Docs tabs and search add a lot of surface for something users can already
do on the docs site. A link to the docs plus good AI answers with citations
covers most of the value. Starter questions are cheap and common.

## 3. Goals and non-goals

**Goals**

- **G1.** A product can point its Help item at the chat widget without
  taking docs away from its users.
- **G2.** A user opening the chat sees, without typing, what kind of things
  they can ask.
- **G3.** MediaLit's sidebar Help item opens the chat for the signed-in user.

**Non-goals (for now)**

- A Docs tab, docs search, or docs navigation inside the widget.
- Showing doc pages inside the widget. Citations keep opening in a new tab
  (`apps/sites/components/citation-list.tsx`).
- A search-to-chat handoff ("Ask AI about '<query>'").
- AI-generated starter questions, or questions that change per page.
- A Home screen, news, chat history, a Fast/Thinking toggle, or an
  "Add to Claude/ChatGPT" link.

## 4. User experience

**End user (MediaLit example)**

1. The user clicks **Help** in MediaLit's sidebar. The chat opens over the
   dashboard, signed in as them (support session, embedded-support §6.2).
2. Under the greeting they see up to three buttons, e.g. *How do I get my
   API key?*, *Why did my upload fail?*, *How is storage billed?*
3. Clicking one sends it as their first message, exactly as if they had
   typed it. The buttons disappear once the conversation has started.
4. The header has a **Docs ↗** link. It opens the docs home in a new tab, so
   the MediaLit tab stays where it was.
5. If they already have an open conversation, they see that instead, with
   no starter questions (same as today).

**Team admin**

On the **Chatbot** settings page, under Greeting, there's a **Starter
questions** field with up to three lines. Empty lines are dropped, and with
no questions the widget shows none. The Docs link needs no setup: it shows
when the team has published docs.

## 5. Design

### 5.1 Starter questions

- **Storage:** a new `starter_questions` column on `chatbot_settings`:
  `jsonb`, not null, default `[]`, a list of strings.
- **Validation (contract):** at most 3 items. Each is trimmed, 1–120
  characters. Blanks are removed before saving.
- **API:** add `starterQuestions` to `chatbotSettingsSchema`,
  `updateChatbotSettingsBodySchema` (optional on update) and
  `publicChatbotSettingsSchema`.
- **Widget:** `ChatPanel` gets a `starterQuestions` prop from the embed page
  (`apps/sites/app/embed/[teamId]/chat/page.tsx`). While `!chat.hasThread`
  (`apps/sites/lib/use-visitor-chat.ts`), it shows the questions as
  buttons, right-aligned under the greeting, like Crisp. Clicking one calls
  `sendMessage(question)`.
- **`sendMessage` change:** give it an optional `text` argument. When
  passed, it sends that instead of `input` and leaves the typed text alone.
- **Both layouts:** the panel (bubble) shows them above the composer. The
  docked layout (text-input variant) shows them in its message sheet when
  the sheet opens on an empty conversation.
- **Primitives:** the buttons use the page-builder `Button` primitive (an
  outline style) with `theme` from `useSiteThemeStyle()`, per AGENTS.md.

### 5.2 Docs link

- **Where the URL comes from:** add `docsUrl: string | null` to
  `publicChatbotSettingsSchema`. The public chatbot settings route sets it to
  `siteOriginForTeam(teamId) + "/docs"` (`apps/api/src/utils/site-url.ts`)
  when the team has a live docs publication, and to `null` otherwise. It's
  computed on read, not stored, so it follows custom-domain changes. It's
  cached with the rest of the settings (`shell:<teamId>` tag), and saving
  the domain or publishing docs already refreshes that.
- **Widget:** when `docsUrl` is set, the header shows a **Docs** link with
  an external-link icon, before the Talk to a human button. It's an
  `<a target="_blank" rel="noopener">`. In the docked layout it goes in the
  sheet header.
- **No setting:** a team without FrontLit docs gets no link. Teams that host
  docs somewhere else aren't who this is for yet (see §9).

### 5.3 MediaLit Help item

This is work in the MediaLit repository, using the API from embedded
support:

- Load the FrontLit loader snippet in the MediaLit dashboard with
  `launcher: false`, so no bubble appears. The sidebar item is the only
  way in.
- MediaLit's backend adds the session route from embedded-support §6.2. It
  mints a support session for the signed-in user (email, name, account ID)
  with MediaLit's FrontLit API key.
- The sidebar **Help** item becomes a button. On click it fetches a session
  token and calls `FrontLit.open({ token })`.
- If the loader fails to load (e.g. blocked by an ad blocker), Help falls
  back to opening `https://medialit.cloud/docs/quick-start` in a new tab.
- In MediaLit's FrontLit team, write the starter questions and confirm the
  chatbot is enabled with escalation on.

## 6. Data model changes

| Table | Change |
|---|---|
| `chatbot_settings` | Add `starter_questions jsonb not null default '[]'` |

One new Drizzle migration in `apps/api/drizzle`. Nothing needs backfilling.

## 7. Tasks

Ship one piece at a time, each with tests and a local end-to-end smoke test.

**PR 1: Starter questions (FrontLit)**

1. Migration and `chatbotSettings.starterQuestions` in
   `apps/api/src/db/schema.ts`.
2. Contract: the field on the three chatbot schemas, with validation
   (`packages/api-contract/src/schemas/chatbot.ts`).
3. API: read and write in `apps/api/src/chatbot/queries.ts`, and return it
   from the public settings route (`apps/api/src/public/routes.ts`). Tests
   in `queries.test.ts`: saving, trimming, dropping blanks, rejecting more
   than 3.
4. Dashboard: a Starter questions field on
   `apps/web/app/(workspace)/website/chatbot/page.tsx`, three inputs under
   Greeting.
5. Widget: the `sendMessage(text?)` change, the starter-question buttons in
   `ChatPanel` for both layouts, and the prop passed through from the embed
   page.

**PR 2: Docs link (FrontLit)**

6. API: compute `docsUrl` in the public chatbot settings response, using
   `siteOriginForTeam` and the team's active docs publication. Test: `null`
   without published docs, the custom domain when one is set.
7. Widget: the Docs link in the header for both layouts.

**PR 3: MediaLit Help item (MediaLit repo)**

8. Backend session route, loader snippet with `launcher: false`, Help
   button calling `FrontLit.open({ token })`, and the docs-link fallback.
9. MediaLit FrontLit team: starter questions written, chatbot enabled,
   escalation on.

PR 3 needs PRs 1 and 2 released and deployed first (the user deploys).

## 8. Acceptance criteria

- With three starter questions saved, a new visitor sees all three under the
  greeting, in the bubble and text-input layouts.
- Clicking a question sends it as the visitor's first message. The bot
  answers, and the buttons are gone.
- Reopening the widget on an ongoing conversation shows no buttons.
- With no questions saved, no buttons and no empty space appear.
- The dashboard rejects a fourth question and questions over 120
  characters, and drops blank ones.
- A team with published docs sees a Docs link that opens
  `<site origin>/docs` in a new tab, using the custom domain when one is
  set. A team without published docs sees no link.
- In MediaLit, clicking Help opens the chat signed in as the current user,
  with no launcher bubble on the page. A ticket from it shows the user and
  their account. With the loader blocked, Help opens the quick-start page.
- End-to-end browser smoke tests pass locally and on QA.

## 9. Later

Add these when users ask for them:

- A Docs tab with search and the docs navigation, and doc pages shown
  inside the widget (citations open there too).
- "Ask AI about '<query>'" when a docs search finds nothing.
- A "Suggest" button that drafts starter questions from the docs or from
  common chatbot tickets, for the team to edit.
- A custom docs URL setting for teams whose docs aren't on FrontLit.
- "Use these docs in Claude / ChatGPT / Cursor", if FrontLit serves docs
  over MCP or `llms.txt`.
