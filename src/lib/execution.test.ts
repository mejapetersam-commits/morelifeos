import { describe, expect, it } from "vitest";
import { addDaysToDateKey, calculateChallengeStats, calculateRoutineStreak, getDateKey, isRoutineDueOnDate } from "./execution";

describe("execution date and consistency calculations", () => {
  it("shifts date-only task deadlines without timezone drift", () => {
    expect(addDaysToDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDateKey("2027-01-01", -1)).toBe("2026-12-31");
  });

  it("uses the configured timezone for the daily date key", () => {
    expect(getDateKey(new Date("2026-12-01T21:30:00.000Z"), "Africa/Nairobi")).toBe("2026-12-02");
  });

  it("calculates completed days, missed days, and streaks from recorded check-ins", () => {
    const stats = calculateChallengeStats({
      duration: 5,
      startDate: "2026-12-01",
      missedDayRule: "break_streak",
      checkIns: [
        { id: "1", date: "2026-12-01", commitmentIds: ["a"], status: "completed", createdAt: "" },
        { id: "2", date: "2026-12-02", commitmentIds: ["a"], status: "completed", createdAt: "" },
        { id: "3", date: "2026-12-03", commitmentIds: [], status: "missed", createdAt: "" },
      ],
    }, "2026-12-04");

    expect(stats.elapsedDays).toBe(4);
    expect(stats.completedDays).toBe(2);
    expect(stats.missedDays).toBe(1);
    expect(stats.currentStreak).toBe(0);
    expect(stats.longestStreak).toBe(2);
    expect(stats.completionRate).toBe(50);
  });

  it("freezes challenge elapsed days while paused", () => {\n    const stats = calculateChallengeStats({\n      duration: 3,\n      startDate: "2026-12-01",\n      active: false,\n      pausedAt: "2026-12-02",\n      checkIns: [\n        { id: "1", date: "2026-12-01", commitmentIds: ["a"], status: "completed", createdAt: "" },\n      ],\n    }, "2026-12-10");\n\n    expect(stats.elapsedDays).toBe(2);\n    expect(stats.daysRemaining).toBe(1);\n    expect(stats.expired).toBe(false);\n  });\n  it("marks a challenge expired when its final day has passed without full completion", () => {
    const stats = calculateChallengeStats({
      duration: 2,
      startDate: "2026-12-01",
      checkIns: [
        { id: "1", date: "2026-12-01", commitmentIds: ["a"], status: "completed", createdAt: "" },
      ],
    }, "2026-12-04");

    expect(stats.expired).toBe(true);
    expect(stats.finished).toBe(false);
    expect(stats.daysRemaining).toBe(0);
  });

  it("fails a restart-rule challenge after a partial day", () => {
    const stats = calculateChallengeStats({
      duration: 3,
      startDate: "2026-12-01",
      missedDayRule: "restart",
      checkIns: [
        { id: "1", date: "2026-12-01", commitmentIds: ["a"], status: "partial", createdAt: "" },
      ],
    }, "2026-12-02");
    expect(stats.failed).toBe(true);
    expect(stats.partialDays).toBe(1);
  });

  it("allows the configured recovery day without treating it as a completed day", () => {
    const stats = calculateChallengeStats({
      duration: 5,
      startDate: "2026-12-01",
      missedDayRule: "allow_one_recovery",
      recoveryDaysAllowed: 1,
      checkIns: [
        { id: "1", date: "2026-12-01", commitmentIds: ["a"], status: "completed", createdAt: "" },
        { id: "2", date: "2026-12-02", commitmentIds: ["a"], status: "completed", createdAt: "" },
        { id: "3", date: "2026-12-03", commitmentIds: [], status: "missed", createdAt: "" },
      ],
    }, "2026-12-04");

    expect(stats.currentStreak).toBe(2);
    expect(stats.missedDays).toBe(1);
  });


  it("does not mark weekday routines due on weekends", () => {
    const routine = { id: "r2", title: "Walk", cadence: "Weekdays", time: "" };
    expect(isRoutineDueOnDate(routine, "2026-12-05", [])).toBe(false);
    expect(isRoutineDueOnDate(routine, "2026-12-04", [])).toBe(true);
  });

  it("breaks a routine streak when today is explicitly skipped", () => {
    const routine = { id: "r5", title: "Read", cadence: "Daily", time: "" };
    const checkIns = [
      { id: "1", routineId: "r5", date: "2026-12-03", status: "completed" as const },
      { id: "2", routineId: "r5", date: "2026-12-04", status: "skipped" as const },
    ];
    expect(calculateRoutineStreak(checkIns, routine, "2026-12-04")).toBe(0);
  });

  it("uses selected weekdays for custom routines", () => {
    const routine = { id: "r4", title: "Study", cadence: "Custom", time: "", daysOfWeek: [1, 3, 5] };
    expect(isRoutineDueOnDate(routine, "2026-12-02", [])).toBe(true);
    expect(isRoutineDueOnDate(routine, "2026-12-05", [])).toBe(false);
  });

  it("tracks weekly routines by completed weeks rather than consecutive days", () => {
    const routine = { id: "r3", title: "Weekly review", cadence: "Weekly", time: "" };
    const checkIns = [
      { id: "1", routineId: "r3", date: "2026-11-23", status: "completed" as const },
    ];
    expect(isRoutineDueOnDate(routine, "2026-12-03", checkIns)).toBe(true);
    expect(calculateRoutineStreak(checkIns, routine, "2026-12-03")).toBe(1);
  });

  it("calculates a routine streak ending yesterday when today is still pending", () => {
    expect(calculateRoutineStreak([
      { id: "1", routineId: "r1", date: "2026-12-02", status: "completed" },
      { id: "2", routineId: "r1", date: "2026-12-03", status: "completed" },
    ], { id: "r1", title: "Daily walk", cadence: "Daily", time: "" }, "2026-12-04")).toBe(2);
  });
});
