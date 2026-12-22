import { describe, expect, it } from "vitest";
import type { Channels, Ticket } from "./api";
import { aiReplyChannels, needsTeamReply, ticketQueue } from "./inbox-queue";

const ticket = (patch: Partial<Ticket> = {}) =>
  ({ status: "open", channel: "web", aiState: "idle", ...patch }) as Ticket;
const channels = (aiConfigured: boolean, on: string[]) =>
  ({
    aiConfigured,
    items: ["web", "email"].map((channel) => ({
      channel,
      autoReply: on.includes(channel),
    })),
  }) as unknown as Channels;

describe("inbox queues", () => {
  it("counts every open conversation when AI is off", () => {
    const none = aiReplyChannels(channels(false, ["web"]));
    expect(ticketQueue(ticket(), none)).toBe("open");
    expect(needsTeamReply(ticket(), none)).toBe(true);
    expect(needsTeamReply(ticket({ status: "pending" }), none)).toBe(false);
    expect(needsTeamReply(ticket({ status: "closed" }), none)).toBe(false);
  });

  it("counts a chat the AI handles only once it reaches a person", () => {
    const web = aiReplyChannels(channels(true, ["web"]));
    expect(needsTeamReply(ticket(), web)).toBe(false);
    expect(needsTeamReply(ticket({ aiState: "escalated" }), web)).toBe(true);
    expect(needsTeamReply(ticket({ aiState: "taken_over" }), web)).toBe(true);
  });

  it("leaves channels without AI replies to the team", () => {
    const email = aiReplyChannels(channels(true, ["email"]));
    expect(ticketQueue(ticket(), email)).toBe("people");
    expect(needsTeamReply(ticket(), email)).toBe(true);
    expect(ticketQueue(ticket({ channel: "email" }), email)).toBe("ai");
  });
});
