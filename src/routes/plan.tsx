import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader } from "@/components/finance-cards";
import { usePersonalOS, makeId, type PlanTask, type Routine, type PersonalOSData } from "@/lib/personal-os-store";
import { useFinance } from "@/lib/finance-store";
import { addDaysToDateKey, calculateChallengeStats, calculateRoutineStreak, getDateKey, isRoutineDueOnDate } from "@/lib/execution";
import { CalendarDays, CheckSquare, Repeat2, Timer, ShieldCheck, Plus, Trash2, RefreshCw, Pencil, X, Check } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/plan")({ component: Plan });


type GoogleEvent = {
  id: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

function toLocalInput(value?: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "00";
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
  } catch {
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
  }
}

function fromZonedInput(value: string, timeZone: string): string {
  const [datePart, timePart] = value.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(instant));
    const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
    const representedAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
    return representedAsUtc - instant;
  };
  let instant = targetUtc;
  for (let attempt = 0; attempt < 3; attempt++) instant = targetUtc - offsetAt(instant);
  return new Date(instant).toISOString();
}

function GoogleCalendarPanel({ timezone }: { timezone: string }) {
  const [events, setEvents] = useState<GoogleEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [calendarAccess, setCalendarAccess] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");

  async function loadEvents() {
    setLoading(true);
    try {
      const response = await fetch("/api/google-calendar");
      const data = await response.json() as { configured?: boolean; connected?: boolean; calendarAccess?: boolean; events?: { items?: GoogleEvent[] }; error?: string };
      setConfigured(Boolean(data.configured));
      setConnected(Boolean(data.connected));
      setCalendarAccess(Boolean(data.calendarAccess));
      setEvents(data.events?.items ?? []);
      if (data.error) toast.error(data.error);
    } catch {
      toast.error("Could not load Google Calendar.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadEvents(); }, []);

  async function createEvent() {
    if (!title.trim() || !start || !end) {
      toast.error("Add an event title, start and end time.");
      return;
    }
    if (new Date(end).getTime() <= new Date(start).getTime()) {
      toast.error("The event end must be after its start.");
      return;
    }
    const startIso = fromZonedInput(start, timezone);
    const endIso = fromZonedInput(end, timezone);
    const duplicate = events.some((event) => {
      const eventStart = event.start?.dateTime;
      const eventEnd = event.end?.dateTime;
      if (!eventStart || !eventEnd) return false;
      return (event.summary ?? "").trim().toLowerCase() === title.trim().toLowerCase() &&
        Date.parse(eventStart) === Date.parse(startIso) &&
        Date.parse(eventEnd) === Date.parse(endIso);
    });
    if (duplicate) {
      toast.info("An event with the same title and time already exists.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/google-calendar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: title.trim(),
          start: { dateTime: startIso, timeZone: timezone },
          end: { dateTime: endIso, timeZone: timezone },
        }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not create event.");
      setTitle("");
      toast.success("Event added to Google Calendar.");
      await loadEvents();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create event.");
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit(event: GoogleEvent) {
    if (!editTitle.trim() || !editStart || !editEnd) return;
    if (new Date(editEnd).getTime() <= new Date(editStart).getTime()) {
      toast.error("The event end must be after its start.");
      return;
    }
    try {
      const response = await fetch("/api/google-calendar", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: event.id, summary: editTitle.trim(), start: { dateTime: fromZonedInput(editStart, timezone), timeZone: timezone }, end: { dateTime: fromZonedInput(editEnd, timezone), timeZone: timezone } }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not update event.");
      setEditing(null);
      toast.success("Calendar event updated.");
      await loadEvents();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update event.");
    }
  }

  async function deleteEvent(event: GoogleEvent) {
    if (!window.confirm(`Delete “${event.summary || "this event"}” from Google Calendar?`)) return;
    try {
      const response = await fetch(`/api/google-calendar?eventId=${encodeURIComponent(event.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not delete event.");
      toast.success("Event deleted.");
      await loadEvents();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete event.");
    }
  }

  return (
    <section className="dashboard-card mb-5 rounded-2xl border border-border/70 bg-surface-elevated p-5 shadow-soft md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-emerald" /> Google Calendar</div>
          <p className="mt-1 text-xs text-muted-foreground">Your live schedule. Changes here are written back to Google Calendar. Times use {timezone}.</p>
        </div>
        <button onClick={() => void loadEvents()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
      </div>

      {!configured ? (
        <p className="mt-4 rounded-xl bg-accent/60 p-4 text-xs text-muted-foreground">Google OAuth credentials are not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel, then connect Calendar in Settings.</p>
      ) : !connected ? (
        <p className="mt-4 rounded-xl bg-accent/60 p-4 text-xs text-muted-foreground">Connect your Google account in Settings to load and manage your events here.</p>
      ) : !calendarAccess ? (
        <div className="mt-4 rounded-xl bg-accent/60 p-4 text-xs text-muted-foreground">Your Google account is connected, but calendar event permission has not been granted yet.<button onClick={() => window.location.assign("/settings")} className="ml-1 font-semibold text-emerald underline">Grant access in Settings</button></div>
      ) : (
        <>
          <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <input aria-label="New event title" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2.5 text-sm" placeholder="New event…" value={title} onChange={(e) => setTitle(e.target.value)} />
            <input aria-label="Event start" type="datetime-local" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2.5 text-xs" value={start} onChange={(e) => setStart(e.target.value)} />
            <input aria-label="Event end" type="datetime-local" className="min-w-0 rounded-xl border border-input bg-background px-3 py-2.5 text-xs" value={end} onChange={(e) => setEnd(e.target.value)} />
            <button onClick={() => void createEvent()} disabled={saving} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50"><Plus className="h-3.5 w-3.5" /> Add</button>
          </div>
          <div className="mt-4 divide-y divide-border/60">
            {loading ? <p className="py-5 text-center text-xs text-muted-foreground">Loading events…</p> : events.length === 0 ? <p className="py-5 text-center text-xs text-muted-foreground">No upcoming events in the next seven days.</p> : events.map((event) => (
              <div key={event.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  {editing === event.id ? (
                    <div className="flex gap-2">
                      <input autoFocus className="min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                      <button aria-label="Save event title" onClick={() => void saveEdit(event)} className="text-emerald"><Check className="h-4 w-4" /></button>
                      <button aria-label="Cancel edit" onClick={() => setEditing(null)} className="text-muted-foreground"><X className="h-4 w-4" /></button>
                    </div>
                  ) : (
                    <div className="truncate text-sm font-semibold">{event.summary || "(Untitled event)"}</div>
                  )}
                  <div className="mt-1 text-[11px] text-muted-foreground">{event.start?.dateTime ? new Date(event.start.dateTime).toLocaleString(undefined, { timeZone: timezone }) : event.start?.date || "Time not set"}</div>
                </div>
                {editing !== event.id && <div className="flex items-center gap-2"><button aria-label="Edit event" onClick={() => { setEditing(event.id); setEditTitle(event.summary || ""); setEditStart(toLocalInput(event.start?.dateTime, timezone)); setEditEnd(toLocalInput(event.end?.dateTime, timezone)); }} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><Pencil className="h-3.5 w-3.5" /></button><button aria-label="Delete event" onClick={() => void deleteEvent(event)} className="rounded-lg p-2 text-muted-foreground hover:bg-coral/10 hover:text-coral"><Trash2 className="h-3.5 w-3.5" /></button></div>}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Plan() {
  const { data, setData, loaded } = usePersonalOS();
  const { state: financeState } = useFinance();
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
  const tasks = [...data.tasks].sort((a, b) => {
    if (a.status === "cancelled" && b.status !== "cancelled") return 1;
    if (b.status === "cancelled" && a.status !== "cancelled") return -1;
    if (a.done !== b.done) return Number(a.done) - Number(b.done);
    return (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31");
  });
  const dueToday = data.tasks.filter((task) => task.status !== "cancelled" && task.dueDate === today);
  const completedToday = dueToday.filter((task) => task.done).length;
  const overdue = data.tasks.filter((task) => !task.done && task.status !== "cancelled" && task.dueDate && task.dueDate < today).length;
  const dueRoutines = data.routines.filter((routine) => routine.active !== false && isRoutineDueOnDate(routine, today, data.routineCheckIns));
  const completedRoutinesToday = dueRoutines.filter((routine) => data.routineCheckIns.some((item) => item.routineId === routine.id && item.date === today && item.status === "completed")).length;
  const challengeStats = calculateChallengeStats(data.challenge, today);
  const challengeEndDate = addDaysToDateKey(data.challenge.startDate, data.challenge.duration - 1);
  const lastAllowedCheckInDate = today < challengeEndDate ? today : challengeEndDate;
  const definitionLocked = data.challenge.active || data.challenge.checkIns.length > 0;
  const selectedDateRecord = data.challenge.checkIns.find((item) => item.date === checkInDate);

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
      <GoogleCalendarPanel timezone={timezone} />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="text-xs text-muted-foreground">Tasks due today</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{completedToday}/{dueToday.length}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Completed today</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface-elevated p-4">
          <div className="text-xs text-muted-foreground">Overdue tasks</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{overdue}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Open past their due date</div>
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
                  <input aria-label="Edit task title" className={`min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none ${task.done ? "text-muted-foreground line-through" : ""}`} value={task.title} onChange={(e) => patchTask(task.id, { title: e.target.value })} />
                  <button aria-label={`Delete ${task.title}`} onClick={() => update({ tasks: data.tasks.filter((item) => item.id !== task.id) })} className="text-muted-foreground hover:text-coral"><Trash2 className="h-4 w-4" /></button>
                </div>
                {task.description !== undefined && <textarea aria-label={`Details for ${task.title}`} className="mt-2 min-h-10 w-full rounded-lg bg-surface px-2.5 py-2 text-xs outline-none" placeholder="Add details…" value={task.description} onChange={(e) => patchTask(task.id, { description: e.target.value })} />}
                <div className="mt-2 grid gap-2 sm:grid-cols-4">
                  <input aria-label={`Due date for ${task.title}`} type="date" className="min-w-0 rounded-lg border border-input bg-surface px-2 py-2 text-xs" value={task.dueDate} onChange={(e) => patchTask(task.id, { dueDate: e.target.value })} />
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
                  {!task.done && task.status !== "cancelled" && <button onClick={() => deferTask(task)} className="font-semibold text-sage hover:underline">Defer 1 day</button>}
                </div>
              </article>
            ))}
            {tasks.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No tasks yet. Add your first action above.</p>}
          </div>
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
