# Docs inside the chat widget — PRD

Status: draft.
Question: should the FrontLit chat widget offer documentation inside it, in
addition to chat?
Answer: **yes.** Add a **Docs** tab where users can search and browse the
team's docs and read a page without leaving the widget. Doc citations in AI
answers open there too. Team-written **starter questions** make the Chat tab
useful before the user types anything.
Builds on: [Embedded support](embedded-support.md) (loader, `FrontLit.open`,
support sessions), which is already built.
Design: [interactive design](assets/chat-widget-design.html) (open the file
in a browser). It's the reference for how the widget looks and behaves; where
it and this document differ, the design wins on visuals and this document on
scope (§4.1).

## 1. Problem

The widget today is chat only. That works for users who want to ask, but not
for users who want to look something up:

- **Reading the docs means leaving.** Doc citations in AI answers open in a
  new tab (`apps/sites/components/citation-list.tsx`). On a team's own site
  that loses the widget. Inside a product's dashboard (the in-app embed), it
  sends the user out of the product.
- **No way to browse or search.** A user who knows what they're looking for
  has to ask the bot and hope, instead of searching.
- **The empty chat gives no hint.** The user sees a greeting and an empty
  text box, with no idea what the bot can answer.

This matters most when a product replaces its Help link with the widget
(`launcher: false` plus `FrontLit.open`, already supported). Without docs
in the widget, users who clicked Help to read the docs can't get to them.

## 2. What others do

| Product | Docs inside the widget | How |
|---|---|---|
| Intercom | Yes | Help tab: browse and search Help Center collections, articles open in the Messenger. Also Home, News, Tasks tabs. |
| Crisp | Yes | Articles tab (search box + categories → articles) and a separate AI Search tab. Messages tab has starter questions. |
| HubSpot | Yes (paid plans) | Help tab to search and browse the knowledge base. |
| Help Scout Beacon | Yes, docs first | Docs search and articles; contact options can stay hidden until a search fails. |
| Zendesk | Yes | Help Center search and suggested articles in the widget. |
| Kapa.ai | Optional | Search mode next to Ask AI; off by default and off on Kapa's own site. Starter questions. |
| Inkeep | Yes | Search / Ask AI toggle in one component. |
| Mintlify | No | Chat only; citations link out. Starter questions. |
| Chatbase | No | Chat only. |

The support suites (Intercom, Crisp, HubSpot, Help Scout, Zendesk) all put
docs in the widget. The chat-only tools (Mintlify, Chatbase) don't host the
docs themselves. FrontLit hosts the docs **and** runs the chat and the help
desk, so docs inside the widget fit, and the data and endpoints already
exist (§5.5).

What not to copy:

- **Two search boxes** (Crisp's Articles search vs AI Search). Users can't
  tell which to use. One search, with a handoff to chat, is enough.
- **A Home screen** (Intercom, Crisp). It's mostly greeting and status, and
  adds a click before chat or docs.
- **News, Tasks, status, chat history, Fast/Thinking toggles.** Not needed
  for this question.

## 3. Goals and non-goals

**Goals**

- **G1.** Users can search and browse the team's docs and read a page inside
  the widget.
- **G2.** A doc cited in an AI answer opens inside the widget, and the user
  can get back to the conversation in one click.
- **G3.** From a search that didn't help, the user can ask the chat in one
  click, with the query carried over.
- **G4.** A user opening the Chat tab sees what they can ask without typing.

**Non-goals (for now)**

- A Home screen, News, Tasks, a status card, or chat history.
- Showing blog posts, changelog entries, builder pages or API reference
  operations inside the widget. Citations of those keep opening in a new
  tab. Only docs pages open inside.
- AI-generated starter questions, or questions that change per page.
- Hiding chat until the user has searched (Help Scout's self-service mode).

## 4. User experience

**Tabs.** When the team has published docs, the widget shows two tabs under
the header: **Chat** and **Docs**. Chat is the default. A team without
published docs gets no tabs, and the widget looks as it does today.

**Chat tab**

1. A new conversation opens on a welcome block ("Hi, how can we help?" and a
   line about the bot), with up to three starter question buttons the team
   wrote under it, e.g. *How do I change my plan?*, *Can I get a refund?*
2. Clicking one sends it as the first message. The buttons go away once the
   conversation has started, and don't show on an ongoing conversation.
3. A cited doc page opens in the Docs tab on that page (at its anchor, if
   any). Other citations open in a new tab as today.

**Docs tab**

1. A search box at the top, then the docs sections and their pages (the same
   navigation as the docs site sidebar).
2. Typing searches the docs. Results show the section, page title and a
   snippet, with a count ("2 pages match").
3. Above the results there's always **Ask AI about "<query>"**. It switches
   to Chat and sends the query as a message.
4. Clicking a page shows it in the widget: section, title and content. The
   back button says **All docs** when the user came from the Docs tab, and
   **Back to chat** when they came from a citation. An **Open in new tab**
   link opens it on the docs site.
5. Switching tabs keeps each tab's place: the conversation, and the page or
   search the user was on.

**Team admin**

- On the Chatbot settings page, a **Starter questions** field with up to
  three inputs under Greeting.
- The Docs tab needs no setup. It appears when the team has published docs.

### 4.1 What the interactive design shows

[`assets/chat-widget-design.html`](assets/chat-widget-design.html) has these
screens: the bubble and text-input layouts on a customer's site, opening from
a site's own Help button (`launcher: false`), the phone full-screen sheet, a
new conversation with starter questions, looking it up, an answer with doc and
web citations, passing to a person, a send error, a team without published
docs (no tabs), Docs navigation, Docs search with Ask AI, a Docs page from the
Docs tab and from a citation, theming (dark mode, light and dark accents,
square corners, the site's font), and the launcher options.

The design also refreshes parts of the widget this PRD doesn't otherwise
change. They're in scope as part of the same rebuild of `ChatPanel`, but each
can ship separately if it grows:

- **Header:** team name, a subtitle ("AI assistant · answers from our docs",
  or "AI assistant" without docs), **New conversation** and Close.
  **New conversation** starts a fresh ticket; the old one stays open in the
  inbox. It's hidden when the chat was opened for a signed-in user (support
  session), whose one open ticket embedded support deliberately reopens.
- **Footer under the composer:** "AI answers can be wrong.", **Talk to a
  person** (moved out of the header), and "Powered by FrontLit".
- **Answers:** numbered inline citation markers, source cards under the
  answer (doc sources open in the Docs tab, web sources open in a new tab),
  and Helpful / Not helpful / **Copy answer**.
- **Passing to a person:** when the bot can't answer, or the visitor clicks
  Talk to a person, an inline card asks for their email ("Send to the team" /
  "Keep chatting"). Only for anonymous visitors: when the chat was opened for
  a signed-in user, we already know who they are, so it escalates straight
  away as today. This needs `POST /public/:teamId/tickets/:id/escalate` to
  accept an optional `email`, which sets the ticket's `requesterEmail` and
  queues the existing `contact_sync` job.
- **Send errors:** an inline "Couldn't send" message with **Retry**.
- **Theming:** text on the accent switches to dark on light accents; corner
  radius and font follow the site theme. **Dark mode** follows the visitor's
  system setting (`prefers-color-scheme`) and uses the site theme's dark
  colours. A theme without dark colours stays light. Today the widget only
  uses the light colours (`apps/sites/lib/embed-config.ts`).
- **Launcher icons:** add a **help** icon (a question mark in a circle) to
  today's options, which become chat, message, sparkles, bot and help
  (`chatbotWidgetStyleSchema.bubbleIcon`, the loader's icon set in
  `apps/sites/embed/chat.ts`, and the picker on the Chatbot settings page).
  Existing options stay.

## 5. Design

### 5.1 One page, two views

The widget stays one iframe page (`apps/sites/app/embed/[teamId]/chat/page.tsx`
→ `ChatPanel`). The tab and the Docs view's place (search query, open page)
are client state in `ChatPanel`, not separate routes, so switching tabs
never reloads the chat or its live connection. Both the bubble panel and the
docked (text-input) layout get the tabs. In the docked layout they sit at
the top of the message sheet.

The tabs and the Docs view use page-builder primitives (`Button`, `Input`,
`Header4`, `Text2`, `Caption`, `TextRenderer`) with the site theme, per
AGENTS.md.

### 5.2 Docs view

- **Navigation:** from the same publication snapshot the docs site uses
  (`getDocumentationSnapshot` in `apps/sites/lib/api.ts`), so the widget's
  navigation matches the sidebar and the pages it links to. The embed page
  reads it on the server (it's cached under the docs tag) and passes the
  sections and page titles to `ChatPanel`; `hasDocs` is whether it has any
  items.
- **Search:** `GET /public/:teamId/content/documentation/search`, debounced,
  as in `apps/sites/components/docs-search.tsx`. Reuse its result shape and,
  where possible, its fetch logic.
- **Page:** `GET /public/:teamId/content/documentation/:slug`, rendered on the
  client with the themed `TextRenderer`. Anchors scroll within the view.
  Links inside the page to other docs pages open in the view; other links
  open in a new tab.

### 5.3 Starter questions

- **Storage:** new `starter_questions` column on `chatbot_settings`: `jsonb`,
  not null, default `[]`, a list of strings.
- **Validation:** at most 3; each trimmed, 1–120 characters; blanks dropped.
- **API:** `starterQuestions` on `chatbotSettingsSchema`,
  `updateChatbotSettingsBodySchema` (optional) and
  `publicChatbotSettingsSchema`.
- **Widget:** shown while `!chat.hasThread`
  (`apps/sites/lib/use-visitor-chat.ts`). `sendMessage` gets an optional
  `text` argument, which the starter questions and **Ask AI about …** both
  use.

### 5.4 Primitives

The chat components stay in `apps/sites/components` (`ChatPanel`, the
header, composer, message list, Docs view, citation list). What changes is
what they're built from: per AGENTS.md, every visible text, control and
surface in them is a page-builder primitive with the site theme. That's also
how the design's "radius and font follow the site theme" comes for free.

- **Use as-is:** `Button` (text, outline, icon sizes), `Input`, `Textarea`,
  `Header4`, `Text2`, `Caption`, `Link`, `Badge`, `TextRenderer`.
- **Change `Tabs`:** add an optional controlled `value` / `onValueChange`, so
  the widget can switch tabs from code (Ask AI → Chat, citation → Docs).
  Existing uses keep working uncontrolled. Needed in PR 1.
- **Add `MessageBubble`** under `packages/page-builder/src/primitives`: a
  themed surface for a visitor or assistant message. Needed in PR 4.
- **File chips:** use `Badge` if it fits, otherwise add a small chip
  primitive. PR 4.
- **Not covered:** the launcher drawn by `apps/sites/embed/chat.ts`. It's
  plain TypeScript on the customer's page with no React, kept small for page
  speed, so it can't use primitives and stays as it is.

Staging: everything new in PRs 1–3 is built from primitives from the start.
PR 4 moves the existing chat parts onto primitives together with the design
refresh, since those parts are being redesigned anyway.

### 5.5 What already exists

| Need | Already there |
|---|---|
| Docs navigation | `getDocumentationSnapshot` (same as the docs site sidebar) |
| Docs search | `/public/:teamId/content/documentation/search`, `DocsSearch` component |
| Docs page | `/public/:teamId/content/documentation/:slug` |
| Themed rendering | `TextRenderer`, site theme in the embed |
| Citations with kind, slug, anchor | `chatSourceSchema` |

No new API endpoints are needed for the Docs tab.

## 6. Data model changes

| Table | Change |
|---|---|
| `chatbot_settings` | Add `starter_questions jsonb not null default '[]'` |

One new Drizzle migration in `apps/api/drizzle`. Nothing to backfill.

## 7. Tasks

Ship one piece at a time, each with tests and a local end-to-end smoke test.

**PR 1: Docs tab**

1. Embed page: compute `hasDocs` and pass it to `ChatPanel`.
2. `ChatPanel`: Chat / Docs tabs for both layouts, with each tab's state kept
   when switching.
3. Docs view: navigation, search, and the page view with back and Open in
   new tab.
4. **Ask AI about "<query>"**: `sendMessage(text?)` and switching to Chat.

**PR 2: Citations open in the Docs tab**

5. `CitationList`: doc citations open the Docs view at the page and anchor;
   other kinds keep opening in a new tab. Back returns to the chat.

**PR 3: Starter questions**

6. Migration, schema, contract and API (`apps/api/src/chatbot/queries.ts`,
   public settings route), with tests for trimming, blanks and the limit.
7. Dashboard field on `apps/web/app/(workspace)/website/chatbot/page.tsx`.
8. Buttons in the Chat tab for both layouts.

**PR 4: Widget refresh from the design (§4.1)**

9. Header (with New conversation), footer, answer actions, send-error retry,
   theming (accent contrast, radius, font, dark mode) and the help launcher
   icon, matching `docs/assets/chat-widget-design.html`.
10. The email card for passing to a person, with the optional `email` on the
   escalate endpoint and a test that it sets the requester and syncs the
   contact. Split PR 4 further if it gets large.

**PR 5: User docs**

11. `frontlit/docs/developers/in-app-support.md`: the Docs tab, starter
   questions, and a short "Use the chat as your Help menu" section.

## 8. Acceptance criteria

- A team with published docs sees Chat and Docs tabs; a team without sees
  today's widget, with no tabs.
- In the Docs tab, the docs navigation matches the docs site sidebar, search
  returns matching pages, and a page opens inside the widget with working
  back and Open in new tab.
- **Ask AI about "<query>"** switches to Chat and sends the query.
- In an AI answer, a doc citation opens the page in the Docs tab at its
  anchor; Back returns to the conversation. Non-doc citations open in a new
  tab.
- Switching tabs doesn't reload the chat, and returns to the same page or
  search.
- With three starter questions saved, a new conversation shows them, and
  clicking one sends it. They don't show on an ongoing conversation or when
  none are saved. The dashboard rejects a fourth or an over-long question.
- All of the above in both the bubble and text-input layouts, on desktop and
  phone widths, and when the chat is opened from a host page's own button
  (`launcher: false`).
- The widget matches the interactive design in both themes and at phone
  width. Dark mode follows the visitor's system setting.
- An anonymous visitor passing to a person is asked for an email, and the
  ticket and SendLit contact get it. A signed-in user isn't asked.
- New conversation starts a new ticket and leaves the old one open; it isn't
  shown to signed-in users.
- End-to-end browser smoke tests pass locally and on QA.

## 9. Later

Add these when users ask for them:

- Blog, changelog and API reference pages inside the widget.
- A "Suggest" button that drafts starter questions from the docs or common
  chatbot tickets.
- Opening the widget straight to a page or search from the host
  (`FrontLit.open({ docs: "slug" })`).
- Home screen, News, chat history.
