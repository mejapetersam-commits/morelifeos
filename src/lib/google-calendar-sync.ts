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
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function zonedNoonIso(dateKeyValue: string, timezone: string): string {
  const [year, month, day] = dateKeyValue.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, 12, 0);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));
    const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - instant;
  };
  let instant = targetUtc;
  for (let attempt = 0; attempt < 3; attempt++) instant = targetUtc - offsetAt(instant);
  return new Date(instant).toISOString();
}

function previousDateKey(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function eventHasEnded(event: GoogleCalendarEvent, timezone: string): boolean {
  if (event.end?.date) {
    const today = dateKey({ dateTime: new Date().toISOString(), timeZone: timezone }, timezone);
    return event.end.date <= today;
  }
  return Boolean(event.end?.dateTime && Date.parse(event.end.dateTime) <= Date.now());
}

export function googleEventListQuery(cursor: { pageToken?: string; timeMin: string; timeMax: string }): string {
  const params = new URLSearchParams({
    maxResults: "2500",
    singleEvents: "true",
    showDeleted: "true",
    timeMin: cursor.timeMin,
    timeMax: cursor.timeMax,
    orderBy: "startTime",
  });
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
      source: "google_calendar",
      status: "cancelled",
      calendarEvent: { ...linked, status: "cancelled" },
    };
  }
  if (!event.start || !event.end) return null;
  const dueDate = dateKey(event.start, timezone);
  if (!dueDate) return null;

  const allDay = Boolean(event.start.date && event.end.date);
  const status = event.status ?? "confirmed";
  const ended = eventHasEnded(event, timezone);
  const done = existing?.done ?? ended;
  const taskStatus = existing?.status ?? (ended ? "completed" : "open");
  const completedAt = existing?.completedAt ?? (ended
    ? event.end.dateTime ?? (event.end.date ? zonedNoonIso(previousDateKey(event.end.date), timezone) : undefined)
    : undefined);
  const task: CalendarTask = {
    ...(existing ?? {
      id: calendarTaskId(calendarId, event.id),
      priority: "Normal" as const,
      done,
      status: taskStatus,
      completedAt,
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
    done,
    status: taskStatus,
    ...(completedAt ? { completedAt } : {}),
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
  const existingByEvent = new Map<string, PlanTask>(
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
