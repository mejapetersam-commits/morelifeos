import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { account } from "@/lib/db/schema";
import { googleAccessTokenRequestBody, hasGoogleCalendarScopes, GOOGLE_CALENDAR_REQUIRED_SCOPES } from "@/lib/google-calendar-auth";
import { googleEventListQuery } from "@/lib/google-calendar-sync";

type CalendarEventDate = { dateTime?: string; date?: string; timeZone?: string };

class GoogleApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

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

async function getAccessToken(headers: Headers, googleAccount: typeof account.$inferSelect) {
  const result = await auth.api.getAccessToken({
    body: googleAccessTokenRequestBody(googleAccount.accountId),
    headers,
  });
  if (!result?.accessToken) throw new Error("Google access expired. Reconnect your account.");
  return result.accessToken;
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return Boolean(origin) && new URL(origin!).origin === new URL(request.url).origin;
}

function validEventRange(start?: CalendarEventDate, end?: CalendarEventDate): boolean {
  if (start?.date && end?.date) return end.date > start.date;
  if (!start?.dateTime || !end?.dateTime) return false;
  const startTime = Date.parse(start.dateTime);
  const endTime = Date.parse(end.dateTime);
  return Number.isFinite(startTime) && Number.isFinite(endTime) && endTime > startTime;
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
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } }).error?.message || "Google Calendar request failed.";
    throw new GoogleApiError(message, response.status);
  }
  return payload;
}

export const Route = createFileRoute("/api/google-calendar")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
        if (!configured) return Response.json({ configured: false, connected: false, calendarAccess: false });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) {
          return Response.json({ configured: true, connected: false, calendarAccess: false });
        }
        if (!hasGoogleCalendarScopes(result.googleAccount.scope)) {
          return Response.json({
            configured: true,
            connected: true,
            calendarAccess: false,
            requiredScopes: GOOGLE_CALENDAR_REQUIRED_SCOPES,
          });
        }
        try {
          const token = await getAccessToken(request.headers, result.googleAccount);
          const url = new URL(request.url);
          const params = new URLSearchParams({ maxResults: "250", showHidden: "true" });
          const pageToken = url.searchParams.get("pageToken");
          if (pageToken) params.set("pageToken", pageToken);
          const calendars = await googleRequest(`/users/me/calendarList?${params.toString()}`, token);
          return Response.json({
            configured: true,
            connected: true,
            calendarAccess: true,
            calendars,
          }, { headers: { "Cache-Control": "private, no-store" } });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Google Calendar connection check failed.";
          const status = error instanceof GoogleApiError ? error.status : 502;
          return Response.json({ code: "GOOGLE_CALENDAR_LIST_FAILED", message }, { status });
        }
      },
      POST: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return new Response("Google Calendar is not connected.", { status: 409 });
        if (!hasGoogleCalendarScopes(result.googleAccount.scope)) {
          return new Response("Reconnect Google Calendar and grant access to all calendars and their events.", { status: 403 });
        }

        let body: {
          action?: "sync" | "create";
          calendarId?: string;
          pageToken?: string;
          timeMin?: string;
          timeMax?: string;
          summary?: string;
          description?: string;
          start?: CalendarEventDate;
          end?: CalendarEventDate;
        };
        try {
          body = await request.json();
        } catch {
          return new Response("Invalid JSON body.", { status: 400 });
        }

        try {
          const token = await getAccessToken(request.headers, result.googleAccount);
          if (body.action === "sync") {
            if (!body.calendarId?.trim()) return new Response("Calendar ID is required.", { status: 400 });
            if (!body.timeMin || !body.timeMax || !Number.isFinite(Date.parse(body.timeMin)) || !Number.isFinite(Date.parse(body.timeMax)) || Date.parse(body.timeMax) <= Date.parse(body.timeMin)) {
              return new Response("A valid start and end range is required for today's calendar sync.", { status: 400 });
            }
            const params = googleEventListQuery({
              timeMin: body.timeMin,
              timeMax: body.timeMax,
              ...(body.pageToken ? { pageToken: body.pageToken } : {}),
            });
            const page = await googleRequest(
              `/calendars/${encodeURIComponent(body.calendarId)}/events?${params}`,
              token,
            ) as {
              items?: unknown[];
              nextPageToken?: string;
            };
            return Response.json({
              items: page.items ?? [],
              nextPageToken: page.nextPageToken,
              pageComplete: !page.nextPageToken,
            }, { headers: { "Cache-Control": "private, no-store" } });
          }

          if (body.action === "create") {
            if (!body.calendarId?.trim() || !body.summary?.trim() || body.summary.length > 500 ||
              !validEventRange(body.start, body.end)) {
              return new Response("Calendar, title, start and end are required; end must be after start.", { status: 400 });
            }
            const event = await googleRequest(
              `/calendars/${encodeURIComponent(body.calendarId)}/events`,
              token,
              {
                method: "POST",
                body: JSON.stringify({
                  summary: body.summary.trim(),
                  description: body.description,
                  start: body.start,
                  end: body.end,
                }),
              },
            );
            return Response.json({ event }, { status: 201 });
          }

          return new Response("Unsupported calendar action.", { status: 400 });
        } catch (error) {
          if (error instanceof GoogleApiError && error.status === 410 && body.action === "sync") {
            return Response.json({ code: "SYNC_TOKEN_EXPIRED", resetRequired: true }, { status: 409 });
          }
          const message = error instanceof Error ? error.message : "Google Calendar action failed.";
          const status = error instanceof GoogleApiError ? error.status : 502;
          return Response.json({ error: message }, { status });
        }
      },
      PATCH: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return new Response("Google Calendar is not connected.", { status: 409 });
        if (!hasGoogleCalendarScopes(result.googleAccount.scope)) return new Response("Reconnect Google Calendar with event access.", { status: 403 });
        try {
          const body = await request.json() as {
            calendarId?: string;
            eventId?: string;
            etag?: string;
            summary?: string;
            description?: string;
            start?: CalendarEventDate;
            end?: CalendarEventDate;
          };
          if (!body.calendarId || !body.eventId) return new Response("Calendar ID and event ID are required.", { status: 400 });
          if (body.summary !== undefined && (!body.summary.trim() || body.summary.length > 500)) {
            return new Response("Event title must be between 1 and 500 characters.", { status: 400 });
          }
          if (Boolean(body.start) !== Boolean(body.end) || (body.start && body.end && !validEventRange(body.start, body.end))) {
            return new Response("A valid start and end must be supplied together.", { status: 400 });
          }
          const { calendarId, eventId, etag, ...patch } = body;
          const token = await getAccessToken(request.headers, result.googleAccount);
          const event = await googleRequest(
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
            token,
            {
              method: "PATCH",
              ...(etag ? { headers: { "if-match": etag } } : {}),
              body: JSON.stringify(patch),
            },
          );
          return Response.json({ event });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not update Google Calendar event.";
          const status = error instanceof GoogleApiError ? error.status : 502;
          return Response.json({ error: message }, { status });
        }
      },
      DELETE: async ({ request }) => {
        if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
        const result = await getGoogleAccount(request);
        if ("response" in result) return result.response;
        if (!result.googleAccount) return Response.json({ ok: true });
        const url = new URL(request.url);
        const calendarId = url.searchParams.get("calendarId");
        const eventId = url.searchParams.get("eventId");
        if (Boolean(calendarId) !== Boolean(eventId)) {
          return new Response("Calendar ID and event ID must be supplied together.", { status: 400 });
        }
        try {
          if (calendarId && eventId) {
            if (!hasGoogleCalendarScopes(result.googleAccount.scope)) return new Response("Reconnect Google Calendar with event access.", { status: 403 });
            const token = await getAccessToken(request.headers, result.googleAccount);
            await googleRequest(
              `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
              token,
              { method: "DELETE" },
            );
          } else {
            try {
              const token = await getAccessToken(request.headers, result.googleAccount);
              await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
              });
            } catch {
              // Remove the local link even if Google has already revoked the token.
            }
            await db().delete(account).where(and(
              eq(account.id, result.googleAccount.id),
              eq(account.userId, result.userId),
            ));
          }
          return Response.json({ ok: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Calendar action failed.";
          const status = error instanceof GoogleApiError ? error.status : 502;
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
