import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startHungServer } from "../test/hung-server";
import { MailDeliveryError, MailNotConfiguredError, sendMail } from "./mail";

const sendMailMock = vi.fn();
const createTransportMock = vi.fn((_options?: unknown): unknown => ({
  sendMail: sendMailMock,
}));

vi.mock("nodemailer", () => ({
  createTransport: (options: unknown) => createTransportMock(options),
}));

const timeouts = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 30_000,
};

const message = {
  to: "ada@example.com",
  subject: "Hello",
  text: "plain",
  html: "<p>html</p>",
};

beforeEach(() => {
  sendMailMock.mockReset();
  createTransportMock.mockClear();
  sendMailMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sendMail", () => {
  it("dumps the message when SMTP is unset outside production", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("EMAIL_HOST", "");
    vi.stubEnv("EMAIL_USER", "");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await sendMail(message);

    expect(log).toHaveBeenCalledWith("[Dev] Email", message);
    expect(createTransportMock).not.toHaveBeenCalled();
    expect(sendMailMock).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("throws MailNotConfiguredError when production SMTP env is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_HOST", "");
    vi.stubEnv("EMAIL_USER", "");

    await expect(sendMail(message)).rejects.toBeInstanceOf(MailNotConfiguredError);
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it("sends without auth when only EMAIL_HOST is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_HOST", "mailpit.qa.svc.cluster.local");
    vi.stubEnv("EMAIL_PORT", "1025");
    vi.stubEnv("EMAIL_USER", "");
    vi.stubEnv("EMAIL_FROM", "FrontLit QA <noreply@example.com>");

    await sendMail(message);

    expect(createTransportMock).toHaveBeenCalledWith({
      host: "mailpit.qa.svc.cluster.local",
      port: 1025,
      ...timeouts,
    });
    expect(sendMailMock).toHaveBeenCalled();
  });

  it("sends through nodemailer when SMTP is configured", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("EMAIL_HOST", "smtp.example.com");
    vi.stubEnv("EMAIL_PORT", "2525");
    vi.stubEnv("EMAIL_USER", "mailer");
    vi.stubEnv("EMAIL_PASS", "secret");
    vi.stubEnv("EMAIL_FROM", "FrontLit <noreply@example.com>");

    await sendMail(message);

    expect(createTransportMock).toHaveBeenCalledWith({
      host: "smtp.example.com",
      port: 2525,
      ...timeouts,
      auth: { user: "mailer", pass: "secret" },
    });
    expect(sendMailMock).toHaveBeenCalledWith({
      from: "FrontLit <noreply@example.com>",
      replyTo: undefined,
      messageId: undefined,
      inReplyTo: undefined,
      references: undefined,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  });

  it("wraps transport failures as MailDeliveryError", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_HOST", "smtp.example.com");
    vi.stubEnv("EMAIL_USER", "mailer");
    sendMailMock.mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(sendMail(message)).rejects.toBeInstanceOf(MailDeliveryError);
  });

  it("turns a mail server that never answers into MailDeliveryError", async () => {
    const hung = await startHungServer();
    const { createTransport } =
      await vi.importActual<typeof import("nodemailer")>("nodemailer");
    createTransportMock.mockImplementationOnce((options) => {
      const { greetingTimeout } = options as typeof timeouts;
      return createTransport({
        ...(options as typeof timeouts),
        greetingTimeout: greetingTimeout / 20,
      });
    });
    vi.stubEnv("EMAIL_HOST", "127.0.0.1");
    vi.stubEnv("EMAIL_PORT", String(hung.port));
    vi.stubEnv("EMAIL_USER", "");

    const startedAt = Date.now();
    await expect(sendMail(message)).rejects.toBeInstanceOf(MailDeliveryError);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    await hung.close();
  });
});
