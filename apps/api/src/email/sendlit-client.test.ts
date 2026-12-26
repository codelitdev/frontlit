import { afterEach, describe, expect, it, vi } from "vitest";
import { startHungServer } from "../test/hung-server";
import {
  addContactTag,
  createSendlitTeamKey,
  createBroadcast,
  deleteBroadcast,
  deleteContact,
  getContact,
  listSystemEmailTemplates,
  provisionSendlitTeam,
  sendBroadcast,
  testEspConfig,
  toBroadcast,
  updateBroadcast,
  updateGeneralSettings,
  upsertEspConfig,
  type SendlitSequence,
} from "./sendlit-client";

const apiUrl = "https://sendlit.test";

function sequence(overrides: Partial<SendlitSequence> = {}): SendlitSequence {
  return {
    sequenceId: "sequence-1",
    type: "broadcast",
    title: "Blank",
    status: "draft",
    emails: [
      {
        emailId: "email-1",
        subject: "Blank",
        content: { content: [] },
        delayInMillis: 0,
        published: true,
      },
    ],
    createdAt: "2026-07-29T00:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("SendLit provisioning adapter", () => {
  it("uses the scoped organization key as a Bearer token", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    vi.stubEnv("SENDLIT_ORGANIZATION_API_KEY", "sl_org_live_test");
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        teamId: "team-1",
        name: "Acme",
        apiKey: "sl_live_team",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await provisionSendlitTeam({ externalId: "fl_team_1", name: "Acme" });

    expect(fetchMock).toHaveBeenCalledWith(
      `${apiUrl}/provisioning/teams`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          authorization: "Bearer sl_org_live_test",
        }),
        body: JSON.stringify({ externalId: "fl_team_1", name: "Acme" }),
      }),
    );
  });

  it("mints a replacement team key after interrupted provisioning", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    vi.stubEnv("SENDLIT_ORGANIZATION_API_KEY", "sl_org_live_test");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ key: "sl_live_replacement" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(createSendlitTeamKey("team-1")).resolves.toBe("sl_live_replacement");

    expect(fetchMock).toHaveBeenCalledWith(
      `${apiUrl}/provisioning/teams/team-1/keys`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          authorization: "Bearer sl_org_live_test",
        }),
        body: JSON.stringify({ name: "FrontLit integration" }),
      }),
    );
  });
});

describe("SendLit broadcast adapter", () => {
  it("creates a draft from the marketing starter and maps its first email", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(sequence()))
      .mockResolvedValueOnce(jsonResponse(sequence({ title: "Hello!" })))
      .mockResolvedValueOnce(
        jsonResponse(
          sequence({
            title: "Hello!",
            emails: [
              {
                ...sequence().emails[0],
                subject: "Hello!",
              },
            ],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const broadcast = await createBroadcast("team-key", { name: "Hello!" });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${apiUrl}/sequences`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          type: "broadcast",
          templateId: "system:blank",
        }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${apiUrl}/sequences/sequence-1`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ title: "Hello!" }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${apiUrl}/sequences/sequence-1/emails/email-1`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ subject: "Hello!" }),
      }),
    );
    expect(toBroadcast(broadcast)).toMatchObject({
      broadcastId: "sequence-1",
      name: "Hello!",
      subject: "Hello!",
    });
  });

  it("updates sequence and first-email fields through their distinct SendLit endpoints", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const current = sequence();
    const renamed = sequence({ title: "July update" });
    const withSubject = sequence({
      title: "July update",
      emails: [
        {
          ...current.emails[0],
          subject: "New subject",
          content: { content: [{ blockType: "text" }] },
        },
      ],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(current))
      .mockResolvedValueOnce(jsonResponse(renamed))
      .mockResolvedValueOnce(jsonResponse(withSubject))
      .mockResolvedValueOnce(jsonResponse(withSubject));
    vi.stubGlobal("fetch", fetchMock);

    await updateBroadcast("team-key", "sequence-1", {
      name: "July update",
      subject: "New subject",
      body: { content: [{ blockType: "text" }] },
      filter: {
        aggregator: "and",
        filters: [{ name: "tag", condition: "is", value: "customers" }],
      },
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${apiUrl}/sequences/sequence-1`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          title: "July update",
          filter: {
            aggregator: "and",
            filters: [
              {
                name: "tag",
                condition: "is",
                value: "customers",
              },
            ],
          },
        }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${apiUrl}/sequences/sequence-1/emails/email-1`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          subject: "New subject",
          content: { content: [{ blockType: "text" }] },
        }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      `${apiUrl}/sequences/sequence-1`,
      expect.objectContaining({
        method: "GET",
      }),
    );
  });

  it("deletes a broadcast through SendLit's sequence endpoint", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await deleteBroadcast("team-key", "sequence-1");

    expect(fetchMock).toHaveBeenCalledWith(
      `${apiUrl}/sequences/sequence-1`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("lists SendLit system marketing templates", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        items: [
          {
            templateId: "system:blank",
            title: "Blank",
            description: "A blank starter",
            content: { content: [] },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(listSystemEmailTemplates("team-key")).resolves.toEqual([
      {
        templateId: "system:blank",
        title: "Blank",
        description: "A blank starter",
        body: { content: [] },
      },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      `${apiUrl}/system-templates?purpose=marketing`,
      expect.objectContaining({ method: "GET" }),
    );
  });
});

describe("SendLit ESP adapter", () => {
  const publicConfig = {
    espId: "esp-1",
    name: "FrontLit Default",
    provider: "resend",
    host: "smtp.resend.com",
    port: 465,
    secure: true,
    username: "resend",
    hasPassword: true,
    fromName: "FrontLit",
    fromEmail: "hello@example.com",
    status: "draft" as const,
  };

  it("creates FrontLit's singleton ESP through SendLit's collection API", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          defaultSource: null,
          defaultTeamEspId: null,
        }),
      )
      .mockResolvedValueOnce(jsonResponse(publicConfig));
    vi.stubGlobal("fetch", fetchMock);

    const saved = await upsertEspConfig("team-key", {
      provider: "resend",
      host: "smtp.resend.com",
      port: 465,
      secure: true,
      username: "resend",
      password: "re_secret",
      fromName: "FrontLit",
      fromEmail: "hello@example.com",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${apiUrl}/settings/esps`,
      expect.objectContaining({
        method: "GET",
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${apiUrl}/settings/delivery`,
      expect.objectContaining({ method: "GET" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${apiUrl}/settings/esps`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-sendlit-apikey": "team-key",
        }),
        body: JSON.stringify({
          name: "FrontLit Default",
          provider: "resend",
          host: "smtp.resend.com",
          port: 465,
          secure: true,
          username: "resend",
          password: "re_secret",
          fromName: "FrontLit",
          fromEmail: "hello@example.com",
        }),
      }),
    );
    expect(saved).toEqual({ ...publicConfig, isDefault: false });
    expect(saved).not.toHaveProperty("password");
  });

  it("activates and selects a draft ESP after its test succeeds", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ items: [publicConfig] }))
      .mockResolvedValueOnce(
        jsonResponse({
          defaultSource: null,
          defaultTeamEspId: null,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ ...publicConfig, status: "active" }))
      .mockResolvedValueOnce(
        jsonResponse({
          defaultSource: "team",
          defaultTeamEspId: "esp-1",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(testEspConfig("team-key", "owner@example.com")).resolves.toEqual({
      success: true,
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${apiUrl}/settings/esps/esp-1/test`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ to: "owner@example.com" }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      `${apiUrl}/settings/esps/esp-1/activate`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      `${apiUrl}/settings/delivery`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          deliverySource: { type: "team", espId: "esp-1" },
        }),
      }),
    );
  });

  it("keeps compliance settings on SendLit's general settings endpoint", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        mailingAddress: "123 Main St, Bengaluru, India",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await updateGeneralSettings("team-key", {
      mailingAddress: "123 Main St, Bengaluru, India",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `${apiUrl}/settings/general`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          mailingAddress: "123 Main St, Bengaluru, India",
        }),
      }),
    );
  });
});

describe("caller-supplied identifiers", () => {
  it("can't reach another SendLit endpoint", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    await addContactTag("key", "../sequences/seq-1/start?x=", "vip");
    await getContact("key", "../settings/esps");
    for (const [url] of fetchMock.mock.calls)
      expect(new URL(url).pathname).toMatch(/^\/contacts\/[^/]+(\/tags\/vip)?$/);

    fetchMock.mockClear();
    await expect(deleteContact("key", "..")).rejects.toMatchObject({ status: 400 });
    await expect(addContactTag("key", "contact-1", "..")).rejects.toMatchObject({
      status: 400,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("SendLit request timeouts", () => {
  /** Runs timeouts 20 times faster, and records what was asked for. */
  function speedUpTimeouts() {
    const timeout = AbortSignal.timeout;
    return vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => timeout.call(AbortSignal, ms / 20));
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts a broadcast once when SendLit never answers", async () => {
    const hung = await startHungServer();
    vi.stubEnv("SENDLIT_API_URL", `http://127.0.0.1:${hung.port}`);
    const timeout = speedUpTimeouts();

    await expect(sendBroadcast("team-key", "sequence-1")).rejects.toMatchObject({
      name: "TimeoutError",
    });

    expect(timeout.mock.calls).toEqual([[30_000]]);
    expect(hung.received.join("").match(/^POST .*(?= HTTP)/gm)).toEqual([
      "POST /sequences/sequence-1/start",
    ]);
    await hung.close();
  });

  it("waits longer for the provider check, which talks to an SMTP server", async () => {
    vi.stubEnv("SENDLIT_API_URL", apiUrl);
    const timeout = speedUpTimeouts();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/settings/esps"))
          return jsonResponse({ items: [{ espId: "esp-1", status: "active" }] });
        if (url.endsWith("/test")) return jsonResponse({ success: true });
        return jsonResponse({ defaultSource: "team", defaultTeamEspId: "esp-1" });
      }),
    );

    await testEspConfig("team-key", "owner@example.com");

    expect(timeout.mock.calls).toEqual([[30_000], [30_000], [150_000]]);
  });
});
