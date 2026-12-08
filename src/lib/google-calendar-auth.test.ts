import { describe, expect, it } from "vitest";
import { googleAccessTokenRequestBody, hasGoogleCalendarScopes } from "./google-calendar-auth";

describe("googleAccessTokenRequestBody", () => {
  it("uses the Better Auth 1.6 provider selector and provider-assigned account ID", () => {
    expect(googleAccessTokenRequestBody("google-provider-account-id")).toEqual({
      providerId: "google",
      accountId: "google-provider-account-id",
    });
  });
});

describe("hasGoogleCalendarScopes", () => {
  it("recognizes both requested scopes in a whitespace-delimited OAuth scope string", () => {
    expect(hasGoogleCalendarScopes([
      "openid",
      "email",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ].join(" "))).toBe(true);
  });

  it("does not accept the previous owned-calendar-only scope", () => {
    expect(hasGoogleCalendarScopes("https://www.googleapis.com/auth/calendar.events.owned")).toBe(false);
  });

  it("rejects incomplete calendar permissions", () => {
    expect(hasGoogleCalendarScopes("https://www.googleapis.com/auth/calendar.events")).toBe(false);
  });
});
