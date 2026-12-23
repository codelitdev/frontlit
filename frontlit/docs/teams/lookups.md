---
title: Let AI look things up
description: Connect an MCP server and choose what AI can look up when your published content doesn't have the answer.
nav_order: 30
---

AI answers from your published content. For questions such as "which plan am I
on?" or "has my order shipped?", it can also look things up in systems you
connect. FrontLit connects to them through MCP, a standard that many products
support.

A lookup only reads. To let AI prepare a change, such as opening an issue, see
[Let AI prepare actions](/docs/teams/actions).

## Connect a server

1. Open **Settings → Integrations** and choose **Connect an MCP server**.
2. Enter the server's address. The service's documentation lists it, usually
   under MCP.
3. Sign in, or enter an API key, whichever the server asks for.

FrontLit then acts as the person who signed in and sees what they can see. Use
an account made for this, with the least access that works.

Connecting a server doesn't give AI anything yet.

## Add a lookup

1. Open **Settings → Channels** and choose a channel, such as **Web chat**.
2. Under **Lookups**, choose **Add a lookup**, then a tool.
3. Under **When should AI use this?**, say which questions it answers.
4. Under **What does it return?**, say whose data it is. See
   [Whose data it returns](#whose-data-it-returns).
5. Say where each input comes from.
6. Confirm that the tool only looks things up.
7. Choose **Try it out** to run it once with sample details, and check that it
   returns what you expect.
8. Choose **Save lookup**.

Each channel has its own lookups and actions, up to 15 together.

You need permission to manage integrations, and to change that channel.

## When AI uses it

AI searches your published content first, and uses a lookup when the content
doesn't have the answer. To decide which one, it reads the tool's own
description, which knows nothing about your business. A tool described as "Lists
media items" doesn't look like an answer to "Which scanners do you sell?".

Use **When should AI use this?** to make the connection, in the words your
customers use: "When someone asks which scanners or other products we sell. Their
brochures are stored here."

AI still answers only from what the lookup returns. If it returns only file
names, AI can't say what is in the files.

## Whose data it returns

Anyone can write to your support channels and claim to be someone else. Your
answer here decides when AI may run the lookup itself.

| Choose | Example | Who runs it |
| --- | --- | --- |
| **Information anyone may see** | Opening hours, service status | AI, for everyone |
| **The customer's own data** | Their plan, their orders | AI, in chats [inside your product](/docs/developers/in-app-support). Everywhere else, a teammate |
| **Internal data** | Other customers, staff notes | A teammate |

In a chat inside your product, your app tells FrontLit who the customer is. In
other chats, forms and emails, nothing proves it. A Discord thread can be read
by everyone in the channel, so AI shares only public information there.

AI may share anything that a lookup it runs returns. If a customer's record also
holds private notes, choose **Internal data**.

## Inputs

| Choose | What happens |
| --- | --- |
| **AI decides** | AI fills it in from the conversation, such as an order number |
| **Always the same value** | You enter the value |
| **From the conversation** | FrontLit fills in the customer's email, user ID or another detail |
| **Leave out** | The input is never sent |

For the customer's own data, take the input that says whose record to return
from the conversation. Neither AI nor the customer can change it. If the
conversation doesn't have that detail, the lookup isn't used.

If AI could also fill in an input that selects another customer's record, leave
that input out.

## Lookups in the inbox

Every lookup appears in the conversation in your inbox, at the point where it
happened. Select it to see its inputs and what it returned. Customers don't see
it.

When a teammate has to run one, AI hands the conversation to your team. Correct
what AI filled in if you need to, choose **Run lookup** to see the result, then
write the reply yourself. Choose
**Dismiss** if it isn't needed. A lookup that failed can be tried again.

FrontLit deletes the inputs and results after 30 days.

## When a lookup is paused

- **The server changed the tool.** AI stops using it until you open the server
  in **Settings → Integrations**, check the tool and choose **Mark as reviewed**.
- **The server has to be reconnected.** Its sign-in or key stopped working.
  Sign in again, or replace the key.

Meanwhile AI keeps answering from your published content.
