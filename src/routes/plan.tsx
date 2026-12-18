import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader } from "@/components/finance-cards";
import { usePersonalOS, makeId, type PlanTask, type Routine, type PersonalOSData } from "@/lib/personal-os-store";
import { mergeGoogleEventsIntoTasks, type GoogleCalendarEvent } from "@/lib/google-calendar-sync";
import { useFinance } from "@/lib/finance-store";
import { addDaysToDateKey, calculateChallengeStats, calculateRoutineStreak, getDateKey, isRoutineDueOnDate } from "@/lib/execution";
import { CalendarDays, CheckSquare, Repeat2, Timer, ShieldCheck, Plus, Trash2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/plan")({ component: Plan });


function toLocalInput(value?: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function fromZonedInput(value: string, timeZone: string): string {
  const [datePart, timePart] = value.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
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

type CalendarSyncState = NonNullable<PersonalOSData["calendar"]["sync"]>;

function emptyCalendarSyncState(): CalendarSyncState {
  return { calendars: [], byCalendar: {}, ignoredEventKeys: [] };
}

function GoogleCalendarPanel({
  timezone,
  data,
  setData,
}: {
  timezone: string;
  data: PersonalOSData;
  setData: (update: PersonalOSData | ((current: PersonalOSData) => PersonalOSData)) => void;
}) {
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [calendarAccess, setCalendarAccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("Checking Google Calendar connection…");
  const [selectedCalendarId, setSelectedCalendarId] = useState("");
  const [eventTitle, setEventTitle] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const autoSyncStarted = useRef(false);

  const today = getDateKey(new Date(), timezone);
  const syncState = data.calendar.sync ?? emptyCalendarSyncState();
  const selectedCalendars = syncState.calendars.filter((calendar) => calendar.selected);
  const importedCount = data.tasks.filter((task) => task.source === "google_calendar").length;

  async function loadCalendars() {
    setLoading(true);
    try {
      const first = await fetch("/api/google-calendar", { credentials: "same-origin" });
      if (!first.ok) {
        const details = await first.json().catch(() => null) as { code?: string; message?: string; error?: string } | null;
        if (first.status === 401) throw new Error("MoreLifeOS sign-in expired. Sign in again, then refresh Calendar.");
        throw new Error(details?.message || details?.error || details?.code || `Calendar connection check failed (HTTP ${first.status}).`);
      }
      const firstData = await first.json() as {
        configured?: boolean;
        connected?: boolean;
        calendarAccess?: boolean;
        calendars?: { items?: { id: string; summary?: string; accessRole?: string; primary?: boolean }[]; nextPageToken?: string };
      };
      setConfigured(Boolean(firstData.configured));
      setConnected(Boolean(firstData.connected));
      setCalendarAccess(Boolean(firstData.calendarAccess));
      if (!firstData.connected || !firstData.calendarAccess) {
        setMessage(firstData.configured ? "Connect Google and grant the updated Calendar permissions in Settings." : "Google OAuth credentials are not configured in Vercel.");
        return;
      }

      const old = data.calendar.sync ?? emptyCalendarSyncState();
      const calendars = [...(firstData.calendars?.items ?? [])];
      let pageToken = firstData.calendars?.nextPageToken;
      while (pageToken) {
        const response = await fetch(`/api/google-calendar?pageToken=${encodeURIComponent(pageToken)}`);
        if (!response.ok) {
          const details = await response.json().catch(() => null) as { code?: string; message?: string; error?: string } | null;
          throw new Error(details?.message || details?.error || details?.code || `Could not load calendars (HTTP ${response.status}).`);
        }
        const page = await response.json() as { calendars?: { items?: typeof calendars; nextPageToken?: string } };
        calendars.push(...(page.calendars?.items ?? []));
        pageToken = page.calendars?.nextPageToken;
      }
      const descriptors = calendars.map((calendar) => {
        const previous = old.calendars.find((item) => item.id === calendar.id);
        return {
          id: calendar.id,
          summary: calendar.summary || "Untitled calendar",
          accessRole: calendar.accessRole || "reader",
          primary: calendar.primary,
          selected: previous?.selected ?? calendar.accessRole !== "freeBusyReader",
        };
      });
      const nextSync: CalendarSyncState = {
        ...old,
        calendars: descriptors,
        calendarListComplete: true,
      };
      setData((current) => ({ ...current, calendar: { ...current.calendar, sync: nextSync } }));
      setSelectedCalendarId((current) =>
        descriptors.some((item) => item.id === current && item.selected && ["owner", "writer", "writerWithoutPrivateAccess"].includes(item.accessRole))
          ? current
          : descriptors.find((item) => item.primary && item.selected && ["owner", "writer", "writerWithoutPrivateAccess"].includes(item.accessRole))?.id
            || descriptors.find((item) => item.selected && ["owner", "writer", "writerWithoutPrivateAccess"].includes(item.accessRole))?.id
            || "",
      );
      setMessage(`Found ${descriptors.length} accessible calendars. ${data.tasks.filter((task) => task.source === "google_calendar").length} calendar events are already in Plan.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Calendar connection check failed.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadCalendars(); }, []);

  function toggleCalendar(calendarId: string, selected: boolean) {
    const writable = (calendar: CalendarSyncState["calendars"][number]) =>
      ["owner", "writer", "writerWithoutPrivateAccess"].includes(calendar.accessRole);
    if (!selected && selectedCalendarId === calendarId) {
      const next = syncState.calendars.find((calendar) => calendar.id !== calendarId && calendar.selected && writable(calendar));
      setSelectedCalendarId(next?.id ?? "");
    } else if (selected && !selectedCalendarId) {
      const next = syncState.calendars.find((calendar) => calendar.id === calendarId && writable(calendar));
      if (next) setSelectedCalendarId(next.id);
    }
    setData((current) => {
      const currentSync = current.calendar.sync ?? emptyCalendarSyncState();
      return {
        ...current,
        calendar: {
          ...current.calendar,
          sync: {
            ...currentSync,
            calendars: currentSync.calendars.map((calendar) =>
              calendar.id === calendarId ? { ...calendar, selected } : calendar,
            ),
          },
        },
      };
    });
  }

  async function syncAll() {
    if (!selectedCalendars.length) {
      setMessage("Select at least one calendar to sync.");
      return;
    }
    const calendarsToSync = [...selectedCalendars];
    const selectedIds = new Set(calendarsToSync.map((calendar) => calendar.id));
    setSyncing(true);
    setMessage("Loading today's calendar events…");
    const downloaded: Array<{ calendarId: string; events: GoogleCalendarEvent[] }> = [];
    try {
      const [year, month, day] = today.split("-").map(Number);
      const nextDate = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
      const timeMin = fromZonedInput(`${today}T00:00`, timezone);
      const timeMax = fromZonedInput(`${nextDate}T00:00`, timezone);

      for (const calendar of calendarsToSync) {
        let pageToken: string | undefined;
        const eventsForCalendar: GoogleCalendarEvent[] = [];
        do {
          const response = await fetch("/api/google-calendar", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "sync",
              calendarId: calendar.id,
              timeMin,
              timeMax,
              ...(pageToken ? { pageToken } : {}),
            }),
          });
          if (!response.ok) {
            const details = await response.json().catch(() => null) as { code?: string; error?: string; message?: string } | null;
            const reason = details?.message || details?.error || details?.code || "";
            throw new Error(`Sync failed for ${calendar.summary} (HTTP ${response.status})${reason ? `: ${reason}` : "."}`);
          }
          const page = await response.json() as { items?: GoogleCalendarEvent[]; nextPageToken?: string };
          const ignoredKeys = new Set(syncState.ignoredEventKeys);
          eventsForCalendar.push(...(page.items ?? []).filter((event) => !ignoredKeys.has(`${calendar.id}/${event.id}`)));
          pageToken = page.nextPageToken;
        } while (pageToken);
        downloaded.push({ calendarId: calendar.id, events: eventsForCalendar });
      }

      // Commit only after every selected calendar and every page succeeded.
      // A failed request leaves the previous local calendar data untouched.
      setData((current) => {
        let nextTasks = current.tasks;
        const receivedEventKeys = new Set(downloaded.flatMap((batch) =>
          batch.events.map((event) => `${batch.calendarId}/${event.id}`),
        ));
        for (const batch of downloaded) {
          nextTasks = mergeGoogleEventsIntoTasks(nextTasks, batch.events, batch.calendarId, timezone)
            .filter((task) => task.source !== "google_calendar" || task.dueDate === today);
        }
        // Remove only stale same-day events from calendars that completed sync.
        // Matching existing tasks are merged first so local completion and notes survive.
        nextTasks = nextTasks.filter((task) => {
          const link = task.calendarEvent;
          if (task.source !== "google_calendar" || task.dueDate !== today || !link || !selectedIds.has(link.calendarId)) return true;
          return receivedEventKeys.has(`${link.calendarId}/${link.eventId}`);
        });
        const nextSync = {
          ...(current.calendar.sync ?? emptyCalendarSyncState()),
          byCalendar: {},
          lastSyncedAt: new Date().toISOString(),
        };
        return { ...current, tasks: nextTasks, calendar: { ...current.calendar, sync: nextSync } };
      });
      setMessage("Today's calendar events are synced to Plan. Existing data was preserved until the sync completed.");
      toast.success("Today's Google Calendar events synced to Plan.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Calendar sync failed. Try again.";
      setMessage(reason);
      toast.error(reason);
    } finally {
      setSyncing(false);
    }
  }

    // Refresh selected calendars once per local day when Plan is opened.
  // Google OAuth is user-session scoped, so this runs through the signed-in session.
  useEffect(() => {
    if (loading || !calendarAccess || selectedCalendars.length === 0 || syncing || autoSyncStarted.current) return;
    const lastSyncDay = syncState.lastSyncedAt ? getDateKey(new Date(syncState.lastSyncedAt), timezone) : "";
    autoSyncStarted.current = true;
    if (lastSyncDay !== today) void syncAll();
  }, [loading, calendarAccess, selectedCalendars.length, syncing, syncState.lastSyncedAt, today, timezone]);

  async function createEvent() {
    if (!selectedCalendarId || !eventTitle.trim() || !eventStart || !eventEnd) {
      toast.error("Choose a calendar and enter an event title, start and end.");
      return;
    }
    const start = fromZonedInput(eventStart, timezone);
    const end = fromZonedInput(eventEnd, timezone);
    if (Date.parse(end) <= Date.parse(start)) {
      toast.error("Event end must be after its start.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/google-calendar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "create",
          calendarId: selectedCalendarId,
          summary: eventTitle.trim(),
          start: { dateTime: start, timeZone: timezone },
          end: { dateTime: end, timeZone: timezone },
        }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not create calendar event.");
      setEventTitle("");
      setMessage("Event created in Google Calendar. Syncing it into Plan…");
      await syncAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create calendar event.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dashboard-card mb-5 rounded-2xl border border-border/70 bg-surface-elevated p-5 shadow-soft md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-emerald" /> Google Calendar to Plan</div>
          <p className="mt-1 text-xs text-muted-foreground">Imports only today's events from selected calendars. Your full calendar remains available in Google Calendar. Times use {timezone}.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void loadCalendars()} disabled={loading || syncing} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
          <button onClick={() => void syncAll()} disabled={!calendarAccess || syncing || loading || selectedCalendars.length === 0} className="inline-flex items-center gap-2 rounded-xl bg-emerald px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} /> {syncing ? "Syncing…" : "Sync today"}</button>
        </div>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">{message}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">{syncState.lastSyncedAt ? `Last successful sync: ${new Date(syncState.lastSyncedAt).toLocaleString(undefined, { timeZone: timezone })}` : "Automatic daily sync will run the next time Plan is opened."}</p>
      {configured && (!connected || !calendarAccess) && <button onClick={() => window.location.assign("/settings")} className="mt-3 text-xs font-semibold text-emerald underline">Connect or grant Calendar access in Settings</button>}

      {calendarAccess && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">Calendar
              <select aria-label="Calendar for new event" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={selectedCalendarId} onChange={(event) => setSelectedCalendarId(event.target.value)}>
                {syncState.calendars.filter((calendar) => calendar.selected && ["owner", "writer", "writerWithoutPrivateAccess"].includes(calendar.accessRole)).map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.summary}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">Event title
              <input aria-label="New calendar event title" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" placeholder="New calendar event…" value={eventTitle} onChange={(event) => setEventTitle(event.target.value)} />
            </label>
            <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">Start time
              <input aria-label="Calendar event start time" type="datetime-local" className="min-w-0 rounded-xl border border-input bg-background px-2 py-2 text-xs font-normal text-foreground" value={eventStart} onChange={(event) => setEventStart(event.target.value)} />
            </label>
            <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">End time
              <input aria-label="Calendar event end time" type="datetime-local" className="min-w-0 rounded-xl border border-input bg-background px-2 py-2 text-xs font-normal text-foreground" value={eventEnd} onChange={(event) => setEventEnd(event.target.value)} />
            </label>
            <button onClick={() => void createEvent()} disabled={saving || !eventTitle.trim() || !eventStart || !eventEnd || !syncState.calendars.some((calendar) => calendar.id === selectedCalendarId && calendar.selected && ["owner", "writer", "writerWithoutPrivateAccess"].includes(calendar.accessRole))} className="rounded-xl bg-emerald px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 sm:col-span-2"><Plus className="mr-1 inline h-3.5 w-3.5" /> Add event to Google Calendar</button>
          </div>

          <div className="mt-4 text-xs font-semibold text-muted-foreground">Calendars included in Plan</div>
          <p className="mt-1 text-[11px] text-muted-foreground">Select Athena, Larder Foods, or any other calendars you want to sync. You can select more than one.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {syncState.calendars.map((calendar) => (
              <label key={calendar.id} className="flex items-center gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs">
                <input type="checkbox" checked={calendar.selected} onChange={(event) => toggleCalendar(calendar.id, event.target.checked)} disabled={calendar.accessRole === "freeBusyReader"} />
                <span className="min-w-0 flex-1 truncate">{calendar.summary}{calendar.primary ? " · Primary" : ""}</span>
                <span className="text-[10px] text-muted-foreground">{calendar.accessRole}</span>
              </label>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">{importedCount} linked calendar tasks in Plan. Task completion is local. Deleting writable linked tasks deletes the Google event; read-only events are hidden from Plan only.</p>
        </>
      )}
    </section>
  );
}

function Plan() {
  const { data, setData, loaded } = usePersonalOS();
  const { state: financeState } = useFinance();
  const [calendarTimeDrafts, setCalendarTimeDrafts] = useState<Record<string, { start: string; end: string }>>({});
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskPriority, setTaskPriority] = useState<PlanTask["priority"]>("Normal");
  const [taskGoalId, setTaskGoalId] = useState("");
  const [routineTitle, setRoutineTitle] = useState("");
  const [routineCadence, setRoutineCadence] = useState("Daily");
  const [routineTime, setRoutineTime] = useState("");
  const [routineDays, setRoutineDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [commitmentTitle, setCommitmentTitle] = useState("");
  const [checkInDate, setCheckInDate] = useState("");
  const [selectedCommitments, setSelectedCommitments] = useState<string[]>([]);
  const [checkInNote, setCheckInNote] = useState("");
  const [checkInEvidence, setCheckInEvidence] = useState("");
  const update = (patch: Partial<typeof data>) => setData((current) => ({ ...current, ...patch }));

  const timezone = data.calendar.timezone || "Africa/Nairobi";
  const today = getDateKey(new Date(), timezone);
  const personalGoals = financeState.goals.filter((goal) => goal.kind === "personal");
  // Keep the Plan task list focused on actionable work. Historical, completed,
  // and cancelled records remain saved; this only changes what the list displays.
  const tasks = data.tasks
    .filter((task) =>
      !task.done &&
      task.status !== "completed" &&
      task.status !== "cancelled" &&
      (!task.dueDate || task.dueDate >= today) &&
      // Calendar appointments stay in Google Calendar; only today's events
      // are surfaced as Plan tasks to keep the task list focused.
      (task.source !== "google_calendar" || task.dueDate === today),
    )
    .sort((a, b) => (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31"));
  const completedTaskHistory = data.tasks
    .filter((task) => (task.done || task.status === "completed") &&
      task.status !== "cancelled" &&
      (task.source !== "google_calendar" || task.dueDate === today))
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 20);
  const dueToday = data.tasks.filter((task) => task.status !== "cancelled" && task.dueDate === today);
  const completedToday = dueToday.filter((task) => task.done).length;
  const dueRoutines = data.routines.filter((routine) => routine.active !== false && isRoutineDueOnDate(routine, today, data.routineCheckIns));
  const completedRoutinesToday = dueRoutines.filter((routine) => data.routineCheckIns.some((item) => item.routineId === routine.id && item.date === today && item.status === "completed")).length;
  const challengeStats = calculateChallengeStats(data.challenge, today);
  const challengeEndDate = addDaysToDateKey(data.challenge.startDate, data.challenge.duration - 1);
  const lastAllowedCheckInDate = today < challengeEndDate ? today : challengeEndDate;
  const definitionLocked = data.challenge.active || data.challenge.checkIns.length > 0;
  const selectedDateRecord = data.challenge.checkIns.find((item) => item.date === checkInDate);

  useEffect(() => {
    // One-time cleanup of the previously imported all-calendar task backlog.
    // Only today's linked events remain in MoreLifeOS; Google Calendar is unchanged.
    setData((current) => {
      const tasks = current.tasks.filter((task) => task.source !== "google_calendar" || task.dueDate === today);
      return tasks.length === current.tasks.length ? current : { ...current, tasks };
    });
  }, [today, setData]);

  useEffect(() => {
    setTaskDueDate(today);
    setCheckInDate(today);
  }, [today]);

  useEffect(() => {
    setSelectedCommitments(selectedDateRecord?.commitmentIds ?? []);
    setCheckInNote(selectedDateRecord?.note ?? "");
    setCheckInEvidence(selectedDateRecord?.evidence ?? "");
  }, [checkInDate, data.challenge.checkIns]);

  useEffect(() => {
    if (data.challenge.active && challengeStats.finished && !data.challenge.completedAt) {
      update({
        challenge: {
          ...data.challenge,
          active: false,
          completedAt: new Date().toISOString(),
        },
      });
    }
  }, [challengeStats.finished, data.challenge.active, data.challenge.completedAt]);

  function addTask() {
    const title = taskTitle.trim();
    if (!title) return;
    const task: PlanTask = {
      id: makeId(),
      title,
      description: taskDescription.trim(),
      dueDate: taskDueDate,
      priority: taskPriority,
      done: false,
      status: "open",
      goalId: taskGoalId || undefined,
      createdAt: new Date().toISOString(),
    };
    update({ tasks: [...data.tasks, task] });
    setTaskTitle("");
    setTaskDescription("");
    toast.success("Task added to your plan.");
  }

  function patchTask(id: string, patch: Partial<PlanTask>) {
    update({ tasks: data.tasks.map((task) => task.id === id ? { ...task, ...patch } : task) });
  }
  function canWriteCalendarTask(task: PlanTask): boolean {
    const role = data.calendar.sync?.calendars.find((calendar) => calendar.id === task.calendarEvent?.calendarId)?.accessRole;
    return ["owner", "writer", "writerWithoutPrivateAccess"].includes(role ?? "");
  }

  async function saveCalendarTask(task: PlanTask, timeDraft?: { start: string; end: string }) {
    const link = task.calendarEvent;
    if (!link || link.status === "cancelled" || !canWriteCalendarTask(task)) return;
    if (!task.dueDate) {
      toast.error("Set a due date before saving this calendar event.");
      return;
    }

    let start: { dateTime?: string; date?: string; timeZone?: string } | undefined;
    let end: { dateTime?: string; date?: string; timeZone?: string } | undefined;
    if (link.allDay) {
      const originalStart = link.start ?? task.dueDate;
      const originalEnd = link.end ?? addDaysToDateKey(originalStart, 1);
      if (task.dueDate !== originalStart) {
        const dayOffset = Math.max(1, Math.round(
          (Date.parse(`${originalEnd}T00:00:00Z`) - Date.parse(`${originalStart}T00:00:00Z`)) / 86400000,
        ));
        start = { date: task.dueDate };
        end = { date: addDaysToDateKey(task.dueDate, dayOffset) };
      }
    } else {
      const originalStart = toLocalInput(link.start, timezone);
      const originalEnd = toLocalInput(link.end, timezone);
      if (!originalStart || !originalEnd) {
        toast.error("This event's time could not be interpreted. Refresh Calendar and try again.");
        return;
      }
      const originalDueDate = originalStart.slice(0, 10);
      const originalEndDate = originalEnd.slice(0, 10);
      const dayOffset = Math.max(0, Math.round(
        (Date.parse(`${originalEndDate}T00:00:00Z`) - Date.parse(`${originalDueDate}T00:00:00Z`)) / 86400000,
      ));
      const startTime = timeDraft?.start ?? originalStart.slice(11, 16);
      const endTime = timeDraft?.end ?? originalEnd.slice(11, 16);
      const nextEndDate = addDaysToDateKey(task.dueDate, dayOffset);
      const nextStartLocal = `${task.dueDate}T${startTime}`;
      const nextEndLocal = `${nextEndDate}T${endTime}`;
      const nextStartIso = fromZonedInput(nextStartLocal, timezone);
      const nextEndIso = fromZonedInput(nextEndLocal, timezone);
      if (Date.parse(nextEndIso) <= Date.parse(nextStartIso)) {
        toast.error("Event end must be after its start.");
        return;
      }
      if (nextStartLocal !== originalStart || nextEndLocal !== originalEnd) {
        start = { dateTime: nextStartIso, timeZone: timezone };
        end = { dateTime: nextEndIso, timeZone: timezone };
      }
    }

    try {
      const response = await fetch("/api/google-calendar", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          calendarId: link.calendarId,
          eventId: link.eventId,
          etag: link.etag,
          summary: task.title.trim(),
          description: task.description ?? "",
          ...(start && end ? { start, end } : {}),
        }),
      });
      if (response.status === 412) throw new Error("This event changed in Google Calendar. Sync your calendars, then retry the update.");
      if (!response.ok) throw new Error((await response.text()) || "Could not update Google Calendar.");
      const payload = await response.json() as { event?: GoogleCalendarEvent };
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((item) => item.id === task.id ? {
          ...item,
          calendarEvent: {
            ...link,
            etag: payload.event?.etag ?? link.etag,
            ...(start && end ? {
              start: payload.event?.start?.dateTime ?? payload.event?.start?.date ?? (start.dateTime ?? start.date),
              end: payload.event?.end?.dateTime ?? payload.event?.end?.date ?? (end.dateTime ?? end.date),
              timeZone: timezone,
            } : {}),
          },
        } : item),
      }));
      setCalendarTimeDrafts((current) => { const next = { ...current }; delete next[task.id]; return next; });
      toast.success("Calendar event updated from Plan.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update Google Calendar.");
    }
  }

  async function deleteTask(task: PlanTask) {
    const link = task.calendarEvent;
    if (link && link.status !== "cancelled" && !canWriteCalendarTask(task)) {
      const ignoredKey = `${link.calendarId}/${link.eventId}`;
      setData((current) => {
        const sync = current.calendar.sync ?? emptyCalendarSyncState();
        return {
          ...current,
          tasks: current.tasks.filter((item) => item.id !== task.id),
          calendar: {
            ...current.calendar,
            sync: {
              ...sync,
              ignoredEventKeys: [...new Set([...sync.ignoredEventKeys, ignoredKey])],
            },
          },
        };
      });
      toast.success("Event hidden from Plan. The original remains in Google Calendar.");
      return;
    }
    if (link && link.status !== "cancelled") {
      if (!window.confirm(`Delete “${task.title}” from Google Calendar and remove it from Plan?`)) return;
      try {
        const response = await fetch(`/api/google-calendar?calendarId=${encodeURIComponent(link.calendarId)}&eventId=${encodeURIComponent(link.eventId)}`, { method: "DELETE" });
        if (!response.ok) throw new Error((await response.text()) || "Could not delete Google Calendar event.");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not delete Google Calendar event.");
        return;
      }
    }
    update({ tasks: data.tasks.filter((item) => item.id !== task.id) });
    toast.success(link ? "Calendar event and linked task deleted." : "Task deleted.");
  }

  function toggleTask(task: PlanTask, done: boolean) {
    patchTask(task.id, {
      done,
      status: done ? "completed" : "open",
      completedAt: done ? new Date().toISOString() : undefined,
    });
  }

  function updateTaskStatus(task: PlanTask, status: NonNullable<PlanTask["status"]>) {
    patchTask(task.id, {
      status,
      done: status === "completed",
      completedAt: status === "completed" ? new Date().toISOString() : undefined,
    });
  }

  function deferTask(task: PlanTask) {
    const nextDate = addDaysToDateKey(task.dueDate || today, 1);
    patchTask(task.id, {
      dueDate: nextDate,
      deferredUntil: nextDate,
      done: false,
      status: "open",
      completedAt: undefined,
    });
    toast.success(`Task deferred to ${nextDate}.`);
  }
  function addRoutine() {
    if (!routineTitle.trim() || (routineCadence === "Custom" && routineDays.length === 0)) return;
    const routine: Routine = {
      id: makeId(),
      title: routineTitle.trim(),
      cadence: routineCadence,
      time: routineTime,
      active: true,
      daysOfWeek: routineCadence === "Custom" ? routineDays : undefined,
      createdAt: new Date().toISOString(),
    };
    update({ routines: [...data.routines, routine] });
    setRoutineTitle("");
    setRoutineTime("");
    toast.success("Routine added.");
  }

  function toggleRoutineCheckIn(routine: Routine) {
    const existing = data.routineCheckIns.find((item) => item.routineId === routine.id && item.date === today);
    const nextStatus = existing?.status === "completed" ? "skipped" : "completed";
    const record = {
      id: existing?.id ?? makeId(),
      routineId: routine.id,
      date: today,
      status: nextStatus as "completed" | "skipped",
      completedAt: nextStatus === "completed" ? new Date().toISOString() : undefined,
    };
    update({
      routineCheckIns: [
        ...data.routineCheckIns.filter((item) => !(item.routineId === routine.id && item.date === today)),
        record,
      ],
    });
  }

  function addCommitment() {
    if (!commitmentTitle.trim()) return;
    update({
      challenge: {
        ...data.challenge,
        commitments: [...data.challenge.commitments, { id: makeId(), title: commitmentTitle.trim() }],
      },
    });
    setCommitmentTitle("");
  }

  function saveChallengeCheckIn() {
    if (!data.challenge.active || challengeStats.expired || data.challenge.commitments.length === 0 || !checkInDate || checkInDate < data.challenge.startDate || checkInDate > lastAllowedCheckInDate) return;
    const total = data.challenge.commitments.length;
    const status = selectedCommitments.length === total
      ? "completed"
      : selectedCommitments.length > 0
        ? "partial"
        : "missed";
    const existing = data.challenge.checkIns.find((item) => item.date === checkInDate);
    const record = {
      id: existing?.id ?? makeId(),
      date: checkInDate,
      commitmentIds: selectedCommitments,
      status: status as "completed" | "partial" | "missed",
      note: checkInNote.trim(),
      evidence: checkInEvidence.trim(),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    update({
      challenge: {
        ...data.challenge,
        checkIns: [
          ...data.challenge.checkIns.filter((item) => item.date !== checkInDate),
          record,
        ],
      },
    });
    toast.success(status === "completed" ? "Challenge day completed." : status === "partial" ? "Partial challenge check-in saved." : "Missed day recorded.");
  }

  function activateChallenge() {
    if (!data.challenge.commitments.length) return;
    const hasHistory = data.challenge.checkIns.length > 0;
    update({
      challenge: {
        ...data.challenge,
        active: true,
        startDate: hasHistory ? data.challenge.startDate : today,
        completedAt: undefined,
      },
    });
    toast.success("Challenge activated. Daily check-ins are now enabled.");
  }

  function pauseChallenge() {
    update({ challenge: { ...data.challenge, active: false } });
    toast.success("Challenge paused. Its original calendar dates remain unchanged.");
  }

  function restartChallenge() {
    update({
      challenge: {
        ...data.challenge,
        active: false,
        startDate: today,
        checkIns: [],
        completedAt: undefined,
      },
    });
    toast.success("Challenge reset. Review your rules and activate when ready.");
  }

  if (!loaded) return <AppShell><SectionHeader title="Plan" description="Your planning workspace." /><p className="text-sm text-muted-foreground">Loading your saved plan…</p></AppShell>;

  return (
    <AppShell>
      <SectionHeader title="Plan" description="Turn intentions into scheduled actions, repeatable routines and measurable commitments." />
      <GoogleCalendarPanel timezone={timezone} data={data} setData={setData} />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="text-xs text-muted-foreground">Tasks due today</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{completedToday}/{dueToday.length}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Completed today</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="text-xs text-muted-foreground">Pending tasks</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{tasks.length}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Actionable today and ahead</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="text-xs text-muted-foreground">Routine check-ins</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {completedRoutinesToday}/{dueRoutines.length}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">Completed today</div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft">
          <div className="flex items-center gap-2 font-semibold"><CheckSquare className="h-4 w-4 text-emerald" /> Tasks</div>
          <p className="mt-1 text-xs text-muted-foreground">Track due dates, priority, related goals and actual completion.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <input aria-label="New task title" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm sm:col-span-2" placeholder="What needs to get done?" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addTask()} />
            <input aria-label="Task due date" type="date" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-xs" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} />
            <select aria-label="Task priority" className="rounded-xl border border-input bg-background px-3 py-2 text-xs" value={taskPriority} onChange={(e) => setTaskPriority(e.target.value as PlanTask["priority"])}><option>Low</option><option>Normal</option><option>High</option></select>
            <select aria-label="Related personal goal" className="rounded-xl border border-input bg-background px-3 py-2 text-xs sm:col-span-2" value={taskGoalId} onChange={(e) => setTaskGoalId(e.target.value)}>
              <option value="">No linked goal</option>
              {personalGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}
            </select>
            <textarea aria-label="Task description" className="min-h-14 rounded-xl border border-input bg-background px-3 py-2 text-xs sm:col-span-2" placeholder="Optional details or next steps…" value={taskDescription} onChange={(e) => setTaskDescription(e.target.value)} />
            <button onClick={addTask} disabled={!taskTitle.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 sm:col-span-2"><Plus className="h-4 w-4" /> Add task</button>
          </div>
          <div className="mt-4 space-y-2">
            {tasks.map((task) => (
              <article key={task.id} className="rounded-xl border border-border/70 bg-background p-3">
                <div className="flex items-center gap-2">
                  <input aria-label={`Complete ${task.title}`} type="checkbox" checked={task.done} onChange={(e) => toggleTask(task, e.target.checked)} />
                  {task.source === "google_calendar" && <span className="shrink-0 rounded-md bg-emerald/10 px-1.5 py-1 text-[9px] font-semibold text-emerald">Calendar</span>}
                  <input aria-label="Edit task title" disabled={task.source === "google_calendar" && !canWriteCalendarTask(task)} className={`min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none disabled:opacity-70 ${task.done ? "text-muted-foreground line-through" : ""}`} value={task.title} onChange={(e) => patchTask(task.id, { title: e.target.value })} />
                  <button aria-label={`Delete ${task.title}`} onClick={() => void deleteTask(task)} className="text-muted-foreground hover:text-coral"><Trash2 className="h-4 w-4" /></button>
                </div>
                {task.description !== undefined && <textarea aria-label={`Details for ${task.title}`} className="mt-2 min-h-10 w-full rounded-lg bg-surface px-2.5 py-2 text-xs outline-none" placeholder="Add details…" value={task.description} onChange={(e) => patchTask(task.id, { description: e.target.value })} />}
                {task.source === "google_calendar" && !canWriteCalendarTask(task) && <div className="mt-2 text-[10px] text-muted-foreground">Read-only Google Calendar. Title and date are locked; notes and task completion stay local.</div>}
                {task.calendarEvent && <div className="mt-2 text-[10px] text-muted-foreground">
                  {task.calendarEvent.allDay ? "All-day event" : task.calendarEvent.start && task.calendarEvent.end
                    ? `${new Date(task.calendarEvent.start).toLocaleTimeString(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" })} – ${new Date(task.calendarEvent.end).toLocaleTimeString(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" })}`
                    : "Calendar event"}
                  {" · "}{data.calendar.sync?.calendars.find((calendar) => calendar.id === task.calendarEvent?.calendarId)?.summary ?? "Google Calendar"}
                </div>}
                {task.calendarEvent && !task.calendarEvent.allDay && canWriteCalendarTask(task) && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">Start time
                      <input aria-label={`Start time for ${task.title}`} type="time" className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs font-normal text-foreground" value={calendarTimeDrafts[task.id]?.start ?? toLocalInput(task.calendarEvent.start, timezone).slice(11, 16)} onChange={(event) => setCalendarTimeDrafts((current) => ({ ...current, [task.id]: { start: event.target.value, end: current[task.id]?.end ?? toLocalInput(task.calendarEvent?.end, timezone).slice(11, 16) } }))} />
                    </label>
                    <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">End time
                      <input aria-label={`End time for ${task.title}`} type="time" className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs font-normal text-foreground" value={calendarTimeDrafts[task.id]?.end ?? toLocalInput(task.calendarEvent.end, timezone).slice(11, 16)} onChange={(event) => setCalendarTimeDrafts((current) => ({ ...current, [task.id]: { start: current[task.id]?.start ?? toLocalInput(task.calendarEvent?.start, timezone).slice(11, 16), end: event.target.value } }))} />
                    </label>
                  </div>
                )}
                <div className="mt-2 grid gap-2 sm:grid-cols-4">
                  <input aria-label={`Due date for ${task.title}`} type="date" disabled={task.source === "google_calendar" && !canWriteCalendarTask(task)} className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs disabled:opacity-70" value={task.dueDate} onChange={(e) => patchTask(task.id, { dueDate: e.target.value })} />
                  <select aria-label={`Priority for ${task.title}`} className="rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={task.priority} onChange={(e) => patchTask(task.id, { priority: e.target.value as PlanTask["priority"] })}><option>Low</option><option>Normal</option><option>High</option></select>
                  <select aria-label={`Status for ${task.title}`} className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={task.status ?? (task.done ? "completed" : "open")} onChange={(e) => updateTaskStatus(task, e.target.value as NonNullable<PlanTask["status"]>)}>
                    <option value="open">Open</option><option value="in_progress">In progress</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
                  </select>
                  <select aria-label={`Linked goal for ${task.title}`} className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={task.goalId ?? ""} onChange={(e) => patchTask(task.id, { goalId: e.target.value || undefined })}>
                    <option value="">No linked goal</option>
                    {personalGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}
                  </select>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                  <span>{task.done ? `Completed ${task.completedAt ? new Date(task.completedAt).toLocaleString() : ""}` : task.status === "cancelled" ? "Cancelled" : task.dueDate && task.dueDate < today ? "Overdue" : task.dueDate === today ? "Due today" : "Open"}</span>
                  <div className="flex items-center gap-3">
                    {task.calendarEvent && task.calendarEvent.status !== "cancelled" && canWriteCalendarTask(task) && <button onClick={() => void saveCalendarTask(task, calendarTimeDrafts[task.id])} className="font-semibold text-emerald hover:underline">Save event to Google</button>}
                    {!task.done && task.status !== "cancelled" && <button onClick={() => deferTask(task)} className="font-semibold text-sage hover:underline">Defer 1 day</button>}
                  </div>
                </div>
              </article>
            ))}
            {tasks.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No pending tasks. You’re up to date.</p>}
          </div>
          {completedTaskHistory.length > 0 && (
            <div className="mt-5 border-t border-border/70 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-muted-foreground">Completed tasks</h3>
                <span className="text-[10px] text-muted-foreground">Latest {completedTaskHistory.length}</span>
              </div>
              <div className="space-y-2">
                {completedTaskHistory.map((task) => (
                  <div key={task.id} className="flex items-center gap-2 rounded-xl bg-sage/5 px-3 py-2">
                    <CheckSquare className="h-4 w-4 shrink-0 text-sage" />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground line-through">{task.title}</span>
                    <button type="button" onClick={() => toggleTask(task, false)} className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-semibold text-sage hover:bg-accent">Reopen</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft">
          <div className="flex items-center gap-2 font-semibold"><Repeat2 className="h-4 w-4 text-emerald" /> Routines</div>
          <p className="mt-1 text-xs text-muted-foreground">Record daily check-ins and build a consistency history.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_110px_110px_auto]">
            <input aria-label="New routine title" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm" placeholder="e.g. Morning walk" value={routineTitle} onChange={(e) => setRoutineTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addRoutine()} />
            <select aria-label="New routine cadence" className="rounded-xl border border-input bg-background px-2 py-2 text-xs" value={routineCadence} onChange={(e) => setRoutineCadence(e.target.value)}><option>Daily</option><option>Weekdays</option><option>Weekly</option><option>Custom</option></select>
            <input aria-label="New routine time" type="time" className="min-w-0 rounded-xl border border-input bg-background px-2 py-2 text-xs" value={routineTime} onChange={(e) => setRoutineTime(e.target.value)} />
            <button onClick={addRoutine} disabled={!routineTitle.trim() || (routineCadence === "Custom" && routineDays.length === 0)} className="rounded-xl bg-emerald px-3 text-white disabled:opacity-40"><Plus className="h-4 w-4" /></button>
          </div>
          {routineCadence === "Custom" && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => (
                <button key={day} type="button" onClick={() => setRoutineDays((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index])} className={`rounded-lg px-2.5 py-1.5 text-[10px] font-semibold ${routineDays.includes(index) ? "bg-emerald text-white" : "bg-accent text-muted-foreground"}`}>{day}</button>
              ))}
              {routineDays.length === 0 && <span className="self-center text-[10px] text-coral">Choose at least one day.</span>}
            </div>
          )}
          <div className="mt-3 space-y-2">
            {data.routines.map((routine) => {
              const checked = data.routineCheckIns.some((item) => item.routineId === routine.id && item.date === today && item.status === "completed");
              const dueToday = isRoutineDueOnDate(routine, today, data.routineCheckIns);
              const streak = calculateRoutineStreak(data.routineCheckIns, routine, today);
              return (
                <article key={routine.id} className="rounded-xl border border-border/70 bg-background p-3">
                  <div className="flex items-center gap-2">
                    <input aria-label={`Complete routine ${routine.title} today`} type="checkbox" checked={checked} disabled={routine.active === false || !dueToday} onChange={() => toggleRoutineCheckIn(routine)} />
                    <input aria-label="Edit routine title" className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none" value={routine.title} onChange={(e) => update({ routines: data.routines.map((item) => item.id === routine.id ? { ...item, title: e.target.value } : item) })} />
                    <span className="text-[10px] text-muted-foreground">{routine.active === false ? "Paused" : !dueToday ? "Not due today" : `${streak} day streak`}</span>
                    <button aria-label={`Delete routine ${routine.title}`} onClick={() => update({ routines: data.routines.filter((item) => item.id !== routine.id), routineCheckIns: data.routineCheckIns.filter((item) => item.routineId !== routine.id) })} className="text-muted-foreground hover:text-coral"><Trash2 className="h-4 w-4" /></button>
                  </div>
                  <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2">
                    <select aria-label="Routine cadence" className="rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={routine.cadence} onChange={(e) => update({ routines: data.routines.map((item) => item.id === routine.id ? { ...item, cadence: e.target.value, daysOfWeek: e.target.value === "Custom" ? (item.daysOfWeek?.length ? item.daysOfWeek : [1, 2, 3, 4, 5]) : item.daysOfWeek } : item) })}><option>Daily</option><option>Weekdays</option><option>Weekly</option><option>Custom</option></select>
                    <input aria-label="Routine time" type="time" className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={routine.time} onChange={(e) => update({ routines: data.routines.map((item) => item.id === routine.id ? { ...item, time: e.target.value } : item) })} />
                    <button onClick={() => update({ routines: data.routines.map((item) => item.id === routine.id ? { ...item, active: item.active === false } : item) })} className="rounded-lg border border-border px-2 py-2 text-[10px]">{routine.active === false ? "Paused" : "Active"}</button>
                  </div>
                  {routine.cadence === "Custom" && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => (
                        <button key={day} type="button" onClick={() => update({ routines: data.routines.map((item) => item.id === routine.id ? { ...item, daysOfWeek: (item.daysOfWeek ?? []).includes(index) ? (item.daysOfWeek ?? []).filter((value) => value !== index) : [...(item.daysOfWeek ?? []), index] } : item) })} className={`rounded-lg px-2.5 py-1.5 text-[10px] font-semibold ${routine.daysOfWeek?.includes(index) ? "bg-emerald text-white" : "bg-accent text-muted-foreground"}`}>{day}</button>
                      ))}
                      {(routine.daysOfWeek?.length ?? 0) === 0 && <span className="self-center text-[10px] text-coral">Choose at least one day.</span>}
                    </div>
                  )}
                </article>
              );
            })}
            {data.routines.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No routines yet. Add the habits you want to repeat.</p>}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft">
          <div className="flex items-center gap-2 font-semibold"><Timer className="h-4 w-4 text-emerald" /> Focus sessions</div>
          <p className="mt-1 text-xs text-muted-foreground">Set the number of focused sessions you aim for each day.</p>
          <label className="mt-4 block text-xs font-medium">Daily focus target<input type="number" min="1" max="12" className="mt-1 w-28 rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.focusTarget} onChange={(e) => update({ focusTarget: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} /></label>
          <p className="mt-2 text-xs text-muted-foreground">This is a target, not a tracked focus-time metric. We will not report focus sessions as completed until actual sessions are recorded.</p>
        </section>

        <section className="rounded-2xl border border-border bg-surface-elevated p-5 shadow-soft">
          <div className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-emerald" /> Consistency Challenge</div>
          <p className="mt-1 text-xs text-muted-foreground">Set commitments, record evidence and track your actual consistency.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">Challenge name<input className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.challenge.name} disabled={definitionLocked} onChange={(e) => update({ challenge: { ...data.challenge, name: e.target.value } })} /></label>
            <label className="text-xs font-medium">Duration in days<input type="number" min="1" max="365" className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.challenge.duration} disabled={definitionLocked} onChange={(e) => update({ challenge: { ...data.challenge, duration: Math.max(1, Math.min(365, Number(e.target.value) || 1)) } })} /></label>
            <label className="text-xs font-medium">Start date<input type="date" disabled={definitionLocked} className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.challenge.startDate} onChange={(e) => update({ challenge: { ...data.challenge, startDate: e.target.value } })} /></label>
            <label className="text-xs font-medium">Missed-day rule<select className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.challenge.missedDayRule} disabled={definitionLocked} onChange={(e) => update({ challenge: { ...data.challenge, missedDayRule: e.target.value as PersonalOSData["challenge"]["missedDayRule"] } })}><option value="break_streak">Missed day breaks streak</option><option value="allow_one_recovery">Allow one recovery day</option><option value="restart">Restart after a missed day</option></select></label>
          </div>
          {data.challenge.missedDayRule === "allow_one_recovery" && <label className="mt-3 block text-xs font-medium">Recovery days allowed<input type="number" min="0" max="5" className="mt-1 w-28 rounded-xl border border-input bg-background px-3 py-2 text-sm" value={data.challenge.recoveryDaysAllowed} disabled={definitionLocked} onChange={(e) => update({ challenge: { ...data.challenge, recoveryDaysAllowed: Math.max(0, Math.min(5, Number(e.target.value) || 0)) } })} /></label>}
          <div className="mt-4 flex gap-2"><input className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm" placeholder="Add a daily commitment…" disabled={definitionLocked} value={commitmentTitle} onChange={(e) => setCommitmentTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCommitment()} /><button onClick={addCommitment} disabled={definitionLocked || !commitmentTitle.trim()} className="rounded-xl bg-emerald px-3 text-white disabled:opacity-40"><Plus className="h-4 w-4" /></button></div>
          <div className="mt-3 space-y-2">
            {data.challenge.commitments.map((item) => <div key={item.id} className="flex items-center gap-2 rounded-xl bg-background px-3 py-2"><input className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={item.title} disabled={definitionLocked} onChange={(e) => update({ challenge: { ...data.challenge, commitments: data.challenge.commitments.map((c) => c.id === item.id ? { ...c, title: e.target.value } : c) } })} /><button aria-label={`Delete commitment ${item.title}`} disabled={definitionLocked} onClick={() => update({ challenge: { ...data.challenge, commitments: data.challenge.commitments.filter((c) => c.id !== item.id) } })} className="text-muted-foreground hover:text-coral"><Trash2 className="h-4 w-4" /></button></div>)}
            {data.challenge.commitments.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">Add at least one commitment before activating the challenge.</p>}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              ["Completed", challengeStats.completedDays],
              ["Partial", challengeStats.partialDays],
              ["Current streak", challengeStats.currentStreak],
              ["Best streak", challengeStats.longestStreak],
              ["Missed", challengeStats.missedDays],
            ].map(([label, value]) => <div key={label} className="rounded-xl bg-background p-3"><div className="text-[10px] text-muted-foreground">{label}</div><div className="mt-1 text-lg font-semibold tabular-nums">{value}</div></div>)}
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs"><span>Challenge completion</span><span className="font-semibold tabular-nums">{challengeStats.completionRate}%</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-accent"><div className="h-full rounded-full bg-emerald" style={{ width: `${challengeStats.completionRate}%` }} /></div>
            <p className="mt-1 text-[10px] text-muted-foreground">{challengeStats.elapsedDays} of {data.challenge.duration} days elapsed · {challengeStats.daysRemaining} remaining</p>
          </div>
          {challengeStats.failed && <p className="mt-3 rounded-lg bg-coral/10 p-3 text-xs text-coral">This challenge has failed under its restart rule. Restart it to begin a new run.</p>}
          {challengeStats.expired && <p className="mt-3 rounded-lg bg-accent p-3 text-xs text-muted-foreground">This challenge period has ended before all days were completed. Review your progress or restart it.</p>}
          {challengeStats.finished && <p className="mt-3 rounded-lg bg-emerald/10 p-3 text-xs text-emerald">Challenge completed. All days were recorded as completed.</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{challengeStats.expired ? "Challenge ended" : data.challenge.active ? "Challenge active" : "Challenge paused"}</span>
            {challengeStats.failed || challengeStats.expired ? (
              <button onClick={restartChallenge} className="rounded-xl bg-emerald px-4 py-2 text-xs font-semibold text-white">Restart challenge</button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button disabled={!data.challenge.commitments.length || challengeStats.finished} onClick={() => data.challenge.active ? pauseChallenge() : activateChallenge()} className="rounded-xl bg-emerald px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">{data.challenge.active ? "Pause challenge" : data.challenge.checkIns.length ? "Resume challenge" : "Activate challenge"}</button>
                {!data.challenge.active && data.challenge.checkIns.length > 0 && <button onClick={restartChallenge} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold">Restart from today</button>}
              </div>
            )}
          </div>
          {data.challenge.active && !challengeStats.finished && !challengeStats.failed && !challengeStats.expired && (
            <div className="mt-5 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">Daily check-in</div>
                <input aria-label="Challenge check-in date" type="date" max={lastAllowedCheckInDate} min={data.challenge.startDate} className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs" value={checkInDate} onChange={(e) => setCheckInDate(e.target.value)} />
              </div>
              <div className="mt-3 space-y-2">
                {data.challenge.commitments.map((item) => <label key={item.id} className="flex items-center gap-2 rounded-lg bg-background px-3 py-2 text-xs"><input type="checkbox" checked={selectedCommitments.includes(item.id)} onChange={(e) => setSelectedCommitments((current) => e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />{item.title}</label>)}
              </div>
              <textarea className="mt-3 min-h-14 w-full rounded-lg border border-input bg-background px-3 py-2 text-xs" placeholder="What happened today? Add a short note…" value={checkInNote} onChange={(e) => setCheckInNote(e.target.value)} />
              <input className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2 text-xs" placeholder="Evidence or proof (optional link or note)" value={checkInEvidence} onChange={(e) => setCheckInEvidence(e.target.value)} />
              <button onClick={saveChallengeCheckIn} className="mt-3 w-full rounded-xl bg-emerald px-4 py-2.5 text-xs font-semibold text-white">Save daily check-in</button>
              {selectedDateRecord && <p className="mt-2 text-[10px] text-muted-foreground">Existing check-in: {selectedDateRecord.status}. Saving will update this date, not create a duplicate.</p>}
            </div>
          )}
        </section>
      </div>
      <p className="mt-5 text-xs text-muted-foreground">Tasks, routines, challenge check-ins and evidence are saved with your account when signed in. Daily dates use {timezone}.</p>
    </AppShell>
  );
}
