import type { ChallengeCheckIn, MissedDayRule, RoutineCheckIn } from "./personal-os-types";

export function getDateKey(date = new Date(), timeZone = "Africa/Nairobi"): string {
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
      failed: false, finished: false,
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
    if (rule === "allow_one_recovery" && recoveryUsed < allowedRecoveryDays && cursor < todayNumber) {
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
      longestRecoveryUsed = 0;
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
    failed: rule === "restart" && missedDays > 0,
    finished: elapsedDays === duration && completedDays === duration,
  };
}

export function calculateRoutineStreak(
  checkIns: RoutineCheckIn[],
  routineId: string,
  today: string,
): number {
  const records = new Map(
    checkIns.filter((item) => item.routineId === routineId).map((item) => [item.date, item.status]),
  );
  let cursor = dateNumber(today);
  if (records.get(today) !== "completed") cursor -= 1;
  let streak = 0;
  while (cursor >= 0 && records.get(keyFromDateNumber(cursor)) === "completed") {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}
