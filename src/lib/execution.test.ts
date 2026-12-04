import { describe, expect, it } from "vitest";
import { createDefaultPersonalOS } from "./personal-os-types";
import { addDaysToDateKey, calculateChallengeStats, calculateRoutineStreak, computeExecutionWeekSummary, getDateKey, isRoutineDueOnDate } from "./execution";

describe("weekly execution summary", () => {
  it("summarises tasks, routines, challenges, milestones, and goal progress from real records", () => {
    const data = {
      tasks: [
        { id: "t1", title: "Finish report", dueDate: "2026-11-30", priority: "High" as const, done: true, status: "completed" as const, completedAt: "2026-12-01T10:00:00.000Z" },
        { id: "t2", title: "Prepare meeting", dueDate: "2026-12-02", priority: "Normal" as const, done: false, status: "open" as const },
        { id: "t3", title: "Overdue", dueDate: "2026-11-29", priority: "Normal" as const, done: false, status: "open" as const },
        { id: "t4", title: "Cancelled", dueDate: "2026-12-03", priority: "Low" as const, done: false, status: "cancelled" as const },
      ],
      routines: [
        { id: "daily", title: "Walk", cadence: "Daily", time: "" },
        { id: "weekdays", title: "Read", cadence: "Weekdays", time: "" },
        { id: "weekly", title: "Review", cadence: "Weekly", time: "" },
        { id: "custom", title: "Study", cadence: "Custom", time: "", daysOfWeek: [1, 3, 5] },
      ],
      routineCheckIns: [
        { id: "r1", routineId: "daily", date: "2026-12-01", status: "completed" as const },
        { id: "r2", routineId: "daily", date: "2026-12-02", status: "skipped" as const },
        { id: "r3", routineId: "weekly", date: "2026-12-04", status: "completed" as const },
        { id: "r4", routineId: "custom", date: "2026-12-02", status: "missed" as const },
      ],
      focusTarget: 2,
      challenge: {
        name: "Challenge",
        duration: 7,
        startDate: "2026-11-30",
        commitments: [{ id: "c1", title: "Daily commitment" }],
        active: true,
        checkIns: [
          { id: "c1", date: "2026-11-30", commitmentIds: ["c1"], status: "completed" as const, createdAt: "" },
          { id: "c2", date: "2026-12-01", commitmentIds: ["c1"], status: "partial" as const, createdAt: "" },
          { id: "c3", date: "2026-12-02", commitmentIds: [], status: "missed" as const, createdAt: "" },
        ],
        missedDayRule: "break_streak" as const,
        recoveryDaysAllowed: 0,
      },
      calendar: { embedUrl: "", label: "Calendar", timezone: "Africa/Nairobi" },
      growth: {
        goals: [],
        learning: [{ id: "g1", title: "Course", detail: "", status: "Completed", targetDate: "", completedAt: "2026-12-02T10:00:00.000Z" }],
        skills: [],
        projects: [],
        milestones: [{ id: "g2", title: "Milestone", detail: "", status: "Completed", targetDate: "", completedAt: "2026-12-08T10:00:00.000Z" }],
      },
      ai: { provider: "none" },
    };
    const goals = [{
      id: "career",
      name: "Career goal",
      target: 0,
      saved: 0,
      deadline: "",
      createdAt: "",
      kind: "personal" as const,
      progress: 25,
      progressHistory: [
        { date: "2026-11-28", progress: 10 },
        { date: "2026-12-02", progress: 25 },
      ],
    }];

    const summary = computeExecutionWeekSummary(data, goals, "2026-11-30", "Africa/Nairobi", new Date("2026-12-08T12:00:00.000Z"));
    expect(summary.plannedTasks).toBe(2);
    expect(summary.completedTasks).toBe(1);
    expect(summary.tasksCompletedDuringWeek).toBe(1);
    expect(summary.overdueTasks).toBe(2);
    expect(summary.routinesScheduled).toBe(16);
    expect(summary.routinesCompleted).toBe(2);
    expect(summary.routinesSkipped).toBe(1);
    expect(summary.routinesMissed).toBe(1);
    expect(summary.challengeCompletedDays).toBe(1);
    expect(summary.challengePartialDays).toBe(1);
    expect(summary.challengeMissedDays).toBe(5);
    expect(summary.growthMilestonesCompleted).toBe(1);
    expect(summary.goalProgressUpdates).toBe(1);
    expect(summary.goalProgressChanges[0].delta).toBe(15);
  });
});

describe("execution date and consistency calculations", () => {
  it("does not count tasks completed after the reviewed week as completed in that week", () => {
    const defaults = createDefaultPersonalOS();
    const personal = {
      ...defaults,
      tasks: [
        { id: "late", title: "Late completion", dueDate: "2026-12-01", priority: "Normal" as const, done: true, status: "completed" as const, completedAt: "2026-12-08T10:00:00.000Z" },
        { id: "in-week", title: "On time", dueDate: "2026-12-02", priority: "Normal" as const, done: true, status: "completed" as const, completedAt: "2026-12-03T10:00:00.000Z" },
        { id: "early", title: "Done early", dueDate: "2026-12-03", priority: "Normal" as const, done: true, status: "completed" as const, completedAt: "2026-11-29T10:00:00.000Z" },
      ],
    };
    const summary = computeExecutionWeekSummary(personal, [], "2026-11-30", "Africa/Nairobi", new Date("2026-12-15T12:00:00.000Z"));
    expect(summary.plannedTasks).toBe(3);
    expect(summary.completedTasks).toBe(2);
    expect(summary.tasksCompletedDuringWeek).toBe(1);
  });

  it("counts the fixed calendar days of a paused challenge in its weekly review", () => {
    const defaults = createDefaultPersonalOS();
    const personal = {
      ...defaults,
      challenge: {
        ...defaults.challenge,
        startDate: "2026-11-30",
        duration: 30,
        active: false,
        checkIns: [
          { id: "c1", date: "2026-11-30", commitmentIds: ["read"], status: "completed" as const, createdAt: "2026-11-30T10:00:00.000Z" },
        ],
      },
    };
    const summary = computeExecutionWeekSummary(personal, [], "2026-11-30", "Africa/Nairobi", new Date("2026-12-07T12:00:00.000Z"));
    expect(summary.challengeCompletedDays).toBe(1);
    expect(summary.challengeMissedDays).toBe(6);
  });
  it("limits current-week task and routine denominators to elapsed EAT dates", () => {
    const defaults = createDefaultPersonalOS();
    const personal = {
      ...defaults,
      tasks: [
        { id: "done", title: "Done", dueDate: "2026-12-01", priority: "Normal" as const, done: true, status: "completed" as const, completedAt: "2026-12-01T08:00:00.000Z" },
        { id: "yesterday", title: "Yesterday", dueDate: "2026-12-01", priority: "Normal" as const, done: false, status: "open" as const },
        { id: "today", title: "Today", dueDate: "2026-12-02", priority: "Normal" as const, done: false, status: "open" as const },
        { id: "tomorrow", title: "Tomorrow", dueDate: "2026-12-03", priority: "Normal" as const, done: false, status: "open" as const },
        { id: "later", title: "Later", dueDate: "2026-12-06", priority: "Normal" as const, done: false, status: "open" as const },
      ],
      routines: [
        { id: "daily", title: "Daily", cadence: "Daily", time: "" },
        { id: "weekdays", title: "Weekdays", cadence: "Weekdays", time: "" },
        { id: "weekly", title: "Weekly", cadence: "Weekly", time: "" },
        { id: "custom", title: "Custom", cadence: "Custom", time: "", daysOfWeek: [1, 3, 5] },
      ],
      routineCheckIns: [
        { id: "r1", routineId: "daily", date: "2026-12-01", status: "completed" as const },
        { id: "r2", routineId: "daily", date: "2026-12-03", status: "completed" as const },
      ],
      growth: {
        ...defaults.growth,
        learning: [{ id: "g1", title: "Future milestone", detail: "", status: "Completed", targetDate: "", completedAt: "2026-12-03T08:00:00.000Z" }],
      },
    };

    const summary = computeExecutionWeekSummary(
      personal,
      [],
      "2026-11-30",
      "Africa/Nairobi",
      new Date("2026-12-02T12:00:00.000Z"),
    );

    expect(summary.plannedTasks).toBe(3);
    expect(summary.completedTasks).toBe(1);
    expect(summary.overdueTasks).toBe(1);
    expect(summary.routinesScheduled).toBe(9);
    expect(summary.routinesCompleted).toBe(1);
    expect(summary.growthMilestonesCompleted).toBe(0);
  });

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

  it("marks a challenge expired when its final day has passed without full completion", () => {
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

  it("does not count weekday routine check-ins on unscheduled weekend days", () => {
    const defaults = createDefaultPersonalOS();
    const personal = {
      ...defaults,
      routines: [
        { id: "weekdays", title: "Read", cadence: "Weekdays", time: "", active: true },
      ],
      routineCheckIns: [
        { id: "monday", routineId: "weekdays", date: "2026-11-30", status: "completed" as const },
        { id: "saturday", routineId: "weekdays", date: "2026-12-05", status: "completed" as const },
      ],
    };

    const summary = computeExecutionWeekSummary(
      personal,
      [],
      "2026-11-30",
      "Africa/Nairobi",
      new Date("2026-12-07T12:00:00.000Z"),
    );

    expect(summary.routinesScheduled).toBe(5);
    expect(summary.routinesCompleted).toBe(1);
    expect(summary.routineCompletionRate).toBe(20);
  });

  it("ignores check-ins belonging to inactive or deleted routines", () => {
    const defaults = createDefaultPersonalOS();
    const personal = {
      ...defaults,
      routines: [
        { id: "active", title: "Daily walk", cadence: "Daily", time: "", active: true },
        { id: "inactive", title: "Old routine", cadence: "Daily", time: "", active: false },
      ],
      routineCheckIns: [
        { id: "active-checkin", routineId: "active", date: "2026-12-01", status: "completed" as const },
        { id: "inactive-checkin", routineId: "inactive", date: "2026-12-01", status: "completed" as const },
        { id: "orphan-checkin", routineId: "deleted-routine", date: "2026-12-01", status: "completed" as const },
      ],
    };

    const summary = computeExecutionWeekSummary(
      personal,
      [],
      "2026-11-30",
      "Africa/Nairobi",
      new Date("2026-12-01T12:00:00.000Z"),
    );

    expect(summary.routinesScheduled).toBe(2);
    expect(summary.routinesCompleted).toBe(1);
    expect(summary.routinesSkipped).toBe(0);
    expect(summary.routinesMissed).toBe(0);
    expect(summary.routineCompletionRate).toBe(50);
  });
});
