import type { PlanTask } from "./personal-os-types";

export type GoogleCalendarEvent = {
  id: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  description?: string;
  etag?: string;
  updated?: string;
  recurringEventId?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
};

export type CalendarTask = PlanTask & {
  source: "google_calendar";
  calendarEvent: {
    calendarId: string;
    eventId: string;
    etag?: string;
    recurringEventId?: string;
    status: "confirmed" | "tentative" | "cancelled";
    allDay: boolean;
    start?: string;
    end?: string;
    timeZone?: string;
    googleUpdatedAt?: string;
  };
};

function dateKey(value: GoogleCalendarEvent["start"], timezone: string): string {
  if (value?.date) return value.date;
  if (!value?.dateTime) return "";
  const date = new Date(value.dateTime);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: value.timeZone || timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function googleEventListQuery(cursor: { pageToken?: string; syncToken?: string } = {}): string {
  const params = new URLSearchParams({
    maxResults: "2500",
    singleEvents: "true",
    showDeleted: "true",
  });
  if (cursor.syncToken) params.set("syncToken", cursor.syncToken);
  if (cursor.pageToken) params.set("pageToken", cursor.pageToken);
  return params.toString();
}

export function calendarTaskId(calendarId: string, eventId: string): string {
  return `google-calendar:${calendarId}:${eventId}`;
}

export function googleEventToTask(
  event: GoogleCalendarEvent,
  calendarId: string,
  timezone: string,
  existing?: PlanTask,
): CalendarTask | null {
  if (!event.id) return null;
  if (event.status === "cancelled") {
    if (!existing) return null;
    const linked = (existing as Partial<CalendarTask>).calendarEvent;
    if (!linked || linked.calendarId !== calendarId || linked.eventId !== event.id) return null;
    return {
      ...existing,
      status: "cancelled",
      calendarEvent: { ...linked, status: "cancelled" },
    };
  }
  if (!event.start || !event.end) return null;
  const dueDate = dateKey(event.start, timezone);
  if (!dueDate) return null;

  const allDay = Boolean(event.start.date && event.end.date);
  const status = event.status ?? "confirmed";
  const task: CalendarTask = {
    ...(existing ?? {
      id: calendarTaskId(calendarId, event.id),
      priority: "Normal" as const,
      done: false,
      createdAt: new Date().toISOString(),
    }),
    id: existing?.id ?? calendarTaskId(calendarId, event.id),
    title: event.summary?.trim() || "(Untitled calendar event)",
    description: event.description ?? "",
    dueDate,
    source: "google_calendar",
    calendarEvent: {
      calendarId,
      eventId: event.id,
      etag: event.etag,
      recurringEventId: event.recurringEventId,
      status,
      allDay,
      start: event.start.dateTime ?? event.start.date,
      end: event.end.dateTime ?? event.end.date,
      timeZone: event.start.timeZone ?? event.end.timeZone ?? timezone,
      googleUpdatedAt: event.updated,
    },
    ...(status === "cancelled" ? { status: "cancelled" as const } : {}),
  };
  return task;
}

/** Idempotently merges a page of Google events into the existing Plan task list. */
export function mergeGoogleEventsIntoTasks(
  tasks: PlanTask[],
  events: GoogleCalendarEvent[],
  calendarId: string,
  timezone: string,
): PlanTask[] {
  const merged = new Map(tasks.map((task) => [task.id, task]));
  const existingByEvent = new Map(
    tasks.flatMap((task) => {
      const linked = (task as Partial<CalendarTask>).calendarEvent;
      return linked?.calendarId && linked.eventId
        ? [[`${linked.calendarId}/${linked.eventId}`, task] as const]
        : [];
    }),
  );

  for (const event of events) {
    const key = `${calendarId}/${event.id}`;
    const existing = existingByEvent.get(key);
    const task = googleEventToTask(event, calendarId, timezone, existing);
    if (!task) continue;
    merged.set(task.id, task);
  }
  return Array.from(merged.values());
}
