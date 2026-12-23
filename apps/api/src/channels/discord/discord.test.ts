import { beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordAPIError, RateLimitError, type REST } from "@discordjs/rest";
import { ChannelType, type GatewayDispatchPayload } from "discord-api-types/v10";
import { makeTestDb, seedTeam, truncateAll, type TestDb } from "../../test/db";

vi.mock("../../db/client", async () => ({ db: await makeTestDb() }));

import { db as testDb } from "../../db/client";
import { channelConnections, ticketMessages } from "../../db/schema";
import { getTicketByTicketId, ticketMessageText } from "../../tickets/queries";
import {
  publicMessagesOf,
  replyBlockedReason,
  toPublicTicket,
} from "../../tickets/public";
import {
  changeChannel,
  disconnectChannel,
  finishDiscordInstall,
  startDiscordInstall,
} from "../access";
import { ChannelSendError, channelAdapters } from "../adapter";
import { connectServer, getTeamChannel } from "../connections";
import { createDiscordAdapter } from "./adapter";
import { createDiscordEvents } from "./gateway";

const db = testDb as unknown as TestDb;
const BOT = "900";
const BOT_ROLE = "901";
const GUILD = "100";
const HELP = "200";
const FORUM = "201";
const owner = { isOwner: true, permissions: [] };

const channels: Record<string, object> = {
  [HELP]: { type: ChannelType.GuildText, name: "help" },
  [FORUM]: { type: ChannelType.GuildForum, name: "questions" },
  "202": { type: ChannelType.GuildText, name: "general" },
  "300": {
    type: ChannelType.PublicThread,
    name: "How do refunds work?",
    parent_id: FORUM,
  },
  "400": { type: ChannelType.PublicThread, name: "help thread", parent_id: HELP },
};
const rest = { get: vi.fn(), post: vi.fn(), delete: vi.fn() };
const asRest = rest as unknown as REST;

const apiError = (status: number, code: number, message = "Nope") =>
  new DiscordAPIError({ message, code }, code, status, "POST", "url", {});

let teamId: string;
let accountId: string;
let connection: typeof channelConnections.$inferSelect;
let onEvent: ReturnType<typeof createDiscordEvents>;
let nextId = 1000;

type Overrides = Record<string, unknown> & { from?: string; roles?: string[] };

function say(channel: string, content: string, overrides: Overrides = {}) {
  const { from = "u1", roles = [], ...rest } = overrides;
  return onEvent({
    t: "MESSAGE_CREATE",
    d: {
      id: String(nextId++),
      type: 0,
      channel_id: channel,
      guild_id: GUILD,
      author: { id: from, username: `user-${from}`, global_name: null },
      member: { nick: null, roles },
      content,
      mentions: content.includes(`<@${BOT}>`) ? [{ id: BOT, username: "bot" }] : [],
      mention_roles: [],
      attachments: [],
      ...rest,
    },
  } as unknown as GatewayDispatchPayload);
}

const guildEvent = (t: string, d: object) =>
  onEvent({ t, d } as unknown as GatewayDispatchPayload);

const allTickets = () => db.query.tickets.findMany();
const thread = async () =>
  (await db.query.ticketMessages.findMany({ orderBy: ticketMessages.createdAt })).map(
    (row) => [row.author, row.externalAuthorName, ticketMessageText(row.content)],
  );
const status = async () => (await db.query.channelConnections.findFirst())?.status;

beforeEach(async () => {
  vi.stubEnv("DISCORD_BOT_TOKEN", "token");
  vi.stubEnv("DISCORD_CLIENT_ID", BOT);
  vi.stubEnv("DISCORD_CLIENT_SECRET", "secret");
  vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
  await truncateAll(db);
  const seeded = await seedTeam(db);
  teamId = seeded.team.id;
  accountId = seeded.account.id;
  connection = (await connectServer({
    teamId,
    channel: "discord",
    externalId: GUILD,
    name: "Acme",
  }))!;
  await db.update(channelConnections).set({
    config: {
      channels: [
        { id: HELP, name: "help" },
        { id: FORUM, name: "questions" },
      ],
      staffRoleIds: ["staff"],
    },
  });
  rest.get.mockReset().mockImplementation(async (path: string) => {
    const channel = channels[path.split("/").pop()!];
    if (!channel) throw apiError(404, 10003);
    return channel;
  });
  rest.post.mockReset();
  rest.delete.mockReset().mockResolvedValue(undefined);
  channelAdapters.discord = createDiscordAdapter(asRest, BOT);
  onEvent = createDiscordEvents(asRest, BOT);
});

describe("receiving", () => {
  it("starts a conversation for a mention in a chosen text channel", async () => {
    await say(HELP, `<@${BOT}> how do I export?`, { id: "555" });
    const [ticket] = await allTickets();
    expect(ticket).toMatchObject({
      subject: "how do I export?",
      externalConversationId: "555",
      externalChannelId: HELP,
      externalUrl: `https://discord.com/channels/${GUILD}/555`,
      audience: "public",
      requesterName: "user-u1",
    });
    expect((await toPublicTicket(ticket)).thread).toEqual({
      connectionId: connection.connectionId,
      status: "active",
      server: "Acme",
      channel: "help",
      url: ticket.externalUrl,
      audience: "public",
    });
  });

  it("takes a mention of the bot's own role as one of the bot", async () => {
    await guildEvent("GUILD_CREATE", {
      id: GUILD,
      roles: [{ id: BOT_ROLE, tags: { bot_id: BOT } }],
    });
    await say(HELP, `<@&${BOT_ROLE}> hello`, { mention_roles: [BOT_ROLE] });
    expect(await thread()).toEqual([["requester", "user-u1", "hello"]]);
  });

  it("ignores talk without a mention, other channels, bots and notices", async () => {
    await say(HELP, "just chatting");
    await say("202", `<@${BOT}> hi`);
    await say(HELP, `<@${BOT}> hi`, {
      author: { id: "b", username: "other", bot: true },
    });
    await say(HELP, `<@${BOT}> hi`, { webhook_id: "1" });
    await say("300", "", { type: 4 });
    await say("999", `<@${BOT}> a channel the bot can't see`);
    expect(await allTickets()).toEqual([]);
  });

  it("starts a conversation for a forum post, with its title", async () => {
    await say("300", "I was charged twice.", { id: "300" });
    await say("300", "Any news?");
    expect(await allTickets()).toHaveLength(1);
    expect((await allTickets())[0].subject).toBe("How do refunds work?");
    expect((await thread()).map(([, , text]) => text)).toEqual([
      "How do refunds work?\n\nI was charged twice.",
      "Any news?",
    ]);
  });

  it("keeps messages sent at once in order, in one ticket", async () => {
    const texts = ["one", "two", "three", "four"];
    await Promise.all([
      say("300", "first", { id: "300" }),
      ...texts.map((text) => say("300", text)),
    ]);
    expect(await allTickets()).toHaveLength(1);
    expect((await thread()).slice(1).map(([, , text]) => text)).toEqual(texts);
  });

  it("shows names, emoji and files instead of Discord's codes", async () => {
    await say(HELP, `<@${BOT}> ask <@77> <:party:123>`, {
      mentions: [
        { id: BOT, username: "bot" },
        { id: "77", username: "ana", global_name: "Ana $& B" },
      ],
      attachments: [{ filename: "error.png" }],
      member: { nick: "Nick", roles: [] },
    });
    expect(await thread()).toEqual([
      ["requester", "Nick", "ask @Ana $& B :party:\n[File: error.png]"],
    ]);
  });

  it("includes the message that a mention replies to", async () => {
    await say(HELP, `<@${BOT}> can you answer?`, {
      type: 19,
      referenced_message: {
        id: "50",
        content: "Where are invoices?",
        mentions: [],
        attachments: [],
      },
    });
    expect((await thread())[0][2]).toBe("> Where are invoices?\n\ncan you answer?");
  });

  it("lets someone with a teammate role take a thread over", async () => {
    await say("300", "Help", { id: "300" });
    await say("300", "I'll look into it", { from: "u2", roles: ["staff"] });
    expect((await thread())[1]).toEqual(["agent", "user-u2", "I'll look into it"]);
    expect((await allTickets())[0].aiState).toBe("taken_over");
  });

  it("follows the bot being removed and added back", async () => {
    await guildEvent("GUILD_DELETE", { id: GUILD, unavailable: true });
    expect(await status()).toBe("active");
    await guildEvent("GUILD_DELETE", { id: GUILD });
    expect(await status()).toBe("error");
    await guildEvent("GUILD_CREATE", { id: GUILD, roles: [] });
    expect(await status()).toBe("active");
    await guildEvent("READY", { guilds: [{ id: "other" }] });
    expect(await status()).toBe("error");
  });
});

describe("sending", () => {
  const send = (text = "Hi @everyone") =>
    channelAdapters.discord!.send({
      connection,
      channelId: HELP,
      conversationId: "555",
      subject: "How do I export?",
      text,
      nonce: "job:0",
    });

  it("opens the thread when it posts the first reply", async () => {
    rest.post
      .mockRejectedValueOnce(apiError(404, 10003, "Unknown Channel"))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ id: "m1" });
    expect(await send()).toEqual({ externalMessageId: "m1" });
    expect(rest.post.mock.calls.map(([path]) => path)).toEqual([
      "/channels/555/messages",
      `/channels/${HELP}/messages/555/threads`,
      "/channels/555/messages",
    ]);
    expect(rest.post.mock.calls[1][1]).toEqual({ body: { name: "How do I export?" } });
    expect(rest.post.mock.calls[2][1].body).toMatchObject({
      content: "Hi @everyone",
      allowed_mentions: { parse: [] },
      enforce_nonce: true,
      nonce: expect.stringMatching(/^.{25}$/),
    });
  });

  it("opens the thread to show typing in it", async () => {
    rest.post.mockRejectedValueOnce(apiError(404, 10003)).mockResolvedValue({});
    await channelAdapters.discord!.showTyping({
      channelId: HELP,
      conversationId: "555",
      subject: "How do I export?",
    });
    expect(rest.post.mock.calls.map(([path]) => path)).toEqual([
      "/channels/555/typing",
      `/channels/${HELP}/messages/555/threads`,
      "/channels/555/typing",
    ]);
  });

  it("uses a thread that someone else opened", async () => {
    rest.post
      .mockRejectedValueOnce(apiError(404, 10003))
      .mockRejectedValueOnce(apiError(400, 160004))
      .mockResolvedValueOnce({ id: "m1" });
    expect(await send()).toEqual({ externalMessageId: "m1" });
  });

  it.each([
    ["the bot was removed", apiError(403, 50001), apiError(404, 10004), "access_lost"],
    ["it may not post in the channel", apiError(403, 50013), null, "rejected"],
    ["the thread is locked", apiError(400, 50083), null, "rejected"],
    ["our own token is wrong", apiError(401, 0), null, "retry"],
    ["Discord is down", new Error("socket hang up"), null, "retry"],
  ])("when %s", async (_name, error, guildError, kind) => {
    rest.post.mockRejectedValue(error);
    rest.get.mockImplementation(async () => {
      if (guildError) throw guildError;
      return {};
    });
    await expect(send()).rejects.toMatchObject({ kind });
  });

  it("waits as long as Discord asks", async () => {
    rest.post.mockRejectedValue(
      new RateLimitError({ retryAfter: 7000 } as ConstructorParameters<
        typeof RateLimitError
      >[0]),
    );
    const error = await send().catch((e) => e);
    expect(error).toBeInstanceOf(ChannelSendError);
    expect(error).toMatchObject({ kind: "retry", retryAfterMs: 7000 });
  });
});

describe("settings", () => {
  const VIEW = 1024n;
  const ALL = 1024n | 2048n | 65536n | (1n << 35n) | (1n << 38n);

  function mockServer() {
    rest.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/channels"))
        return [
          { id: "g", type: ChannelType.GuildCategory, name: "Support", position: 1 },
          { id: "v", type: ChannelType.GuildVoice, name: "voice", position: 0 },
          {
            id: HELP,
            type: ChannelType.GuildText,
            name: "help-renamed",
            parent_id: "g",
            position: 1,
          },
          {
            id: "secret",
            type: ChannelType.GuildText,
            name: "secret",
            position: 0,
            permission_overwrites: [
              { id: GUILD, type: 0, allow: "0", deny: String(VIEW) },
            ],
          },
          {
            id: "invited",
            type: ChannelType.GuildForum,
            name: "invited",
            position: 1,
            permission_overwrites: [
              { id: GUILD, type: 0, allow: "0", deny: String(VIEW) },
              { id: BOT, type: 1, allow: String(VIEW), deny: "0" },
            ],
          },
        ];
      if (path.endsWith("/roles"))
        return [
          { id: GUILD, name: "@everyone", permissions: "0", position: 0 },
          { id: BOT_ROLE, name: "bot", permissions: String(ALL), managed: true },
          { id: "staff", name: "Staff", permissions: "0", position: 2 },
        ];
      return { roles: [BOT_ROLE] };
    });
  }

  it("lists channels in Discord's order, with what the bot can't do there", async () => {
    mockServer();
    const options = await channelAdapters.discord!.options(connection);
    expect(options).toEqual({
      channels: [
        expect.objectContaining({ id: "secret", missingPermissions: ["View Channel"] }),
        expect.objectContaining({
          id: "invited",
          kind: "forum",
          missingPermissions: [],
        }),
        expect.objectContaining({ id: HELP, group: "Support", missingPermissions: [] }),
      ],
      roles: [{ id: "staff", name: "Staff" }],
    });
  });

  it("saves only channels of that server, and refuses them for email", async () => {
    mockServer();
    const result = await changeChannel(teamId, owner, connection.connectionId, {
      listensInIds: [HELP, "elsewhere"],
      staffRoleIds: ["staff"],
      status: "paused",
    });
    expect(result).toMatchObject({
      connection: {
        listensIn: [{ id: HELP, name: "help-renamed" }],
        staffRoleIds: ["staff"],
        status: "paused",
      },
    });
    const email = await getTeamChannel(teamId, "email");
    expect(
      await changeChannel(teamId, owner, email.connectionId, { status: "paused" }),
    ).toMatchObject({ status: 400 });
  });

  it("stops replies once disconnected, and brings everything back", async () => {
    await say("300", "Help", { id: "300" });
    const [ticket] = await allTickets();
    expect(await replyBlockedReason(ticket)).toBeNull();
    expect(await disconnectChannel(teamId, owner, connection.connectionId)).toEqual({
      ok: true,
    });
    expect(rest.delete).toHaveBeenCalledWith(`/users/@me/guilds/${GUILD}`);
    expect(await replyBlockedReason(ticket)).toMatch(/isn't connected/);
    expect(
      await changeChannel(teamId, owner, connection.connectionId, { status: "active" }),
    ).toMatchObject({ status: 404 });

    const again = await connectServer({
      teamId,
      channel: "discord",
      externalId: GUILD,
      name: "Acme 2",
    });
    expect(again).toMatchObject({
      id: connection.id,
      status: "active",
      name: "Acme 2",
    });
    const messages = await publicMessagesOf(
      (await getTicketByTicketId(teamId, ticket.ticketId))!,
    );
    expect(messages[0].message).toMatchObject({
      externalAuthorName: "user-u1",
      delivery: null,
    });
  });

  it("connects a server only for the person who asked, and only once", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) =>
      Response.json({ guild: { id: GUILD, name: "Acme" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const other = await seedTeam(db);
      const stateOf = (team: string, account: string) => {
        const started = startDiscordInstall(team, account);
        if (!("url" in started)) throw new Error("no url");
        return new URL(started.url).searchParams.get("state")!;
      };
      const state = stateOf(teamId, accountId);
      const code = "c";
      for (const wrong of [`${state}x`, "junk", stateOf(teamId, other.account.id)])
        expect(
          await finishDiscordInstall(teamId, accountId, { code, state: wrong }),
        ).toMatchObject({ status: 400 });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(
        await finishDiscordInstall(teamId, accountId, { code, state }),
      ).toMatchObject({ connection: { connectionId: connection.connectionId } });
      expect(
        await finishDiscordInstall(other.team.id, other.account.id, {
          code,
          state: stateOf(other.team.id, other.account.id),
        }),
      ).toMatchObject({ status: 409 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
