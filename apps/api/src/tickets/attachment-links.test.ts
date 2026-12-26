import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({
  db: await makeTestDb(),
  sqlTransactionsEnabled: false,
}));
vi.mock("../media/service", () => ({
  getMediaUploadSignature: vi.fn(),
  getMedia: vi.fn(),
  sealMedia: vi.fn(),
}));

import { db as testDb } from "../db/client";
import { teams, ticketAttachments } from "../db/schema";
import { eq } from "drizzle-orm";
import { getMedia, type MediaLitMedia } from "../media/service";
import publicRoutes from "../public/routes";
import { attachmentUploadGroup, linkNeedsRenewal } from "./attachment-links";
import { attachmentsByMessage } from "./attachments";
import { createTicket } from "./queries";

const db = testDb as unknown as TestDb;
const MINUTE = 60_000;

/** A signed link that expires this many minutes from now. */
const signed = (file: string, minutes: number) =>
  `https://media.example/p/${file}?Expires=${Math.floor(Date.now() / 1000) + minutes * 60}&Signature=s&Key-Pair-Id=k`;

let teamId: string;
let fileCount = 0;

const media = (mediaId: string, over: Partial<MediaLitMedia> = {}): MediaLitMedia => ({
  mediaId,
  originalFileName: "shot.png",
  mimeType: "image/png",
  size: 10,
  access: "private",
  file: signed(`${mediaId}/fresh`, 60),
  thumbnail: `https://media.example/${mediaId}/thumb.webp`,
  group: attachmentUploadGroup(teamId),
  ...over,
});

async function ticketWithFiles(count = 1, savedLinkMinutes = -5) {
  const created = await createTicket({
    teamId,
    subject: "Chat",
    message: "see this",
    requesterEmail: null,
    source: "chatbot",
    scheduleAi: false,
  });
  const files = await db
    .insert(ticketAttachments)
    .values(
      Array.from({ length: count }, () => {
        const mediaLitId = `ml_${++fileCount}`;
        return {
          teamId,
          ticketId: created.ticket.id,
          messageId: created.firstMessage.id,
          mediaLitId,
          url: signed(`${mediaLitId}/saved`, savedLinkMinutes),
          fileName: "shot.png",
          mimeType: "image/png",
          size: 10,
        };
      }),
    )
    .returning();
  const read = async () =>
    (await attachmentsByMessage(created.ticket.id)).get(created.firstMessage.id) ?? [];
  return { ...created, files, read };
}

beforeEach(async () => {
  teamId = (await seedTeam(db)).team.id;
  vi.mocked(getMedia)
    .mockReset()
    .mockImplementation(async (id) => media(id));
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("linkNeedsRenewal", () => {
  it("reads both kinds of signed link and leaves unsigned links alone", () => {
    const now = Date.UTC(2026, 11, 26, 10, 0, 0);
    const s3 = (at: string, seconds: number) =>
      `https://s3.example/f?X-Amz-Date=${at}&X-Amz-Expires=${seconds}&X-Amz-Signature=s`;
    expect(linkNeedsRenewal(signed("f", 60))).toBe(false);
    expect(linkNeedsRenewal(signed("f", 10))).toBe(true);
    expect(linkNeedsRenewal(s3("20261226T095800Z", 900), now)).toBe(false);
    expect(linkNeedsRenewal(s3("20261226T094900Z", 900), now)).toBe(true);
    expect(linkNeedsRenewal("https://s3.example/f?Signature=s", now)).toBe(true);
    expect(linkNeedsRenewal("https://media.example/f.png", now)).toBe(false);
    expect(linkNeedsRenewal("", now)).toBe(false);
  });
});

describe("chat file links", () => {
  it("replaces an expired link and leaves the saved one in the database", async () => {
    const { files, read } = await ticketWithFiles();
    const [file] = await read();
    expect(file.url).toContain("/fresh?");
    expect(file.thumbnailUrl).toContain("thumb.webp");
    const row = await db.query.ticketAttachments.findFirst({
      where: eq(ticketAttachments.id, files[0].id),
    });
    expect(row?.url).toBe(files[0].url);
  });

  it("doesn't ask MediaLit while the saved link works", async () => {
    const { files, read } = await ticketWithFiles(1, 50);
    expect((await read())[0].url).toBe(files[0].url);
    expect(getMedia).not.toHaveBeenCalled();
  });

  it("reuses a fresh link until it is near expiry", async () => {
    const { read } = await ticketWithFiles();
    const [[first], [second]] = await Promise.all([read(), read()]);
    expect(second.url).toBe(first.url);
    vi.setSystemTime(Date.now() + 35 * MINUTE);
    expect((await read())[0].url).toBe(first.url);
    expect(getMedia).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 10 * MINUTE);
    expect((await read())[0].url).not.toBe(first.url);
    expect(getMedia).toHaveBeenCalledTimes(2);
  });

  it("returns the saved link when renewal fails, and waits before retrying", async () => {
    vi.mocked(getMedia).mockRejectedValue(new Error("MediaLit request failed (429)."));
    const { files, read } = await ticketWithFiles();
    expect((await read())[0].url).toBe(files[0].url);
    await read();
    expect(getMedia).toHaveBeenCalledTimes(1);

    vi.mocked(getMedia).mockImplementation(async (id) => media(id));
    vi.setSystemTime(Date.now() + MINUTE);
    expect((await read())[0].url).toContain("/fresh?");
  });

  it("stops waiting for a slow MediaLit, and has the link for the next read", async () => {
    let answer = () => {};
    vi.mocked(getMedia).mockImplementation(
      (id) => new Promise((resolve) => (answer = () => resolve(media(id)))),
    );
    const { files, read } = await ticketWithFiles();
    expect((await read())[0].url).toBe(files[0].url);
    answer();
    expect((await read())[0].url).toContain("/fresh?");
    expect(getMedia).toHaveBeenCalledTimes(1);
  });

  it("renews at most 8 files at once", async () => {
    let running = 0;
    let most = 0;
    vi.mocked(getMedia).mockImplementation(async (id) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return media(id);
    });
    const { read } = await ticketWithFiles(20);
    expect((await read()).every((file) => file.url.includes("/fresh?"))).toBe(true);
    expect(most).toBe(8);
  });

  it("doesn't take a link to a file outside the team's chats", async () => {
    vi.mocked(getMedia).mockImplementation(async (id) =>
      media(id, { group: attachmentUploadGroup("another-team") }),
    );
    const { files, read } = await ticketWithFiles();
    expect((await read())[0].url).toBe(files[0].url);
  });
});

describe("chat file links over HTTP", () => {
  it("renews them only for a visitor with the ticket's token", async () => {
    const mine = await ticketWithFiles();
    const other = await ticketWithFiles();
    const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
    const app = express().use(express.json()).use(publicRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/public/${team!.teamId}`;
    const thread = (token: string) =>
      fetch(`${base}/tickets/${mine.ticket.ticketId}/messages?token=${token}`);
    try {
      expect((await thread(other.token)).status).toBe(401);
      expect(getMedia).not.toHaveBeenCalled();

      const response = await thread(mine.token);
      expect(response.status).toBe(200);
      const body = (await response.json()) as any;
      expect(body.messages[0].attachments[0].url).toContain("/fresh?");
      expect(getMedia).toHaveBeenCalledTimes(1);
      expect(getMedia).toHaveBeenCalledWith(mine.files[0].mediaLitId);

      // The ID of another conversation's file can't be added to this one.
      const copied = await fetch(`${base}/chat/attachments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          conversationId: mine.ticket.ticketId,
          conversationToken: mine.token,
          mediaLitId: other.files[0].mediaLitId,
          fileName: "shot.png",
          mimeType: "image/png",
          size: 10,
        }),
      });
      expect(copied.status).toBe(400);
      expect(await copied.text()).not.toContain("media.example");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
