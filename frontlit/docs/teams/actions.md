---
title: Let AI prepare actions
description: Let AI fill in changes to your other systems, such as opening an issue, for a teammate to approve.
nav_order: 40
---

Customers often write because something has to be done: report a bug, book a
call, extend a trial. AI can prepare that in a system you connect through MCP.
A teammate checks it and approves it with one click.

Nothing happens in the other system until someone approves it.

## Add an action

1. [Connect the server](/docs/teams/lookups#connect-a-server), if you haven't yet.
2. Open **Settings → Channels** and choose a channel, such as **Web chat**.
3. Under **Actions**, choose **Add an action**, then a tool.
4. Under **When should AI use this?**, say what a customer asks for or describes
   when this is the right step: "When someone reports a bug that the docs don't
   explain."
5. Say where each input comes from. See [Inputs](/docs/teams/lookups#inputs).
6. Choose **Save action**.

If a tool only reads, add it as a [lookup](/docs/teams/lookups) instead. Then AI
may be able to run it without waiting for your team.

You need permission to manage integrations, and to change that channel.

## Approve an action

When a customer asks for something that an action does, AI fills in the inputs
and hands the conversation to your team. It tells the customer that a teammate
will review the request.

Open the conversation in your inbox. The action shows what will be sent:

1. Check the inputs, and correct what AI wrote if you need to. Inputs that your
   team set, or that come from the conversation, can't be changed here.
2. Choose **Approve** to run it, or **Dismiss** if it isn't needed.
3. Write to the customer. They don't see the action or its result.

The conversation keeps a record of what was sent, what came back and who
approved it. FrontLit deletes the inputs and results after 30 days.

Outside chats [inside your product](/docs/developers/in-app-support), nothing
proves who the customer is. Check before you change anything on their account.

## When an action doesn't work

- **Failed**: the other system refused it or couldn't be reached. Correct the
  inputs if needed and choose **Try again**.
- **Check if it worked**: the request was sent, but no answer came back. Look in
  the other system before you choose **Try again**, or it could happen twice.
  FrontLit never repeats an action by itself.

If the server changes a tool or has to be reconnected, AI stops using it. See
[When a lookup is paused](/docs/teams/lookups#when-a-lookup-is-paused).
