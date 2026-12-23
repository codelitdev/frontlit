---
title: Let AI take actions
description: Let AI make changes in your other systems, such as opening an issue, with a teammate's approval or on its own.
nav_order: 40
---

Customers often write because something has to be done: report a bug, book a
call, extend a trial. AI can prepare that in a system you connect through MCP.
A teammate checks it and approves it with one click.

Nothing happens in the other system until someone approves it, unless you
[let AI do that action on its own](#let-ai-act-without-approval).

## Add an action

1. [Connect the server](/docs/teams/lookups#connect-a-server), if you haven't yet.
2. Open **Settings → Channels** and choose a channel, such as **Web chat**.
3. Under **Actions**, choose **Add an action**, then a tool.
4. Under **When should AI use this?**, say what a customer asks for or describes
   when this is the right step: "When someone reports a bug that the docs don't
   explain."
5. Under **Does a teammate approve it first?**, keep **Always**, or see
   [Let AI act without approval](#let-ai-act-without-approval).
6. Say where each input comes from. See [Inputs](/docs/teams/lookups#inputs).
7. Choose **Save action**.

If a tool only reads, add it as a [lookup](/docs/teams/lookups) instead. Then AI
may be able to run it without waiting for your team. If something must happen
every time, such as saving each new lead, add an
[automation](/docs/teams/automations).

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

## Let AI act without approval

For an action that does little harm when it's wrong, such as opening an issue,
you can skip the approval. AI then does it during the conversation and tells the
customer. Under **Does a teammate approve it first?**, choose:

| Choice | AI does it alone for |
| --- | --- |
| **Always** | Nobody. A teammate approves every one |
| **Not for customers signed in to your product** | Customers in chats [inside your product](/docs/developers/in-app-support). At least one input has to come from the customer's email, user ID or account ID, so AI can only change their record |
| **Never** | Anyone who writes to you, in every conversation of that channel |

Choose **Never** with care. Anyone can type any name or email in a public chat,
and can talk AI into an action you didn't expect. Keep approval for anything that
costs money, deletes something or changes an account.

A teammate still has to approve an action when:

- the conversation has a file, because text in a file can mislead AI;
- one message asks for the same action twice with different details, or for more
  than two actions;
- AI already did 30 actions in that channel within an hour.

If an action doesn't work, AI hands the conversation to your team. Actions that
AI did alone are in the conversation too, with what was sent and what came back.

Actions can't send files that a customer uploaded.

## When an action doesn't work

- **Failed**: the other system refused it or couldn't be reached. Correct the
  inputs if needed and choose **Try again**.
- **Check if it worked**: the request was sent, but no answer came back. Look in
  the other system before you choose **Try again**, or it could happen twice.
  FrontLit never repeats an action by itself.

If the server changes a tool or has to be reconnected, AI stops using it. See
[When a lookup is paused](/docs/teams/lookups#when-a-lookup-is-paused).
