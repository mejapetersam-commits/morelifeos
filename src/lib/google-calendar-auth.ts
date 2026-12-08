export function googleAccessTokenRequestBody(providerAccountId: string) {
  return { providerId: "google" as const, accountId: providerAccountId };
}

export const GOOGLE_CALENDAR_REQUIRED_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
] as const;

export function hasGoogleCalendarScopes(scope?: string | null): boolean {
  const granted = new Set((scope ?? "").split(/[\s,]+/).filter(Boolean));
  return GOOGLE_CALENDAR_REQUIRED_SCOPES.every((required) => granted.has(required));
}
