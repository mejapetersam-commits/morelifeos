import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { account } from "@/lib/db/schema";
import { googleAccessTokenRequestBody } from "@/lib/google-calendar-auth";

async function getGoogleAccount(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { response: new Response("Unauthorized", { status: 401 }) } as const;
  const [googleAccount] = await db()
    .select()
    .from(account)
    .where(and(eq(account.userId, session.user.id), eq(account.providerId, "google")))
    .limit(1);
  return { userId: session.user.id, googleAccount } as const;
}

function hasCalendarWriteScope(googleAccount: typeof account.$inferSelect): boolean {
  const scopes = new Set((googleAccount.scope ?? "").split(/[\s,]+/).filter(Boolean));
  return [
    "https://www.googleapis.com/auth/calendar.events.owned",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar",
  ].some((scope) => scopes.has(scope));
}

async function getAccessToken(headers: Headers, googleAccount: typeof account.$inferSelect) {
  const result = await auth.api.getAccessToken({
    body: googleAccessTokenRequestBody(googleAccount.id),
    headers,
  });
  if (!result?.accessToken) throw new Error("Google access expired. Reconnect your account.");
  return result.accessToken;
}

function eventTimestamp(value?: { dateTime?: string; date?: string }): number {
  if (value?.dateTime) return Date.parse(value.dateTime);
  if (value?.date) return Date.parse(`${value.date}T00:00:00.000Z`);
  return Number.NaN;
}

function isValidEventRange(start?: { dateTime?: string; date?: string }, end?: { dateTime?: string; date?: string }): boolean {
  const startTime = eventTimestamp(start);
  const endTime = eventTimestamp(end);
  return Number.isFinite(startTime) && Number.isFinite(endTime) && endTime > startTime;
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return Boolean(origin) && new URL(origin!).origin === new URL(request.url).origin;
}

async function googleRequest(path: string, token: string, init?: RequestInit) {
  const response = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((payload as { error?: { message?: string } }).error?.message || "Google Calendar request failed.");
  return payload;
}

export const Route = createFileRoute("/api/google-calendar")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Report deployment configuration before requiring a user session so the
        // Settings screen can distinguish missing OAuth credentials from a 401.
        const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
        if (!configured) return Response.json({ configured: false, connected: false });
        let result: Awaited<ReturnType<typeof getGoogleAccount>>;
        try {
          result = await getGoogleAccount(request);
        } catch (error) {
          console.error("[google-calendar] Session/account lookup failed", error);
          return Response.json(
            { code: "SESSION_LOOKUP_FAILED", message: "The server could not verify the MoreLifeOS session or load the linked Google account." },
            { status: 500 },
          );
        }
        if ("response" in result) return result.response;
        if (!result.googleAccount) return Response.json({ configured: true, connected: false, calendarAccess: false });
        if (!hasCalendarWriteScope(result.googleAccount)) {
          return Response.json({ configured: true, connected: true, calendarAccess: false, events: { items: [] } });
        }
        const url = new URL(request.url);
        let token: string;
        try {
          token = await getAccessToken(request.headers, result.googleAccount);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Google token retrieval failed.";
          console.error("[google-calendar] Access token retrieval failed", error);
          return Response.json(
            { code: "GOOGLE_TOKEN_FAILED", configured: true, connected: true, calendarAccess: false, message },
            { status: 502 },
          );
        }
        try {
          const timeMin = url.searchParams.get("timeMin") || new Date().toISOString();
          const timeMax = url.searchParams.get("timeMax") || new Date(Date.now() + 7 * 86400000).toISOString();
          const events = await googleRequest(
            `/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=50&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
            token,
          );
          return Response.json({ configured: true, connected: true, calendarAccess: true, events });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Google Calendar API request failed.";
          console.error("[google-calendar] Google Calendar API request failed", error);
          return Response.json(
            { code: "GOOGLE_CALENDAR_API_FAILED", configured: true, connected: true, calendarAccess: false, message },
            { status: 502 },
          );
        }
      },
      POST: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return new Response("Google Calendar is not connected.", { status: 409 });
        if (!hasCalendarWriteScope(result.googleAccount)) return new Response("Grant Google Calendar event access in Settings.", { status: 403 });
        try {
          const body = await request.json() as { summary?: string; description?: string; start?: { dateTime?: string; date?: string; timeZone?: string }; end?: { dateTime?: string; date?: string; timeZone?: string } };
          if (!body.summary?.trim() || body.summary.length > 500 || !body.start || !body.end) return new Response("Event title, start and end are required (title max 500 characters).", { status: 400 });
          if (!isValidEventRange(body.start, body.end)) return new Response("Event end must be after its start.", { status: 400 });
          const token = await getAccessToken(request.headers, result.googleAccount);
          const event = await googleRequest("/calendars/primary/events", token, { method: "POST", body: JSON.stringify(body) });
          return Response.json({ event }, { status: 201 });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : "Could not create event." }, { status: 502 });
        }
      },
      PATCH: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return new Response("Google Calendar is not connected.", { status: 409 });
        if (!hasCalendarWriteScope(result.googleAccount)) return new Response("Grant Google Calendar event access in Settings.", { status: 403 });
        try {
          const body = await request.json() as { eventId?: string; summary?: string; description?: string; start?: { dateTime?: string; date?: string; timeZone?: string }; end?: { dateTime?: string; date?: string; timeZone?: string } };
          if (!body.eventId) return new Response("Event ID is required.", { status: 400 });
          if (body.summary !== undefined && (!body.summary.trim() || body.summary.length > 500)) return new Response("Event title must be between 1 and 500 characters.", { status: 400 });
          if (Boolean(body.start) !== Boolean(body.end)) return new Response("Both start and end are required when rescheduling.", { status: 400 });
          if (body.start && body.end && !isValidEventRange(body.start, body.end)) return new Response("Event end must be after its start.", { status: 400 });
          const { eventId, ...patch } = body;
          const token = await getAccessToken(request.headers, result.googleAccount);
          const event = await googleRequest(`/calendars/primary/events/${encodeURIComponent(eventId)}`, token, { method: "PATCH", body: JSON.stringify(patch) });
          return Response.json({ event });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : "Could not update event." }, { status: 502 });
        }
      },
      DELETE: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return Response.json({ ok: true });
        const url = new URL(request.url);
        const eventId = url.searchParams.get("eventId");
        try {
          if (eventId) {
            if (!hasCalendarWriteScope(result.googleAccount)) return new Response("Grant Google Calendar event access in Settings.", { status: 403 });
            const token = await getAccessToken(request.headers, result.googleAccount);
            await googleRequest(`/calendars/primary/events/${encodeURIComponent(eventId)}`, token, { method: "DELETE" });
          } else {
            // Local disconnect must succeed even if Google has already expired or revoked the token.
            try {
              const token = await getAccessToken(request.headers, result.googleAccount);
              await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" } });
            } catch {
              // The local account link is still removed below.
            }
            await db().delete(account).where(and(eq(account.id, result.googleAccount.id), eq(account.userId, result.userId)));
          }
          return Response.json({ ok: true });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : "Calendar action failed." }, { status: 502 });
        }
      },
    },
  },
});
