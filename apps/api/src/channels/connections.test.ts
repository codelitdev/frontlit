import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
const { invalidateSiteCache } = vi.hoisted(() => ({
  invalidateSiteCache: vi.fn(async () => undefined),
}));
vi.mock("../services/site-cache", () => ({
  invalidateSiteCache,
  siteTags: { shell: (teamId: string) => `shell:${teamId}` },
}));

import { db as testDb } from "../db/client";
import { docSections } from "../db/schema";
import { createDocument, publishDocument, updateDocument } from "../documents/queries";
import { changeChannel, readChannels } from "./access";
import {
  ChannelSettingsError,
  getTeamChannel,
  listTeamChannels,
  normalizeTopics,
  updateChannelConnection,
  validateTurnCap,
} from "./connections";

describe("channel connections", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;

  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
    invalidateSiteCache.mockClear();
  });

  it("creates Web and Email once, with auto-reply off", async () => {
    const [first, second] = await Promise.all([
      listTeamChannels(teamId),
      listTeamChannels(teamId),
    ]);
    expect(first.map((c) => c.channel)).toEqual(["web", "email"]);
    expect(second.map((c) => c.id)).toEqual(first.map((c) => c.id));
    expect(first[0]).toMatchObject({
      autoReply: false,
      escalateOnVisitorRequest: true,
      escalateTopics: [],
      contentScope: null,
    });
    expect(first[0].connectionId).toMatch(/^chn_/);
  });

  it("refreshes the public widget when the chat's auto-reply changes", async () => {
    const [web, email] = await listTeamChannels(teamId);
    await updateChannelConnection(web, { autoReply: true });
    expect(invalidateSiteCache).toHaveBeenCalledTimes(1);

    invalidateSiteCache.mockClear();
    await updateChannelConnection(web, { escalateWhenUnsure: false });
    await updateChannelConnection(email, { autoReply: true });
    expect(invalidateSiteCache).not.toHaveBeenCalled();
  });

  it("patches only supplied fields of one connection", async () => {
    const email = await getTeamChannel(teamId, "email");
    await updateChannelConnection(email, {
      autoReply: true,
      escalateTopics: ["Refund", "refund", "  Cancel "],
    });
    const updated = await updateChannelConnection(email, { escalateWhenUnsure: false });
    expect(updated.escalateTopics).toEqual(["refund", "cancel"]);
    expect(updated.escalateWhenUnsure).toBe(false);
    expect(updated.autoReply).toBe(true);
    expect((await getTeamChannel(teamId, "web")).autoReply).toBe(false);
  });

  it("validates topics and turn cap", () => {
    expect(() => normalizeTopics([""])).toThrow(ChannelSettingsError);
    expect(() => validateTurnCap(0)).toThrow(ChannelSettingsError);
    expect(validateTurnCap(null)).toBeNull();
    expect(validateTurnCap(3)).toBe(3);
  });

  it("rejects unknown docs sections but keeps ones deleted since", async () => {
    const [section] = await db
      .insert(docSections)
      .values({ teamId, name: "Legacy", slug: "legacy", order: 0 })
      .returning();
    const web = await getTeamChannel(teamId, "web");
    const scope = { unsectionedDocs: false, kinds: [] };
    await expect(
      updateChannelConnection(web, {
        contentScope: { ...scope, docSectionIds: ["sec_typo"] },
      }),
    ).rejects.toThrow(/sec_typo/);

    const chosen = { ...scope, docSectionIds: [section.sectionId] };
    const saved = await updateChannelConnection(web, { contentScope: chosen });
    expect(saved.contentScope).toEqual(chosen);

    await db.delete(docSections);
    const kept = await updateChannelConnection(saved, { contentScope: chosen });
    expect(kept.contentScope).toEqual(chosen);
    const all = await updateChannelConnection(kept, { contentScope: null });
    expect(all.contentScope).toBeNull();
  });

  it("offers a deleted section until its removal is published", async () => {
    const [section] = await db
      .insert(docSections)
      .values({ teamId, name: "Legacy", slug: "legacy", order: 0 })
      .returning();
    const doc = await createDocument("doc", {
      teamId,
      title: "Guide",
      meta: { sectionId: section.sectionId },
    });
    await updateDocument("doc", teamId, doc.documentId, {
      expectedDraftVersion: 1,
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
      },
    });
    await publishDocument("doc", teamId, doc.documentId, 2);
    await db.delete(docSections);
    const { docSections: offered } = await readChannels(teamId, {
      isOwner: true,
      permissions: [],
    });
    expect(offered).toEqual([{ sectionId: section.sectionId, name: "Legacy" }]);
  });

  it("limits members to the channels they have permission for", async () => {
    const [web, email] = await listTeamChannels(teamId);
    const actor = { isOwner: false, permissions: ["helpdesk:read"] };
    const read = await readChannels(teamId, actor);
    expect(read.items.map((c) => c.channel)).toEqual(["email"]);

    const patch = { escalateWhenUnsure: false };
    expect(await changeChannel(teamId, actor, web.connectionId, patch)).toMatchObject({
      status: 404,
    });
    expect(await changeChannel(teamId, actor, email.connectionId, patch)).toMatchObject(
      {
        status: 403,
      },
    );
    expect(
      await changeChannel(
        teamId,
        { isOwner: false, permissions: ["helpdesk:read", "helpdesk:write"] },
        email.connectionId,
        patch,
      ),
    ).toMatchObject({ connection: { escalateWhenUnsure: false } });
  });

  it("limits a team owner's OAuth app to its granted scopes", async () => {
    const read = await readChannels(teamId, {
      isOwner: true,
      permissions: [],
      scopes: ["chatbot:read"],
    });
    expect(read.items.map((c) => c.channel)).toEqual(["web"]);
  });

  it("needs AI for auto-reply, and hides other teams' channels", async () => {
    const owner = { isOwner: true, permissions: [] };
    const web = await getTeamChannel(teamId, "web");
    expect(
      await changeChannel(teamId, owner, web.connectionId, { autoReply: true }),
    ).toMatchObject({ status: 409, error: "ai_required" });
    const other = await seedTeam(db);
    expect(
      await changeChannel(other.team.id, owner, web.connectionId, {
        escalateWhenUnsure: false,
      }),
    ).toMatchObject({ status: 404 });
  });
});
