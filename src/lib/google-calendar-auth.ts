export function googleAccessTokenRequestBody(accountId: string) {
  return { providerId: "google" as const, accountId };
}
