import { describe, expect, it } from "vitest";
import { googleAccessTokenRequestBody } from "./google-calendar-auth";

describe("googleAccessTokenRequestBody", () => {
  it("uses the Better Auth 1.6 provider selector and local account row ID", () => {
    expect(googleAccessTokenRequestBody("local-google-account-id")).toEqual({
      providerId: "google",
      accountId: "local-google-account-id",
    });
  });
});
