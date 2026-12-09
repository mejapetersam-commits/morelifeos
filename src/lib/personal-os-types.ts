export type TaskPriority = "Low" | "Normal" | "High";
export type TaskStatus = "open" | "in_progress" | "completed" | "cancelled";
export type RoutineCheckInStatus = "completed" | "skipped" | "missed";
export type ChallengeCheckInStatus = "completed" | "partial" | "missed";
export type MissedDayRule = "break_streak" | "allow_one_recovery" | "restart";

export type CalendarEventLink = {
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

export type PlanTask = {
  id: string;
  title: string;
  dueDate: string;
  startTime?: string;
  endTime?: string;
  priority: TaskPriority;
  done: boolean;
  description?: string;
  goalId?: string;
  projectId?: string;
  status?: TaskStatus;
  createdAt?: string;
  completedAt?: string;
  deferredUntil?: string;
  source?: "manual" | "google_calendar";
  calendarEvent?: CalendarEventLink;
};

export type Routine = {
  id: string;
  title: string;
  cadence: string;
  time: string;
  daysOfWeek?: number[];
  active?: boolean;
  goalId?: string;
  createdAt?: string;
};

export type RoutineCheckIn = {
  id: string;
  routineId: string;
  date: string;
  status: RoutineCheckInStatus;
  note?: string;
  completedAt?: string;
};

export type Commitment = { id: string; title: string };

export type ChallengeCheckIn = {
  id: string;
  date: string;
  commitmentIds: string[];
  status: ChallengeCheckInStatus;
  note?: string;
  evidence?: string;
  createdAt: string;
};

export type GrowthItem = { id: string; title: string; detail: string; status: string; targetDate: string; createdAt?: string; updatedAt?: string; completedAt?: string };

export type GoogleCalendarDescriptor = {
  id: string;
  summary: string;
  accessRole: string;
  primary?: boolean;
  selected: boolean;
};

export type GoogleCalendarSyncState = {
  calendars: GoogleCalendarDescriptor[];
  calendarListPageToken?: string;
  calendarListComplete?: boolean;
  byCalendar: Record<string, {
    pageToken?: string;
    syncToken?: string;
    initialSyncComplete?: boolean;
  }>;
  ignoredEventKeys: string[];
  lastSyncedAt?: string;
};

export type PersonalOSData = {
  tasks: PlanTask[];
  routines: Routine[];
  routineCheckIns: RoutineCheckIn[];
  focusTarget: number;
  challenge: {
    name: string;
    duration: number;
    startDate: string;
    commitments: Commitment[];
    active: boolean;
    checkIns: ChallengeCheckIn[];
    missedDayRule: MissedDayRule;
    recoveryDaysAllowed: number;
    completedAt?: string;
  };
  calendar: { embedUrl: string; label: string; timezone: string; sync?: GoogleCalendarSyncState };
  growth: { goals: GrowthItem[]; learning: GrowthItem[]; skills: GrowthItem[]; projects: GrowthItem[]; milestones: GrowthItem[] };
  ai: { provider: string };
  /** Version of the one-time migration from morelifeos:personal-os:v1. */
  legacyMigrationVersion?: number;
  /** Timestamp of the last user edit, used for conflict resolution during sync. */
  updatedAt?: string;
  /** Timestamp of the one-time import from the legacy browser store. */
  legacyImportedAt?: string;
};

function getNairobiDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function createDefaultPersonalOS(): PersonalOSData {
  return {
    tasks: [],
    routines: [],
    routineCheckIns: [],
    focusTarget: 2,
    challenge: {
      name: "Consistency Challenge",
      duration: 30,
      startDate: getNairobiDateKey(),
      commitments: [],
      active: false,
      checkIns: [],
      missedDayRule: "break_streak",
      recoveryDaysAllowed: 1,
    },
    calendar: {
      embedUrl: "",
      label: "My Google Calendar",
      timezone: "Africa/Nairobi",
    },
    growth: { goals: [], learning: [], skills: [], projects: [], milestones: [] },
    ai: { provider: "openai" },
  };
}

function mergeByIdPreferPrimary<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const items = new Map<string, T>();
  for (const item of secondary) items.set(item.id, item);
  for (const item of primary) items.set(item.id, item);
  return Array.from(items.values());
}

function mergeByKeyPreferPrimary<T>(primary: T[], secondary: T[], key: (item: T) => string): T[] {
  const items = new Map<string, T>();
  for (const item of secondary) items.set(key(item), item);
  for (const item of primary) items.set(key(item), item);
  return Array.from(items.values());
}

/**
 * One-time, non-destructive migration from the former browser-only PersonalOS
 * store. Existing account data wins on ID collisions; legacy-only records are
 * retained. Legacy scalar preferences fill the old default configuration.
 */
export function mergeLegacyPersonalOS(current: PersonalOSData, legacy: Partial<PersonalOSData>): PersonalOSData {
  const defaults = createDefaultPersonalOS();
  const old = {
    ...defaults,
    ...legacy,
    challenge: {
      ...defaults.challenge,
      ...legacy.challenge,
      commitments: legacy.challenge?.commitments ?? defaults.challenge.commitments,
      checkIns: legacy.challenge?.checkIns ?? defaults.challenge.checkIns,
    },
    calendar: { ...defaults.calendar, ...legacy.calendar },
    growth: { ...defaults.growth, ...legacy.growth },
    ai: { ...defaults.ai, ...legacy.ai },
  };

  return {
    ...current,
    focusTarget: old.focusTarget ?? current.focusTarget,
    tasks: mergeByIdPreferPrimary(current.tasks, old.tasks),
    routines: mergeByIdPreferPrimary(current.routines, old.routines),
    routineCheckIns: mergeByKeyPreferPrimary(current.routineCheckIns ?? [], old.routineCheckIns ?? [], (item) => `${item.routineId}:${item.date}`),
    challenge: {
      ...current.challenge,
      ...old.challenge,
      active: Array.isArray(legacy.challenge?.checkIns)
        ? old.challenge.active
        : current.challenge.checkIns.length > 0 && current.challenge.active,
      commitments: mergeByIdPreferPrimary(current.challenge.commitments, old.challenge.commitments),
      checkIns: mergeByKeyPreferPrimary(current.challenge.checkIns ?? [], old.challenge.checkIns ?? [], (item) => item.date),
    },
    calendar: { ...current.calendar, ...old.calendar },
    growth: {
      ...current.growth,
      ...old.growth,
      goals: mergeByIdPreferPrimary(current.growth.goals, old.growth.goals),
      learning: mergeByIdPreferPrimary(current.growth.learning, old.growth.learning),
      skills: mergeByIdPreferPrimary(current.growth.skills, old.growth.skills),
      projects: mergeByIdPreferPrimary(current.growth.projects, old.growth.projects),
      milestones: mergeByIdPreferPrimary(current.growth.milestones, old.growth.milestones),
    },
    ai: { ...current.ai, ...old.ai },
    legacyMigrationVersion: 1,
    ...(Object.keys(legacy).length > 0 ? { legacyImportedAt: new Date().toISOString() } : {}),
  };
}
