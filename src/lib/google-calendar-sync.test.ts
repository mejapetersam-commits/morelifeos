import { describe, expect, it } from "vitest";
import { calendarTaskId, googleEventListQuery, googleEventToTask, mergeGoogleEventsIntoTasks } from "./google-calendar-sync";
import type { PlanTask } from "./personal-os-types";

const event = {
  id: "evt-1",
  summary: "Planning session",
  description: "Quarterly planning",
  etag: "etag-1",
  updated: "2026-12-08T08:00:00.000Z",
  start: { dateTime: "2026-12-08T09:00:00+03:00", timeZone: "Africa/Nairobi" },
  end: { dateTime: "2026-12-08T10:00:00+03:00", timeZone: "Africa/Nairobi" },
};

describe("Google Calendar task mapping", () => {
  it("limits calendar queries to the requested day while supporting pagination", () => {
    const params = new URLSearchParams(googleEventListQuery({
      timeMin: "2026-12-08T00:00:00.000Z",
      timeMax: "2026-12-09T00:00:00.000Z",
      pageToken: "page-456",
    }));
    expect(params.get("maxResults")).toBe("2500");
    expect(params.get("singleEvents")).toBe("true");
    expect(params.get("showDeleted")).toBe("true");
    expect(params.get("orderBy")).toBe("startTime");
    expect(params.get("timeMin")).toBe("2026-12-08T00:00:00.000Z");
    expect(params.get("timeMax")).toBe("2026-12-09T00:00:00.000Z");
    expect(params.get("pageToken")).toBe("page-456");
    expect(params.has("syncToken")).toBe(false);
  });

  it("uses a stable calendar and event identity", () => {
    expect(calendarTaskId("primary", "evt-1")).toBe("google-calendar:primary:evt-1");
  });

  it("imports a timed event as a linked Plan task", () => {
    const task = googleEventToTask(event, "primary", "Africa/Nairobi");
    expect(task).toMatchObject({
      id: "google-calendar:primary:evt-1",
      title: "Planning session",
      dueDate: "2026-12-08",
      source: "google_calendar",
      calendarEvent: {
        calendarId: "primary",
        eventId: "evt-1",
        allDay: false,
        start: event.start.dateTime,
        end: event.end.dateTime,
      },
    });
  });

  it("derives timed task dates in the configured system timezone", () => {
    const task = googleEventToTask({
      id: "timezone-boundary",
      start: { dateTime: "2026-12-08T23:00:00-05:00", timeZone: "America/New_York" },
      end: { dateTime: "2026-12-09T00:00:00-05:00", timeZone: "America/New_York" },
    }, "primary", "Africa/Nairobi");
    expect(task?.dueDate).toBe("2026-12-09");
    expect(task?.calendarEvent.timeZone).toBe("America/New_York");
  });

  it("preserves local task completion when Google event details refresh", () => {
    const existing = {
      ...(googleEventToTask(event, "primary", "Africa/Nairobi") as PlanTask),
      done: true,
      completedAt: "2026-12-08T07:00:00.000Z",
    };
    const refreshed = googleEventToTask(
      { ...event, summary: "Updated planning session" },
      "primary",
      "Africa/Nairobi",
      existing,
    );
    expect(refreshed?.done).toBe(true);
    expect(refreshed?.completedAt).toBe(existing.completedAt);
    expect(refreshed?.title).toBe("Updated planning session");
  });

  it("maps all-day events without converting their date through UTC", () => {
    const task = googleEventToTask({
      id: "all-day",
      start: { date: "2026-12-09" },
      end: { date: "2026-12-10" },
    }, "primary", "Africa/Nairobi");
    expect(task?.dueDate).toBe("2026-12-09");
    expect(task?.calendarEvent.allDay).toBe(true);
  });

  it("imports historical events as completed using their actual end date", () => {
    const task = googleEventToTask({
      id: "past-event",
      summary: "Past appointment",
      start: { dateTime: "2020-01-10T09:00:00+03:00", timeZone: "Africa/Nairobi" },
      end: { dateTime: "2020-01-10T10:00:00+03:00", timeZone: "Africa/Nairobi" },
    }, "primary", "Africa/Nairobi");
    expect(task?.done).toBe(true);
    expect(task?.status).toBe("completed");
    expect(task?.completedAt).toBe("2020-01-10T10:00:00+03:00");
  });

  it("timestamps a multi-day all-day event on its final local day", () => {
    const task = googleEventToTask({
      id: "past-multi-day",
      start: { date: "2020-01-01" },
      end: { date: "2020-01-04" },
    }, "primary", "Africa/Nairobi");
    expect(task?.completedAt).toBe("2020-01-03T09:00:00.000Z");
  });

  it("does not duplicate events when the same page is synced twice", () => {
    const once = mergeGoogleEventsIntoTasks([], [event], "primary", "Africa/Nairobi");
    const twice = mergeGoogleEventsIntoTasks(once, [event], "primary", "Africa/Nairobi");
    expect(twice).toHaveLength(1);
    expect(twice[0].id).toBe(once[0].id);
  });

  it("keeps matching event IDs from different calendars separate and preserves manual tasks", () => {
    const manual: PlanTask = {
      id: "manual-1",
      title: "Manual task",
      dueDate: "2026-12-08",
      priority: "High",
      done: false,
    };
    const primary = mergeGoogleEventsIntoTasks([manual], [event], "primary", "Africa/Nairobi");
    const secondary = mergeGoogleEventsIntoTasks(primary, [event], "secondary", "Africa/Nairobi");
    expect(secondary).toHaveLength(3);
    expect(secondary.find((task) => task.id === manual.id)).toEqual(manual);
    expect(secondary.some((task) => task.id === "google-calendar:primary:evt-1")).toBe(true);
    expect(secondary.some((task) => task.id === "google-calendar:secondary:evt-1")).toBe(true);
  });

  it("marks an existing task cancelled when Google reports a deleted event", () => {
    const existing = googleEventToTask(event, "primary", "Africa/Nairobi") as PlanTask;
    const cancelled = googleEventToTask({
      id: "evt-1",
      status: "cancelled",
    }, "primary", "Africa/Nairobi", existing);
    expect(cancelled?.status).toBe("cancelled");
    expect(cancelled?.calendarEvent.status).toBe("cancelled");
  });
});
