---
title: Add in-app support to your product
description: Embed the FrontLit chat in your app so signed-in users reach support with who they are and what went wrong attached.
nav_order: 35
---

Put FrontLit's chat inside your own product. When a signed-in user clicks
**Contact support**, the conversation reaches your FrontLit inbox already
knowing who they are, which account they belong to, and what just failed. No
one has to ask "which school are you from?".

It takes three pieces:

1. A small route on **your server** that starts a support session.
2. The chat snippet in **your frontend**.
3. A button that opens the chat with the session.

The chatbot must be turned on for your team (**Website → Chatbot**).

## 1. Create a support sessions API key

On the **Teams** page, open **Manage API keys** for your team, pick
**Support sessions only**, and create the key. This key can only start
support sessions. It can't read or change your inbox, so a leak can't expose
your tickets.

Keep the key on your server. Never put it in browser code.

## 2. Start a session from your server

When the user asks for help, call `POST /support-sessions` from your backend.
You already know who is signed in and what they were doing, so you send it:

```ts
// e.g. POST /api/support-session in your app
const response = await fetch("https://api.frontlit.app/support-sessions", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-frontlit-apikey": process.env.FRONTLIT_SUPPORT_KEY,
  },
  body: JSON.stringify({
    contact: {
      email: user.email,
      name: user.name,
      externalId: user.id, // your user ID
    },
    account: {
      id: school.id, // the customer account the user belongs to
      name: school.name,
      url: school.url,
    },
    context: {
      page: "/dashboard/media",
      error: "Image upload failed: 413",
      requestId: "req_42",
    },
    message: "My image upload failed", // optional, prefilled in the chat
  }),
});
const { token } = await response.json(); // hand this to the browser
```

| Field | Required | What it's for |
| --- | --- | --- |
| `contact.email` | yes | Who to reply to. Also used to find their earlier chats. |
| `contact.name` | no | Shown in the inbox and greets the user. |
| `contact.externalId` | no | Your user ID. Shown on the ticket and searchable in the inbox. |
| `account` | no | The customer account (`id`, `name`, `url`), e.g. a school or workspace. |
| `context` | no | Anything that helps support: page, error, request ID, app version. Up to 8 KB of JSON. |
| `message` | no | Prefills the chat box. The user still decides to send it. |

The response is `{ token, url, expiresAt }`. The token is valid for about an
hour. Starting a session creates nothing in your inbox. A ticket appears only
when the user sends a message.

## 3. Add the chat snippet

Add this to every page of your app, once:

```html
<script>
  window.FrontLit = window.FrontLit || { q: [], push(...a) { this.q.push(a); } };
  FrontLit.push("init", { teamId: "team_...", launcher: false });
</script>
<script async src="https://embed.frontlit.app/chat.js"></script>
```

Your team ID is on the **Teams** page. `launcher: false` hides the floating
chat bubble, because your own button opens the chat. Leave it out to show the
bubble as well.

The loader is about 3 KB and loads nothing else until the chat is opened.

## 4. Open the chat from your button

```ts
async function contactSupport() {
  const { token } = await fetch("/api/support-session", { method: "POST" }).then(
    (r) => r.json(),
  );
  FrontLit.open({ token });
}
```

Start a fresh session on every click. If the user already has an open chat,
they see it again instead of a new one.

`FrontLit.close()` closes the chat. Calls made before the loader has finished
loading are queued and run in order.

## Who answers

Your assistant replies first, using your published docs. The user can skip
it at any time: **Talk to a person**, under the message box, hands the
conversation straight to your team.

On your public website, where visitors aren't signed in, the chat first asks
for an email so your team can reply there too. Visitors can leave it blank.
In-app support chats skip this step, because you already sent who the user
is.

When `context` includes an `error`, the assistant treats the chat as a likely
bug. If your docs explain the error, for example a file size limit, it says
so and asks for anything that's missing. If they don't, it hands the
conversation to your team instead of guessing, and the ticket shows **The app
reported an error the docs don't explain**. Either way, the assistant uses
the page, error and request ID you sent, so it doesn't ask the user for them.

## Docs and starter questions

The chat is also a small help center. Both features work in in-app support
chats and in the chat on your website.

**Docs tab.** When your team has published docs, the chat shows two tabs:
**Chat** and **Docs**. The Docs tab has the same sections and pages as your
docs site, with search at the top. Above the search results, **Ask AI about
"…"** sends the search to the chat instead. Pages open inside the chat, and
**Open in new tab** opens them on your docs site. When an answer cites one of
your docs pages, clicking the source opens it in the Docs tab, and **Back to
chat** returns to the conversation. There's nothing to set up: the tab
appears as soon as you publish docs, and a team without published docs gets
no tabs.

**Starter questions.** Under **Website → Chatbot**, add up to three
questions (120 characters each), such as *How do I change my plan?* They
show as buttons when someone opens a new conversation. Clicking one asks it.
They don't show once the conversation has started.

## Use the chat as your Help menu

Many products have a **Help** button that leads to docs, a contact form, or
both. The chat can be that button:

1. Add the snippet with `launcher: false` (see [step 3](#3-add-the-chat-snippet)).
2. Point your Help button at `FrontLit.open()`, or at `contactSupport()` from
   [step 4](#4-open-the-chat-from-your-button) for signed-in users.
3. Publish your docs and add a few starter questions.

Users can then browse or search your docs, ask the assistant, or reach your
team, all from one place. If you'd rather keep the floating bubble, pick the
**Help** icon (a question mark) under **Website → Chatbot** so it looks
like a Help button.

The chat follows your site theme: its corners and font match your site, and
it switches to dark mode with the user's system setting when your theme has
dark colours.

## Reply alerts

Replies reach the chat instantly, even while it's closed.

- **Unread badge:** the bubble shows how many replies the user hasn't seen.
  A card above it previews the latest one; clicking the card opens the chat.
- **Sound:** a short chime plays when a reply arrives while the chat is closed
  or the tab is in the background. The user can turn it off from the speaker
  button in the chat header.
- **Tab title:** while the tab is in the background, the title starts with
  the unread count, e.g. `(1) Dashboard`.
- **Email:** if the user hasn't read a reply about 2 minutes after it
  arrives, because the chat is closed, the tab is in the background or they
  left, they get one email with every unread reply and a link back to the
  conversation. Several replies in a row become one email, and replies they
  read in the chat are never emailed. They can answer by replying to the
  email.

What the user has read is kept on our side, so a reply that arrives while
they're away still shows as unread when they come back.

Emails need the user's address, so they work for every in-app support chat
(`contact.email` is required) but not for anonymous chats on your website.

With `launcher: false`, put the count on your own button:

```ts
FrontLit.push("onUnreadCountChange", (count) => {
  helpButton.dataset.unread = count > 0 ? String(count) : "";
});
```

Your team gets a sound, a notification and an unread count in the tab title
when a customer message needs a person. Messages the assistant answers don't
alert anyone.

To get notifications on a phone or computer, even with FrontLit closed, open
your account menu (your name at the bottom of the sidebar), choose
**Notifications** and turn on **Notify me on this device**, then allow
notifications when the browser asks. The sound is in the same place. Do this once on each device. Clicking a
notification opens the conversation.

- **Android and desktop browsers:** works in the browser. You can also
  install FrontLit as an app from the browser menu.
- **iPhone and iPad (iOS 16.4 or later):** open FrontLit in Safari, tap
  **Share**, then **Add to Home Screen**. Open FrontLit from the Home Screen
  and turn on notifications there.

You need access to read the help desk to get these notifications. Logging out
turns them off for that device. On a self-hosted FrontLit, they need Web Push
keys (see [Self-hosting](/docs/self-hosting)); without them, **Notifications**
offers them only while a FrontLit tab is open. Changing the keys needs nothing
from your team: each device subscribes again the next time it opens FrontLit.

## What your team sees

The ticket shows the user's name and email, your user ID, their account (with
a link), and every `context` field. Search the inbox by your user ID to find
all of a user's chats. If SendLit is connected, the contact is created or
updated there with `externalId`, `accountId`, `accountName` and `accountUrl`
custom fields and the `source:in-app` tag.

## Privacy

- Session chats are never stored in the browser. Someone who uses the same
  computer later can't see them.
- Identity and context come only from your server, so a user can't pretend to
  be someone else.
- `context` is treated as data. It is shown to your team as plain text.
