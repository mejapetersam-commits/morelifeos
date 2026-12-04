import type { ChallengeCheckIn, GrowthItem, MissedDayRule, PersonalOSData, Routine, RoutineCheckIn } from "./personal-os-types";
import type { Goal } from "./finance-types";

export function getDateKey(date = new Date(), timeZone = "Africa/Nairobi"): string {
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function dateNumber(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function keyFromDateNumber(value: number): string {
  return new Date(value * 86_400_000).toISOString().slice(0, 10);
}

export function addDaysToDateKey(date: string, days: number): string {
  const value = dateNumber(date);
  if (!Number.isFinite(value)) return date;
  return keyFromDateNumber(value + Math.trunc(days));
}

export type ChallengeStats = {
  elapsedDays: number;
  daysRemaining: number;
  completedDays: number;
  partialDays: number;
  missedDays: number;
  completionRate: number;
  currentStreak: number;
  longestStreak: number;
  failed: boolean;
  expired: boolean;
  finished: boolean;
};

export function calculateChallengeStats(
  challenge: {
    duration: number;
    startDate: string;
    checkIns?: ChallengeCheckIn[];
    missedDayRule?: MissedDayRule;
    recoveryDaysAllowed?: number;
  },
  today: string,
): ChallengeStats {
  const duration = Math.max(1, Math.floor(challenge.duration || 1));
  const start = dateNumber(challenge.startDate || today);
  const todayNumber = dateNumber(today);
  if (!Number.isFinite(start) || !Number.isFinite(todayNumber)) {
    return {
      elapsedDays: 0, daysRemaining: duration, completedDays: 0, partialDays: 0,
      missedDays: 0, completionRate: 0, currentStreak: 0, longestStreak: 0,
      failed: false, expired: false, finished: false,
    };
  }

  const end = start + duration - 1;
  const lastTracked = Math.min(todayNumber, end);
  const elapsedDays = Math.max(0, lastTracked - start + 1);
  const records = new Map((challenge.checkIns ?? []).map((item) => [item.date, item]));
  const dates = Array.from({ length: elapsedDays }, (_, index) => keyFromDateNumber(start + index));
  const completedDays = dates.filter((date) => records.get(date)?.status === "completed").length;
  const partialDays = dates.filter((date) => records.get(date)?.status === "partial").length;
  const missedDays = dates.filter((date) => {
    const record = records.get(date);
    return record?.status === "missed" || (!record && date < today);
  }).length;
  const completionRate = elapsedDays ? Math.round((completedDays / elapsedDays) * 100) : 0;
  const rule = challenge.missedDayRule ?? "break_streak";
  const allowedRecoveryDays = Math.max(0, challenge.recoveryDaysAllowed ?? 1);
  const totalIncompleteDays = missedDays + partialDays;
  const canUseRecovery = rule === "allow_one_recovery" && totalIncompleteDays <= allowedRecoveryDays;

  let currentStreak = 0;
  let recoveryUsed = 0;
  let cursor = Math.min(todayNumber, end);
  if (records.get(keyFromDateNumber(cursor))?.status !== "completed") cursor -= 1;
  while (cursor >= start) {
    const record = records.get(keyFromDateNumber(cursor));
    if (record?.status === "completed") {
      currentStreak += 1;
      cursor -= 1;
      continue;
    }
    if (canUseRecovery && recoveryUsed < allowedRecoveryDays && cursor < todayNumber) {
      recoveryUsed += 1;
      cursor -= 1;
      continue;
    }
    break;
  }

  let longestStreak = 0;
  let runningStreak = 0;
  let longestRecoveryUsed = 0;
  for (const date of dates) {
    if (records.get(date)?.status === "completed") {
      runningStreak += 1;
      longestStreak = Math.max(longestStreak, runningStreak);
    } else if (rule === "allow_one_recovery" && date < today && longestRecoveryUsed < allowedRecoveryDays) {
      longestRecoveryUsed += 1;
    } else {
      runningStreak = 0;
    }
  }

  return {
    elapsedDays,
    daysRemaining: Math.max(0, duration - elapsedDays),
    completedDays,
    partialDays,
    missedDays,
    completionRate,
    currentStreak,
    longestStreak,
    failed: rule === "restart" && missedDays + partialDays > 0,
    expired: rule !== "restart" && todayNumber > end && completedDays < duration,
    finished: elapsedDays === duration && completedDays === duration,
  };
}

export interface ExecutionWeekSummary {
  weekStart: string;
  weekEnd: string;
  plannedTasks: number;
  completedTasks: number;
  tasksCompletedDuringWeek: number;
  overdueTasks: number;
  taskCompletionRate: number;
  routinesScheduled: number;
  routinesCompleted: number;
  routinesSkipped: number;
  routinesMissed: number;
  routineCompletionRate: number;
  challengeCheckIns: number;
  challengeCompletedDays: number;
  challengePartialDays: number;
  challengeMissedDays: number;
  growthMilestonesCompleted: number;
  goalProgressUpdates: number;
  goalProgressChanges: { goalId: string; name: string; previousProgress: number; currentProgress: number; delta: number }[];
}

function isDateKeyInRange(value: string, start: number, end: number): boolean {
  const day = dateNumber(value);
  return Number.isFinite(day) && day >= start && day < end;
}

function completedItemsInWeek(items: GrowthItem[], start: number, end: number, timeZone: string): number {
  return items.filter((item) => item.status.toLowerCase() === "completed" && item.completedAt &&
    isDateKeyInRange(getDateKey(new Date(item.completedAt), timeZone), start, end)).length;
}

/** Builds the non-financial half of a weekly review from persisted Plan and Growth records. */
export function computeExecutionWeekSummary(
  data: PersonalOSData,
  goals: Goal[],
  weekStartDate: string,
  timeZone = "Africa/Nairobi",
  todayDate = new Date(),
): ExecutionWeekSummary {
  const start = dateNumber(weekStartDate);
  const end = start + 7;
  const todayNumber = dateNumber(getDateKey(todayDate, timeZone));
  // A live review only includes dates that have started. Completed historical
  // weeks still use all seven calendar days.
  const effectiveEnd = Math.max(start, Math.min(end, todayNumber + 1));
  const weekEnd = keyFromDateNumber(end - 1);
  const planned = data.tasks.filter((task) => task.status !== "cancelled" && isDateKeyInRange(task.dueDate, start, effectiveEnd));
  const completedTasks = planned.filter((task) => {
    if (!task.done && task.status !== "completed") return false;
    if (!task.completedAt) return true;
    const completedAt = Date.parse(task.completedAt);
    return Number.isFinite(completedAt) && dateNumber(getDateKey(new Date(completedAt), timeZone)) < effectiveEnd;
  }).length;
  const completedDuringWeek = data.tasks.filter((task) => task.completedAt &&
    isDateKeyInRange(getDateKey(new Date(task.completedAt), timeZone), start, effectiveEnd)).length;
  const legacyCompletedDuringWeek = planned.filter((task) => (task.done || task.status === "completed") && !task.completedAt).length;
  const overdueTasks = data.tasks.filter((task) => task.status !== "cancelled" && !task.done && task.status !== "completed" && task.dueDate && dateNumber(task.dueDate) < Math.min(todayNumber, end - 1)).length;

  const activeRoutines = data.routines.filter((routine) => routine.active !== false);
  const routinesScheduled = activeRoutines.reduce((sum, routine) => {
    const cadence = routine.cadence.toLowerCase();
    if (effectiveEnd <= start) return sum;
    if (cadence === "weekly") return sum + 1;
    let scheduled = 0;
    for (let day = start; day < effectiveEnd; day++) {
      const weekday = new Date(day * 86_400_000).getUTCDay();
      if (cadence === "weekdays") {
        if (weekday >= 1 && weekday <= 5) scheduled += 1;
      } else if (cadence === "custom") {
        if ((routine.daysOfWeek ?? []).includes(weekday)) scheduled += 1;
      } else {
        scheduled += 1;
      }
    }
    return sum + scheduled;
  }, 0);
  const activeRoutinesById = new Map(activeRoutines.map((routine) => [routine.id, routine]));
  const routineRecords = data.routineCheckIns.filter((item) => {
    const routine = activeRoutinesById.get(item.routineId);
    if (!routine || !isDateKeyInRange(item.date, start, effectiveEnd)) return false;
    // Weekly routines can be completed on any day; other cadences only count
    // check-ins on dates included in their schedule.
    return routine.cadence.toLowerCase() === "weekly" || isScheduledDay(routine, dateNumber(item.date));
  });
  const routineKey = (item: RoutineCheckIn) => {
    const routine = activeRoutines.find((candidate) => candidate.id === item.routineId);
    return routine?.cadence.toLowerCase() === "weekly" ? item.routineId : `${item.routineId}:${item.date}`;
  };
  const uniqueRoutineRecords = Array.from(new Map([...routineRecords].sort((left, right) => left.date.localeCompare(right.date)).map((item) => [routineKey(item), item])).values());
  const routinesCompleted = uniqueRoutineRecords.filter((item) => item.status === "completed").length;
  const routinesSkipped = uniqueRoutineRecords.filter((item) => item.status === "skipped").length;
  const routinesMissed = uniqueRoutineRecords.filter((item) => item.status === "missed").length;

  const challengeStart = dateNumber(data.challenge.startDate);
  const challengeEnd = challengeStart + Math.max(1, data.challenge.duration || 1) - 1;
  const challengeRecords = data.challenge.checkIns.filter((item) =>
    isDateKeyInRange(item.date, start, effectiveEnd) &&
    dateNumber(item.date) >= challengeStart &&
    dateNumber(item.date) <= challengeEnd,
  );
  const challengeCompletedDays = challengeRecords.filter((item) => item.status === "completed").length;
  const challengePartialDays = challengeRecords.filter((item) => item.status === "partial").length;
  const explicitMissedDays = challengeRecords.filter((item) => item.status === "missed").length;
  const recordedChallengeDates = new Set(challengeRecords.map((item) => item.date));
  let implicitMissedDays = 0;
  // Once a challenge has at least one check-in, its fixed calendar window
  // remains reviewable even if the user pauses it before the window ends.
  const challengeTracked = data.challenge.active || Boolean(data.challenge.completedAt) || data.challenge.checkIns.length > 0;
  const firstChallengeDay = challengeTracked ? Math.max(start, challengeStart) : 1;
  const completedChallengeDay = data.challenge.completedAt ? dateNumber(getDateKey(new Date(data.challenge.completedAt), timeZone)) : todayNumber - 1;
  const lastChallengeDay = challengeTracked ? Math.min(effectiveEnd - 1, challengeEnd, todayNumber - 1, completedChallengeDay) : 0;
  for (let day = firstChallengeDay; day <= lastChallengeDay; day++) {
    if (!recordedChallengeDates.has(keyFromDateNumber(day))) implicitMissedDays += 1;
  }
  const challengeMissedDays = explicitMissedDays + implicitMissedDays;

  const growth = data.growth;
  const growthMilestonesCompleted = [growth.learning, growth.skills, growth.projects, growth.milestones, growth.goals]
    .reduce((sum, items) => sum + completedItemsInWeek(items, start, effectiveEnd, timeZone), 0);

  const goalProgressChanges = goals.flatMap((goal) => {
    const history = [...(goal.progressHistory ?? [])].sort((left, right) => left.date.localeCompare(right.date));
    const previous = history.filter((entry) => dateNumber(entry.date) < start).at(-1);
    const current = history.filter((entry) => isDateKeyInRange(entry.date, start, effectiveEnd)).at(-1);
    if (!current || (previous && previous.progress === current.progress)) return [];
    return [{ goalId: goal.id, name: goal.name, previousProgress: previous?.progress ?? 0, currentProgress: current.progress, delta: current.progress - (previous?.progress ?? 0) }];
  });

  return {
    weekStart: weekStartDate,
    weekEnd,
    plannedTasks: planned.length,
    completedTasks,
    tasksCompletedDuringWeek: completedDuringWeek + legacyCompletedDuringWeek,
    overdueTasks,
    taskCompletionRate: planned.length ? Math.round((completedTasks / planned.length) * 100) : 0,
    routinesScheduled,
    routinesCompleted,
    routinesSkipped,
    routinesMissed,
    routineCompletionRate: routinesScheduled ? Math.min(100, Math.round((routinesCompleted / routinesScheduled) * 100)) : 0,
    challengeCheckIns: challengeRecords.length,
    challengeCompletedDays,
    challengePartialDays,
    challengeMissedDays,
    growthMilestonesCompleted,
    goalProgressUpdates: goalProgressChanges.length,
    goalProgressChanges,
  };
}
function weekStart(day: number): number {
  const weekday = new Date(day * 86_400_000).getUTCDay();
  return day - ((weekday + 6) % 7);
}

function isScheduledDay(routine: Routine, dayNumber: number): boolean {
  const weekday = new Date(dayNumber * 86_400_000).getUTCDay();
  const cadence = routine.cadence.toLowerCase();
  if (cadence === "custom") return routine.daysOfWeek?.includes(weekday) ?? false;
  if (cadence === "weekdays") return weekday >= 1 && weekday <= 5;
  return true;
}

export function isRoutineDueOnDate(
  routine: Routine,
  date: string,
  checkIns: RoutineCheckIn[],
): boolean {
  const day = dateNumber(date);
  if (!Number.isFinite(day)) return false;
  if (routine.cadence.toLowerCase() === "custom" || routine.cadence.toLowerCase() === "weekdays") {
    return isScheduledDay(routine, day);
  }
  if (routine.cadence.toLowerCase() === "weekly") {
    const start = weekStart(day);
    return !checkIns.some((item) =>
      item.routineId === routine.id &&
      item.status === "completed" &&
      dateNumber(item.date) >= start &&
      dateNumber(item.date) <= start + 6,
    );
  }
  return true;
}

export function calculateRoutineStreak(
  checkIns: RoutineCheckIn[],
  routine: Routine,
  today: string,
): number {
  const records = new Map(
    checkIns.filter((item) => item.routineId === routine.id).map((item) => [item.date, item.status]),
  );
  let cursor = dateNumber(today);
  if (records.get(today) === "skipped" || records.get(today) === "missed") return 0;
  if (routine.cadence.toLowerCase() === "weekly" && !checkIns.some((item) =>
    item.routineId === routine.id &&
    item.status === "completed" &&
    dateNumber(item.date) >= weekStart(cursor) &&
    dateNumber(item.date) <= weekStart(cursor) + 6,
  )) {
    cursor = weekStart(cursor) - 1;
    let weeklyStreak = 0;
    while (cursor >= 0) {
      const start = weekStart(cursor);
      const completedThisWeek = checkIns.some((item) =>
        item.routineId === routine.id &&
        item.status === "completed" &&
        dateNumber(item.date) >= start &&
        dateNumber(item.date) <= start + 6,
      );
      if (!completedThisWeek) break;
      weeklyStreak += 1;
      cursor = start - 1;
    }
    return weeklyStreak;
  }

  if (routine.cadence.toLowerCase() === "weekly") {
    let weeklyStreak = 0;
    let start = weekStart(cursor);
    while (start >= 0) {
      const completedThisWeek = checkIns.some((item) =>
        item.routineId === routine.id &&
        item.status === "completed" &&
        dateNumber(item.date) >= start &&
        dateNumber(item.date) <= start + 6,
      );
      if (!completedThisWeek) break;
      weeklyStreak += 1;
      start -= 7;
    }
    return weeklyStreak;
  }

  if (records.get(today) !== "completed") cursor -= 1;
  let streak = 0;
  while (cursor >= 0) {
    if (!isScheduledDay(routine, cursor)) {
      cursor -= 1;
      continue;
    }
    if (records.get(keyFromDateNumber(cursor)) !== "completed") break;
    streak += 1;
    cursor -= 1;
  }
  return streak;
}
