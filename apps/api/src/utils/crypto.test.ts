import { scryptSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto";

vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return { ...original, scryptSync: vi.fn(original.scryptSync) };
});

const DUMMY_SECRET = "test-only-dummy-secret";
// Made with DUMMY_SECRET before the key was cached. It stands for the values
// already stored in databases, which must stay readable.
const STORED_CIPHERTEXT =
  "kMTOddPIMaiRzqxc.NFNKRJJ8JQ6GVGFtqaxwdw==.wYSWr86yRB8SLq46lWnl5fAF";

beforeEach(() => {
  vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", DUMMY_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("encryptSecret and decryptSecret", () => {
  it("round-trips, and encrypts the same text differently each time", () => {
    const first = encryptSecret("clé secrète");
    const second = encryptSecret("clé secrète");
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe("clé secrète");
    expect(decryptSecret(second)).toBe("clé secrète");
  });

  it("decrypts a value stored before the key was cached", () => {
    expect(decryptSecret(STORED_CIPHERTEXT)).toBe("dummy provider key");
  });

  it("derives the key once for several calls", () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "derive-once-dummy-secret");
    vi.mocked(scryptSync).mockClear();
    const payload = encryptSecret("value");
    encryptSecret("other value");
    decryptSecret(payload);
    decryptSecret(payload);
    expect(scryptSync).toHaveBeenCalledTimes(1);
  });

  it("derives a new key when the secret changes", () => {
    const payload = encryptSecret("value");
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "another-dummy-secret");
    expect(() => decryptSecret(payload)).toThrow();
    expect(decryptSecret(encryptSecret("new value"))).toBe("new value");
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", DUMMY_SECRET);
    expect(decryptSecret(payload)).toBe("value");
  });

  it("falls back to BETTER_AUTH_SECRET", () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "");
    vi.stubEnv("BETTER_AUTH_SECRET", "another-dummy-secret");
    expect(() => decryptSecret(STORED_CIPHERTEXT)).toThrow();
    vi.stubEnv("BETTER_AUTH_SECRET", DUMMY_SECRET);
    expect(decryptSecret(STORED_CIPHERTEXT)).toBe("dummy provider key");
  });

  it("throws without a secret, even when a key is cached", () => {
    decryptSecret(STORED_CIPHERTEXT);
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "");
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(() => encryptSecret("value")).toThrow("must be set");
    expect(() => decryptSecret(STORED_CIPHERTEXT)).toThrow("must be set");
  });

  it("rejects a tampered value", () => {
    const [iv, tag, data] = STORED_CIPHERTEXT.split(".");
    const flip = (part: string) => {
      const bytes = Buffer.from(part, "base64");
      bytes[0] ^= 1;
      return bytes.toString("base64");
    };
    for (const payload of [
      [flip(iv), tag, data],
      [iv, flip(tag), data],
      [iv, tag, flip(data)],
    ]) {
      expect(() => decryptSecret(payload.join("."))).toThrow();
    }
  });
});
