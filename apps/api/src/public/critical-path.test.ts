import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";
import { getEmbedHost, getSubdomainHost } from "../domains/queries";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
vi.mock("../tickets/notify", () => ({
  inboxUrl: (ticketId: string) => `http://localhost:3000/?ticket=${ticketId}`,
  notifyTeamOfRequesterMessage: vi.fn().mockResolvedValue(undefined),
  notifyRequesterOfReply: vi.fn().mockResolvedValue(undefined),
  notifyRequesterOfTicketCreated: vi.fn().mockResolvedValue(undefined),
}));

import { db as testDb } from "../db/client";
import {
  cookieConsentLog,
  customDomains,
  outboxJobs,
  teamSettings,
  teams,
  ticketMailOutbox,
} from "../db/schema";
import { updateSiteLanguages } from "../site/languages";
import { updateChatbotSettings } from "../chatbot/queries";
import { createDocument, publishDocument, updateDocument } from "../documents/queries";
import { createPage, publishPage, updatePage } from "../pages/queries";
import { getTeamSettings, updateTeamSettings } from "../settings/queries";
import { createTheme } from "../themes/queries";
import publicRoutes from "./routes";

const originalEnv = { ...process.env };

async function withServer(run: (origin: string) => Promise<void>): Promise<void> {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(publicRoutes);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe("public critical paths", () => {
  const db = testDb as unknown as TestDb;
  let teamInternalId: string;
  let teamPublicId: string;
  let subdomainHost: string;

  beforeEach(async () => {
    process.env = { ...originalEnv };
    process.env.CAPTCHA_PROVIDER = "none";
    delete process.env.TURNSTILE_SECRET_KEY;

    const seeded = await seedTeam(db);
    teamInternalId = seeded.team.id;
    teamPublicId = seeded.team.teamId;
    subdomainHost = getSubdomainHost(seeded.team.subdomain!);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("resolves a known host and rejects an unknown host", async () => {
    await withServer(async (origin) => {
      const ok = await fetch(
        `${origin}/public/resolve-host?host=${encodeURIComponent(subdomainHost)}`,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        teamId: teamPublicId,
        canonicalHost: subdomainHost,
        redirect: false,
        // New sites start hidden from search engines.
        hideFromSearch: true,
      });

      const missing = await fetch(
        `${origin}/public/resolve-host?host=${encodeURIComponent("unknown.example.com")}`,
      );
      expect(missing.status).toBe(404);
    });
  });

  it("answers Caddy on-demand TLS asks for both hosts of a verified pair only", async () => {
    await db
      .update(teams)
      .set({
        customDomainVerificationToken: "test-token",
        customDomainTxtSatisfied: true,
      })
      .where(eq(teams.id, teamInternalId));
    await db.insert(customDomains).values([
      {
        teamId: teamInternalId,
        hostname: "frolik.com",
        primary: true,
        status: "verified",
        verifiedAt: new Date(),
        routingSatisfied: true,
      },
      // The pending half of the pair still needs a certificate to 301.
      { teamId: teamInternalId, hostname: "www.frolik.com" },
    ]);

    await withServer(async (origin) => {
      for (const host of ["frolik.com", "www.frolik.com"]) {
        const allowed = await fetch(
          `${origin}/public/tls-ask?domain=${encodeURIComponent(host)}`,
        );
        expect(allowed.status).toBe(200);
        expect(await allowed.text()).toBe("");
      }

      const redirect = await fetch(
        `${origin}/public/resolve-host?host=${encodeURIComponent("www.frolik.com")}`,
      );
      expect(await redirect.json()).toEqual({
        teamId: teamPublicId,
        canonicalHost: "frolik.com",
        redirect: true,
        hideFromSearch: true,
      });

      const unknown = await fetch(
        `${origin}/public/tls-ask?domain=${encodeURIComponent("unknown.example.com")}`,
      );
      expect(unknown.status).toBe(404);

      const empty = await fetch(`${origin}/public/tls-ask`);
      expect(empty.status).toBe(404);

      // The chat widget host has no team but gets a certificate.
      const embed = await fetch(
        `${origin}/public/tls-ask?domain=${encodeURIComponent(getEmbedHost())}`,
      );
      expect(embed.status).toBe(200);
    });
  });

  it("serves the single team site theme from public settings", async () => {
    const theme = await createTheme({
      teamId: teamInternalId,
      name: "Brand",
      style: { colors: { light: { primary: "#123456" } } },
    });
    await updateTeamSettings(teamInternalId, { themeId: theme.themeId });

    await withServer(async (origin) => {
      const response = await fetch(`${origin}/public/${teamPublicId}/settings`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        themeId: theme.themeId,
        theme: theme.style,
      });
    });
  });

  it("serves the code snippets and the banner in every language in public settings", async () => {
    await withServer(async (origin) => {
      const empty = await (
        await fetch(`${origin}/public/${teamPublicId}/settings`)
      ).json();
      expect(empty).toMatchObject({
        codeSnippets: [],
        cookieConsent: {
          enabled: true,
          revision: 0,
          categories: [],
          policyUrl: null,
          languages: [{ locale: "en", title: null, description: null, categories: [] }],
        },
      });
    });

    await updateSiteLanguages(teamInternalId, { locales: ["fr"] });
    await updateTeamSettings(teamInternalId, {
      codeSnippets: [
        {
          name: "Google Analytics",
          code: '<script src="https://www.googletagmanager.com/gtag/js"></script>',
          location: "head",
          category: "analytics",
        },
        {
          // Necessary, with tagged marketing code inside.
          name: "Site helpers",
          code: '<script type="text/plain" data-category="marketing">fbq()</script>',
          location: "body",
          category: "necessary",
        },
      ],
      cookieConsent: {
        title: "Cookies",
        categories: { analytics: { description: "Stats" } },
        localized: { fr: { title: "Témoins" } },
      },
    });
    // The banner links the privacy policy once that page is live.
    const privacy = await createPage({ teamId: teamInternalId, name: "Privacy" });
    await publishPage(teamInternalId, privacy.pageId);

    await withServer(async (origin) => {
      const response = await fetch(`${origin}/public/${teamPublicId}/settings`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.codeSnippets).toMatchObject([
        { name: "Google Analytics", location: "head", category: "analytics" },
        { name: "Site helpers", location: "body", category: "necessary" },
      ]);
      expect(body.cookieConsent).toEqual({
        enabled: true,
        revision: 1,
        categories: ["analytics", "marketing"],
        policyUrl: "/privacy",
        languages: [
          {
            locale: "en",
            title: "Cookies",
            description: null,
            categories: [
              { id: "analytics", description: "Stats", services: "Google Analytics" },
              // Tagged code isn't attributed to a snippet's name.
              { id: "marketing", description: null, services: null },
            ],
          },
          {
            // French has its own title only; everything else is the
            // built-in French text, not the English custom text. Services
            // are snippet names, the same in every language.
            locale: "fr",
            title: "Témoins",
            description: null,
            categories: [
              { id: "analytics", description: null, services: "Google Analytics" },
              { id: "marketing", description: null, services: null },
            ],
          },
        ],
      });
      // The owner's stored banner stays private.
      expect(body).not.toHaveProperty("cookieBanner");
      expect(body).not.toHaveProperty("cookieBannerLocalized");
    });
  });

  it("gives a site whose code came from before the banner a first revision", async () => {
    // As migration 0027 leaves a site with old code: a snippet, revision 0.
    const settings = await getTeamSettings(teamInternalId);
    await db
      .update(teamSettings)
      .set({
        codeSnippets: [
          {
            id: "snip_old",
            name: "Head code",
            code: '<script src="https://cdn.example/t.js"></script>',
            location: "head",
            category: "marketing",
          },
        ],
      })
      .where(eq(teamSettings.id, settings.id));
    await withServer(async (origin) => {
      const body = (await (
        await fetch(`${origin}/public/${teamPublicId}/settings`)
      ).json()) as Record<string, unknown>;
      expect(body.cookieConsent).toMatchObject({
        revision: 1,
        categories: ["marketing"],
        languages: [{ categories: [{ id: "marketing", services: "Head code" }] }],
      });
    });
  });

  it("records cookie banner decisions, validated and rate-limited per address and site", async () => {
    await updateTeamSettings(teamInternalId, {
      codeSnippets: [
        {
          name: "Google Analytics",
          code: '<script src="https://www.googletagmanager.com/gtag/js"></script>',
          location: "head",
          category: "analytics",
        },
        {
          name: "Ads",
          code: '<script src="https://ads.example/a.js"></script>',
          location: "head",
          category: "marketing",
        },
      ],
    });
    const decision = {
      consentId: "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60",
      revision: 1,
      categories: ["analytics", "marketing"],
      action: "accept_all",
      locale: "en",
    };
    await withServer(async (origin) => {
      const post = (body: unknown, ip = "203.0.113.7", team = teamPublicId) =>
        fetch(`${origin}/public/${team}/cookie-consent`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "Mozilla/5.0 Smoke",
            // The proxy appends the real address after whatever the visitor sent.
            "x-forwarded-for": `10.0.0.1, ${ip}`,
          },
          body: JSON.stringify(body),
        });

      const ok = await post(decision);
      expect(ok.status).toBe(204);
      const [entry] = await db
        .select()
        .from(cookieConsentLog)
        .where(eq(cookieConsentLog.teamId, teamInternalId));
      expect(entry).toMatchObject({
        consentId: decision.consentId,
        revision: 1,
        categories: ["necessary", "analytics", "marketing"],
        action: "accept_all",
        locale: "en",
        anonymizedIp: "203.0.0.0",
        userAgent: "Mozilla/5.0 Smoke",
      });

      expect((await post({ ...decision, revision: 9 }, "198.51.100.1")).status).toBe(
        400,
      );
      expect(
        (await post({ ...decision, categories: ["statistics"] }, "198.51.100.1"))
          .status,
      ).toBe(400);
      expect(
        (await post({ ...decision, consentId: "nope" }, "198.51.100.1")).status,
      ).toBe(400);
      expect((await post(decision, "198.51.100.1", "team_missing")).status).toBe(404);

      // 30 decisions per address and site in 10 minutes.
      let status = 0;
      for (let i = 0; i < 30; i++) status = (await post(decision, "192.0.2.10")).status;
      expect(status).toBe(204);
      expect((await post(decision, "192.0.2.10")).status).toBe(429);
      expect((await post(decision, "192.0.2.11")).status).toBe(204);
    });
  });

  it("serves only published pages and docs by slug", async () => {
    const draftPage = await createPage({
      teamId: teamInternalId,
      name: "Pricing",
    });
    const publishedPage = await createPage({
      teamId: teamInternalId,
      name: "About",
    });
    await publishPage(teamInternalId, publishedPage.pageId);

    const draftDoc = await createDocument("doc", {
      teamId: teamInternalId,
      title: "Draft Guide",
    });
    const publishedDoc = await createDocument("doc", {
      teamId: teamInternalId,
      title: "Live Guide",
    });
    await updateDocument("doc", teamInternalId, publishedDoc.documentId, {
      expectedDraftVersion: 1,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Published body." }],
          },
        ],
      },
    });
    await publishDocument("doc", teamInternalId, publishedDoc.documentId, 2);

    await withServer(async (origin) => {
      const livePage = await fetch(
        `${origin}/public/${teamPublicId}/pages?slug=${encodeURIComponent(publishedPage.slug)}`,
      );
      expect(livePage.status).toBe(200);
      expect(await livePage.json()).toMatchObject({
        pageId: publishedPage.pageId,
        slug: publishedPage.slug,
        name: "About",
      });

      const unpublishedPage = await fetch(
        `${origin}/public/${teamPublicId}/pages?slug=${encodeURIComponent(draftPage.slug)}`,
      );
      expect(unpublishedPage.status).toBe(404);

      const liveDoc = await fetch(
        `${origin}/public/${teamPublicId}/content/documentation/${encodeURIComponent(publishedDoc.slug)}`,
      );
      expect(liveDoc.status).toBe(200);
      expect(await liveDoc.json()).toMatchObject({
        documentId: publishedDoc.documentId,
        slug: publishedDoc.slug,
        title: "Live Guide",
      });

      const unpublishedDoc = await fetch(
        `${origin}/public/${teamPublicId}/content/documentation/${encodeURIComponent(draftDoc.slug)}`,
      );
      expect(unpublishedDoc.status).toBe(404);
    });
  });

  it("keeps pages and feed indexes with robots disallowed out of the sitemap", async () => {
    const about = await createPage({ teamId: teamInternalId, name: "About" });
    const blog = await createPage({ teamId: teamInternalId, name: "Blog" });
    const changelog = await createPage({ teamId: teamInternalId, name: "Changelog" });
    expect([blog.slug, changelog.slug]).toEqual(["blog", "changelog"]);
    await updatePage(teamInternalId, blog.pageId, { robotsAllowed: false });
    await updatePage(teamInternalId, changelog.pageId, { robotsAllowed: false });
    for (const page of [about, blog, changelog])
      await publishPage(teamInternalId, page.pageId);
    const post = await createDocument("blog", {
      teamId: teamInternalId,
      title: "Hello",
    });
    await publishDocument("blog", teamInternalId, post.documentId);
    const entry = await createDocument("changelog", {
      teamId: teamInternalId,
      title: "v1",
    });
    await publishDocument("changelog", teamInternalId, entry.documentId);

    const paths = async (origin: string) =>
      (
        (await (await fetch(`${origin}/public/${teamPublicId}/sitemap`)).json()) as {
          items: { path: string }[];
        }
      ).items.map((item) => item.path);

    await withServer(async (origin) => {
      const hidden = await paths(origin);
      expect(hidden).toContain("/about");
      // noindex on /blog hides the listing only, not its articles.
      expect(hidden).toContain("/blog/hello");
      expect(hidden).not.toContain("/blog");
      expect(hidden).not.toContain("/changelog");

      await updatePage(teamInternalId, changelog.pageId, { robotsAllowed: true });
      await publishPage(teamInternalId, changelog.pageId);
      const shown = await paths(origin);
      expect(shown.filter((path) => path === "/changelog")).toHaveLength(1);
    });
  });

  it("blocks chat when disabled and answers when enabled", async () => {
    await withServer(async (origin) => {
      const disabled = await fetch(`${origin}/public/${teamPublicId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "How do I get started?" }),
      });
      expect(disabled.status).toBe(403);
      expect(await disabled.json()).toMatchObject({
        error: "Chatbot is not enabled for this team",
      });
    });

    await updateChatbotSettings(teamInternalId, { enabled: true });

    await withServer(async (origin) => {
      const enabled = await fetch(`${origin}/public/${teamPublicId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "How do I get started?" }),
      });
      expect(enabled.status).toBe(200);
      const body = (await enabled.json()) as {
        outcome: string;
        answer: string | null;
        conversationId: string;
        conversationToken: string;
        sources: unknown[];
        escalate: boolean;
      };
      expect(body.outcome).toBe("human_only");
      expect(body.answer).toBeNull();
      expect(body.escalate).toBe(false);
      expect(body.conversationId).toMatch(/^tkt_/);
      expect(body.conversationToken).toEqual(expect.any(String));
      expect(body.sources).toEqual([]);
    });
  });

  it("enqueues lead capture to the outbox and rejects captcha failures", async () => {
    await withServer(async (origin) => {
      const accepted = await fetch(`${origin}/public/${teamPublicId}/leads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "lead@example.com",
          sourcePath: "/pricing",
        }),
      });
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toEqual({ accepted: true });
    });

    const jobs = await db.query.outboxJobs.findMany({
      where: eq(outboxJobs.teamId, teamInternalId),
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      type: "contact_sync",
      status: "pending",
      payload: {
        email: "lead@example.com",
        sourcePath: "/pricing",
      },
    });

    process.env.CAPTCHA_PROVIDER = "turnstile";
    process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";

    await withServer(async (origin) => {
      const rejected = await fetch(`${origin}/public/${teamPublicId}/leads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "bot@example.com" }),
      });
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toMatchObject({
        error: "Captcha verification failed",
      });
    });

    const afterReject = await db.query.outboxJobs.findMany({
      where: eq(outboxJobs.teamId, teamInternalId),
    });
    expect(afterReject).toHaveLength(1);
  });

  it("creates a public ticket, serves the thread with a valid token, and rejects a bad token", async () => {
    await withServer(async (origin) => {
      const created = await fetch(`${origin}/public/${teamPublicId}/tickets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subject: "Billing question",
          message: "I was charged twice.",
          email: "customer@example.com",
          name: "Casey",
          source: "form",
        }),
      });
      expect(created.status).toBe(200);
      const { ticketId, token } = (await created.json()) as {
        ticketId: string;
        token: string;
      };
      expect(ticketId).toMatch(/^tkt_/);
      expect(token.length).toBeGreaterThan(10);
      const mail = await db.query.ticketMailOutbox.findMany({
        where: eq(ticketMailOutbox.teamId, teamInternalId),
      });
      expect(mail).toHaveLength(1);
      expect(mail[0]).toMatchObject({
        sequence: 1,
        kind: "receipt",
        status: "pending",
        payload: { token },
      });

      const thread = await fetch(
        `${origin}/public/${teamPublicId}/tickets/${ticketId}/messages?token=${encodeURIComponent(token)}`,
      );
      expect(thread.status).toBe(200);
      const body = (await thread.json()) as {
        ticketId: string;
        subject: string;
        requesterEmail: string;
        messages: unknown[];
        accessTokenHash?: string;
      };
      expect(body).toMatchObject({
        ticketId,
        subject: "Billing question",
        requesterEmail: "customer@example.com",
      });
      expect(body.messages).toHaveLength(1);
      expect(body.accessTokenHash).toBeUndefined();

      const jobs = await db.query.outboxJobs.findMany({
        where: eq(outboxJobs.teamId, teamInternalId),
      });
      expect(jobs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "contact_sync",
            status: "pending",
            payload: {
              email: "customer@example.com",
              name: "Casey",
              sourcePath: "/help",
              ticketId: expect.any(String),
            },
          }),
        ]),
      );

      const badToken = await fetch(
        `${origin}/public/${teamPublicId}/tickets/${ticketId}/messages?token=not-the-token`,
      );
      expect(badToken.status).toBe(401);
    });
  });
});
