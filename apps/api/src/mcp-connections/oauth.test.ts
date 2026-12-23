import { validateCimdMetadata } from "@better-auth/cimd";
import { expect, it, vi } from "vitest";

vi.mock("../db/client", () => ({ db: {} }));
vi.mock("../auth/better-auth", () => ({
  authBaseUrl: "https://api.example.com",
  webClientUrl: "https://app.example.com",
}));

import { clientMetadataDocument } from "./oauth";

it("publishes a client document that strict servers accept", () => {
  const document = clientMetadataDocument();
  expect(validateCimdMetadata(document.client_id!, document)).toMatchObject({
    valid: true,
  });
});
