import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb(), pool: {} }));
vi.mock("../search/search", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../search/search")>()),
  searchContent: vi.fn(async () => [
    {
      documentId: "doc_1",
      slug: "upload-limits",
      title: "Upload limits",
      heading: null,
      anchor: null,
      content: "Images can be at most 8 MB.",
      similarity: 1,
      kind: "doc",
      url: "https://first.example.com/docs/upload-limits",
      publicationId: "pub_1",
      policyEpoch: 0,
      revisionId: "rev_1",
      evidenceId: "rev_1:0",
    },
  ]),
}));

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { db as appDb } from "../db/client";
import { buildMcpServer } from "./server";
import { pages } from "../db/schema";
import { eq } from "drizzle-orm";

const db = appDb as unknown as TestDb;
const closeables: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.allSettled(closeables.splice(0).map((item) => item.close()));
});

// Handler-level tests bypass SDK output validation; these calls go through the
// actual MCP SDK so a projection that drifts from its declared output schema
// fails here instead of turning successful writes into protocol errors.
describe("typed content tools through the MCP SDK", () => {
  async function connect() {
    const { team } = await seedTeam(db);
    const authInfo: AuthInfo = {
      token: "key-test",
      clientId: "api-key:key-test",
      scopes: [],
      extra: { authKind: "api_key", teamId: team.id, account: null },
    };
    const handler = createMcpHandler(() => buildMcpServer(), { legacy: "stateless" });
    const client = new Client({ name: "content-output", version: "1" });
    closeables.push(client, handler);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://frontlit.test/mcp"), {
        fetch: (input, init) =>
          handler.fetch(new Request(input as any, init), { authInfo }),
      }),
    );
    return client;
  }

  it("searches documentation with schema-valid output", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "search_documentation",
      arguments: { q: "upload size" },
    });
    expect(result.isError).not.toBe(true);
    const [item] = (result.structuredContent as any).items;
    expect(item).toMatchObject({
      slug: "upload-limits",
      url: "https://first.example.com/docs/upload-limits",
    });
    expect(item).not.toHaveProperty("evidenceId");
    expect(item).not.toHaveProperty("publicationId");
  });

  it.each(["article", "documentation_page", "product_update"])(
    "creates, updates and reads a %s with schema-valid output",
    async (label) => {
      const client = await connect();
      const created = await client.callTool({
        name: `create_${label}`,
        arguments: { title: "Example" },
      });
      expect(created.isError).not.toBe(true);
      const documentId = (created.structuredContent as any).documentId;
      expect(created.structuredContent).not.toHaveProperty("authorAccountId");
      const updated = await client.callTool({
        name: `update_${label}`,
        arguments: {
          documentId,
          title: "Updated",
          ...(label === "documentation_page" ? { expectedDraftVersion: 1 } : {}),
        },
      });
      expect(updated.isError).not.toBe(true);
      expect(updated.structuredContent).toMatchObject({ draftTitle: "Updated" });
      const read = await client.callTool({
        name: `get_${label}`,
        arguments: { documentId },
      });
      expect(read.isError).not.toBe(true);
      expect(read.structuredContent).not.toHaveProperty("authorAccountId");
      const listed = await client.callTool({ name: `list_${label}s`, arguments: {} });
      expect(listed.isError).not.toBe(true);
      expect(listed.structuredContent).toMatchObject({ total: 1 });
    },
  );

  it.each(["article", "product_update"])(
    "changes a %s slug independently of its title and rejects a taken slug",
    async (label) => {
      const client = await connect();
      const first = await client.callTool({
        name: `create_${label}`,
        arguments: { title: "A very long original title" },
      });
      const second = await client.callTool({
        name: `create_${label}`,
        arguments: { title: "Other" },
      });
      const documentId = (first.structuredContent as any).documentId;

      const updated = await client.callTool({
        name: `update_${label}`,
        arguments: { documentId, title: "Short", slug: "Short Slug" },
      });
      expect(updated.isError, JSON.stringify(updated.content)).not.toBe(true);
      expect(updated.structuredContent).toMatchObject({
        draftTitle: "Short",
        slug: "short-slug",
      });

      const conflict = await client.callTool({
        name: `update_${label}`,
        arguments: { documentId, slug: (second.structuredContent as any).slug },
      });
      expect(conflict.isError).toBe(true);
      expect(JSON.stringify(conflict.content)).toContain("already in use");
    },
  );

  async function call(
    client: Client,
    name: string,
    args: Record<string, unknown> = {},
  ) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    return {
      text: (result.content as any[])[0].text as string,
      data: result.structuredContent as any,
    };
  }

  it("lists pages as small summaries with status, in pages of results", async () => {
    const client = await connect();
    const big = "x".repeat(200_000);
    const ids: string[] = [];
    for (const name of ["Live", "Edited", "Unpublished"]) {
      const { data } = await call(client, "create_page", { name });
      ids.push(data.pageId);
      await call(client, "update_page", {
        pageId: data.pageId,
        robotsAllowed: name !== "Unpublished",
        layout: [
          {
            name: "embed",
            settings: { contentType: "script", content: `<div>${big}</div>` },
          },
        ],
      });
    }
    await call(client, "publish_page", { pageId: ids[0] });
    await call(client, "publish_page", { pageId: ids[1] });
    await call(client, "update_page", { pageId: ids[1], title: "Changed" });

    const all = await call(client, "list_pages");
    expect(all.text.length).toBeLessThan(2_000);
    expect(all.data.total).toBe(3);
    const byName = Object.fromEntries(
      all.data.items.map((item: any) => [item.name, item]),
    );
    expect(byName.Live).toMatchObject({
      status: "published",
      robotsAllowed: true,
      draftRobotsAllowed: true,
    });
    expect(byName.Live.publishedAt).toEqual(expect.any(String));
    expect(byName.Edited).toMatchObject({ status: "published_with_changes" });
    expect(byName.Unpublished).toMatchObject({
      status: "draft",
      publishedAt: null,
      robotsAllowed: null,
      draftRobotsAllowed: false,
    });

    const first = await call(client, "list_pages", { itemsPerPage: 2 });
    const second = await call(client, "list_pages", { itemsPerPage: 2, page: 2 });
    expect(first.data.items).toHaveLength(2);
    expect(second.data.items).toHaveLength(1);
    expect(second.data.total).toBe(3);
  });

  it.each(["article", "documentation_page", "product_update"])(
    "lists %ss as small summaries with status",
    async (label) => {
      const client = await connect();
      for (const title of ["First", "Second"])
        await call(client, `create_${label}`, {
          title,
          markdown: "Long paragraph. ".repeat(20_000),
        });

      const listed = await call(client, `list_${label}s`);
      expect(listed.text.length).toBeLessThan(1_000);
      expect(listed.data.total).toBe(2);
      expect(listed.data.items[0]).toEqual({
        documentId: expect.any(String),
        title: "Second",
        slug: "second",
        status: "draft",
        publishedAt: null,
        updatedAt: expect.any(String),
      });
      const paged = await call(client, `list_${label}s`, { itemsPerPage: 1, page: 2 });
      expect(paged.data.items.map((item: any) => item.title)).toEqual(["First"]);
    },
  );

  it.each(["article", "product_update"])(
    "shows a published %s's status in the list",
    async (label) => {
      const client = await connect();
      const { data } = await call(client, `create_${label}`, { title: "Live" });
      await call(client, `publish_${label}`, { documentId: data.documentId });
      const before = await call(client, `list_${label}s`);
      expect(before.data.items[0]).toMatchObject({
        status: "published",
        publishedAt: expect.any(String),
      });
      await call(client, `update_${label}`, {
        documentId: data.documentId,
        title: "Live, edited",
      });
      const after = await call(client, `list_${label}s`);
      expect(after.data.items[0]).toMatchObject({
        title: "Live, edited",
        status: "published_with_changes",
      });
    },
  );

  it.each(["article", "documentation_page", "product_update"])(
    "reads a %s body as editable Markdown in its own text block",
    async (label) => {
      const client = await connect();
      const { data } = await call(client, `create_${label}`, {
        title: "Guide",
        markdown: '# Setup\n\nRun the "installer" first.\n',
      });
      const read = await client.callTool({
        name: `get_${label}`,
        arguments: { documentId: data.documentId },
      });
      expect(read.isError, JSON.stringify(read.content)).not.toBe(true);
      const [meta, body] = read.content as Array<{ type: string; text: string }>;
      expect(body).toEqual({
        type: "text",
        text: '# Setup\n\nRun the "installer" first.\n',
      });
      expect(JSON.parse(meta.text)).not.toHaveProperty("draftContent");
      expect(JSON.parse(meta.text)).not.toHaveProperty("content");
      expect(read.structuredContent).toMatchObject({
        draftMarkdown: body.text,
        draftVersion: expect.any(Number),
      });
    },
  );

  it.each(["article", "documentation_page", "product_update"])(
    "edits part of a %s body with a small request and reply",
    async (label) => {
      const client = await connect();
      const long = Array.from(
        { length: 300 },
        (_, i) => `Paragraph ${i} of the guide.`,
      ).join("\n\n");
      const { data } = await call(client, `create_${label}`, {
        title: "Guide",
        markdown: `Fix the tpyo here.\n\n${long}\n`,
      });
      const args = {
        documentId: data.documentId,
        edits: [{ old_str: "tpyo", new_str: "typo" }],
      };
      expect(JSON.stringify(args).length).toBeLessThan(1_000);
      const edited = await call(client, `edit_${label}`, args);
      expect(edited.text.length).toBeLessThan(1_000);
      expect(edited.data).toMatchObject({
        documentId: data.documentId,
        status: "draft",
        draftVersion: data.draftVersion + 1,
      });
      const read = await call(client, `get_${label}`, { documentId: data.documentId });
      expect(read.data.draftMarkdown).toBe(`Fix the typo here.\n\n${long}\n`);
    },
  );

  it.each(["article", "documentation_page", "product_update"])(
    "refuses a %s edit that doesn't match or leaves invalid content",
    async (label) => {
      const client = await connect();
      const { data } = await call(client, `create_${label}`, {
        title: "Guide",
        markdown: "Same line.\n\nSame line.\n",
      });
      const missing = await client.callTool({
        name: `edit_${label}`,
        arguments: {
          documentId: data.documentId,
          edits: [{ old_str: "Nope", new_str: "x" }],
        },
      });
      expect(missing.isError).toBe(true);
      expect(missing.structuredContent).toMatchObject({
        code: "EDIT_NOT_FOUND",
        index: 0,
      });
      const ambiguous = await client.callTool({
        name: `edit_${label}`,
        arguments: {
          documentId: data.documentId,
          edits: [{ old_str: "Same line.", new_str: "Other line." }],
        },
      });
      expect(ambiguous.structuredContent).toMatchObject({
        code: "EDIT_AMBIGUOUS",
        matches: 2,
      });
      const invalid = await client.callTool({
        name: `edit_${label}`,
        arguments: {
          documentId: data.documentId,
          edits: [
            {
              old_str: "Same line.\n\nSame",
              new_str: "Same line.\n\n<script>x</script>\n\nSame",
            },
          ],
        },
      });
      expect(invalid.isError, JSON.stringify(invalid.content)).toBe(true);
      expect(invalid.structuredContent).toMatchObject({
        diagnostics: [expect.objectContaining({ line: 3 })],
      });
      const read = await call(client, `get_${label}`, { documentId: data.documentId });
      expect(read.data.draftMarkdown).toBe("Same line.\n\nSame line.\n");
      expect(read.data.draftVersion).toBe(data.draftVersion);
    },
  );

  it("edits an article around a block Markdown can't express", async () => {
    const client = await connect();
    const content = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Fix the tpyo." }] },
        {
          type: "image",
          attrs: { src: "https://example.com/team.png", alt: "Team", width: 320 },
        },
      ],
    };
    const { data } = await call(client, "create_article", { title: "Team", content });
    const read = await call(client, "get_article", { documentId: data.documentId });
    expect(read.data.draftMarkdown).toContain("```tiptap\n");
    await call(client, "edit_article", {
      documentId: data.documentId,
      edits: [
        { old_str: "tpyo", new_str: "typo" },
        { old_str: '"alt":"Team"', new_str: '"alt":"Our team"' },
      ],
    });
    const after = await call(client, "get_article", { documentId: data.documentId });
    expect(after.data.draftMarkdown).toBe(
      read.data.draftMarkdown
        .replace("tpyo", "typo")
        .replace('"alt":"Team"', '"alt":"Our team"'),
    );
  });

  it("reads a page as its page file and edits it with schema-valid output", async () => {
    const client = await connect();
    const { data } = await call(client, "create_page", { name: "Pricing" });
    // update_page takes the layout in page file form, rich text as Markdown.
    const updated = await call(client, "update_page", {
      pageId: data.pageId,
      name: "Pricing page",
      title: "Pricing",
      layout: [
        {
          name: "hero",
          settings: { title: "Pricing that scales", description: "Pay **less**." },
        },
      ],
    });
    expect(updated.data).toMatchObject({ name: "Pricing page", draftTitle: "Pricing" });
    expect(updated.data.draftLayout.map((block: any) => block.name)).toEqual([
      "header",
      "hero",
      "footer",
    ]);
    expect(updated.data.draftLayout[1].settings.description).toMatchObject({
      type: "doc",
    });
    const read = await client.callTool({
      name: "get_page",
      arguments: { pageId: data.pageId },
    });
    expect(read.isError, JSON.stringify(read.content)).not.toBe(true);
    const [meta, file] = read.content as Array<{ type: string; text: string }>;
    expect(file.text).toContain('"title": "Pricing that scales"');
    expect(JSON.parse(meta.text)).not.toHaveProperty("draftLayout");
    expect(read.structuredContent).toMatchObject({ draftFile: file.text });

    const edited = await call(client, "edit_page", {
      pageId: data.pageId,
      edits: [{ old_str: "Pricing that scales", new_str: "Plans that scale" }],
    });
    expect(edited.text.length).toBeLessThan(500);
    expect(edited.data).toMatchObject({
      pageId: data.pageId,
      draftVersion: expect.any(Number),
    });
    const after = await call(client, "get_page", { pageId: data.pageId });
    expect(after.data.draftFile).toBe(
      file.text.replace("Pricing that scales", "Plans that scale"),
    );

    const invalid = await client.callTool({
      name: "edit_page",
      arguments: {
        pageId: data.pageId,
        edits: [{ old_str: '"name": "hero"', new_str: '"name": "nonsense"' }],
      },
    });
    expect(invalid.isError).toBe(true);
    expect(invalid.structuredContent).toMatchObject({
      diagnostics: [
        expect.objectContaining({ path: expect.stringContaining("/layout/0") }),
      ],
    });
    const missing = await client.callTool({
      name: "edit_page",
      arguments: { pageId: data.pageId, edits: [{ old_str: "Nope", new_str: "x" }] },
    });
    expect(missing.structuredContent).toMatchObject({ code: "EDIT_NOT_FOUND" });
  });

  it("reports a stored page draft that no longer matches the schema", async () => {
    const client = await connect();
    const { data } = await call(client, "create_page", { name: "Legacy" });
    await db
      .update(pages)
      .set({
        draftLayout: [
          ...data.draftLayout.filter((block: any) => block.name === "header"),
          {
            widgetId: "old-1",
            name: "hero",
            deletable: true,
            moveable: true,
            shared: false,
            settings: { retiredSetting: true },
          },
          ...data.draftLayout.filter((block: any) => block.name === "footer"),
        ],
      })
      .where(eq(pages.pageId, data.pageId));
    const read = await client.callTool({
      name: "get_page",
      arguments: { pageId: data.pageId },
    });
    expect(read.isError).toBe(true);
    expect(read.structuredContent).toMatchObject({
      code: "INVALID_STORED_DRAFT",
      diagnostics: [
        expect.objectContaining({ path: expect.stringContaining("/layout/0") }),
      ],
      layout: [{ name: "hero", settings: { retiredSetting: true } }],
    });
    const edit = await client.callTool({
      name: "edit_page",
      arguments: { pageId: data.pageId, edits: [{ old_str: "a", new_str: "b" }] },
    });
    expect(edit.structuredContent).toMatchObject({ code: "INVALID_STORED_DRAFT" });

    // The reported layout is in update_page's form: fix the listed block and
    // send it back. update_page doesn't read the stored layout, so this works.
    const layout = (read.structuredContent as any).layout;
    layout[0].settings = { title: "Fixed" };
    await call(client, "update_page", { pageId: data.pageId, layout });
    const repaired = await call(client, "get_page", { pageId: data.pageId });
    expect(repaired.data.draftFile).toContain('"title": "Fixed"');
  });

  it("lists the API key's own team", async () => {
    const client = await connect();
    const teams = await call(client, "list_teams");
    expect(teams.data.items).toEqual([
      expect.objectContaining({ teamId: expect.any(String), isOwner: false }),
    ]);
    const created = await client.callTool({
      name: "create_team",
      arguments: { name: "Another" },
    });
    expect(created.isError).toBe(true);
  });

  it("lands parallel edits to one draft without asking the agent to retry", async () => {
    const client = await connect();
    const { data } = await call(client, "create_article", {
      title: "Busy",
      markdown: ["one", "two", "three", "four", "five"].join("\n\n"),
    });
    const words = ["one", "two", "three", "four", "five"];
    const results = await Promise.all(
      words.map((word) =>
        client.callTool({
          name: "edit_article",
          arguments: {
            documentId: data.documentId,
            edits: [{ old_str: word, new_str: word.toUpperCase() }],
          },
        }),
      ),
    );
    expect(results.filter((result) => result.isError)).toEqual([]);
    const after = await call(client, "get_article", { documentId: data.documentId });
    expect(after.data.draftMarkdown).toBe("ONE\n\nTWO\n\nTHREE\n\nFOUR\n\nFIVE\n");
    expect(after.data.draftVersion).toBe(data.draftVersion + words.length);
  });

  it("publishes a documentation page with schema-valid output", async () => {
    const client = await connect();
    const created = await client.callTool({
      name: "create_documentation_page",
      arguments: { title: "Guide" },
    });
    expect(created.isError).not.toBe(true);
    // Creating a page stores the team's docs settings row, which carries
    // activeApiSpecId.
    const settings = await client.callTool({
      name: "get_documentation_settings",
      arguments: {},
    });
    expect(settings.isError, JSON.stringify(settings.content)).not.toBe(true);
    const { draftVersion, activePublicationId } = settings.structuredContent as any;
    const published = await client.callTool({
      name: "publish_documentation_page",
      arguments: {
        documentId: (created.structuredContent as any).documentId,
        expectedDraftVersion: 1,
        expectedDocsDraftVersion: draftVersion,
        expectedPublicationId: activePublicationId,
      },
    });
    expect(published.isError, JSON.stringify(published.content)).not.toBe(true);
    expect(published.structuredContent).toMatchObject({
      publicationId: expect.any(String),
    });
  });

  it("returns schema-valid output from every read-only tool without required input", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const invalid: string[] = [];
    for (const tool of tools) {
      if (!tool.annotations?.readOnlyHint || (tool.inputSchema as any).required?.length)
        continue;
      const result = await client.callTool({ name: tool.name, arguments: {} });
      if (result.isError && /output validation/i.test(JSON.stringify(result.content)))
        invalid.push(tool.name);
    }
    expect(invalid).toEqual([]);
  }, 60_000);
});

describe("help desk tools through the MCP SDK", () => {
  it("creates, lists and reads a ticket with schema-valid output", async () => {
    const { team } = await seedTeam(db);
    const authInfo: AuthInfo = {
      token: "key-test",
      clientId: "api-key:key-test",
      scopes: [],
      extra: { authKind: "api_key", teamId: team.id, account: null },
    };
    const handler = createMcpHandler(() => buildMcpServer(), { legacy: "stateless" });
    const client = new Client({ name: "helpdesk-output", version: "1" });
    closeables.push(client, handler);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://frontlit.test/mcp"), {
        fetch: (input, init) =>
          handler.fetch(new Request(input as any, init), { authInfo }),
      }),
    );

    const created = await client.callTool({
      name: "create_ticket",
      arguments: {
        subject: "Help",
        message: "It broke",
        requesterEmail: "a@example.com",
      },
    });
    expect(created.isError).not.toBe(true);
    const ticketId = (created.structuredContent as any).ticketId;
    expect(created.structuredContent).not.toHaveProperty("aiStopReason");

    const listed = await client.callTool({ name: "list_tickets", arguments: {} });
    expect(listed.isError).not.toBe(true);
    expect(listed.structuredContent).toMatchObject({
      total: 1,
      items: [{ ticketId, lastMessagePreview: "It broke" }],
    });

    const read = await client.callTool({ name: "get_ticket", arguments: { ticketId } });
    expect(read.isError).not.toBe(true);
    expect((read.structuredContent as any).messages).toHaveLength(1);
  });
});
