import { describe, expect, it } from "vitest";
import { createDefaultPersonalOS, mergeLegacyPersonalOS } from "./personal-os-types";

describe("mergeLegacyPersonalOS", () => {
  it("preserves legacy-only tasks and growth records during migration", () => {
    const current = createDefaultPersonalOS();
    const legacy = createDefaultPersonalOS();
    legacy.tasks = [{ id: "legacy-task", title: "Walk", dueDate: "2026-12-01", priority: "High", done: false }];
    legacy.growth.goals = [{ id: "legacy-goal", title: "Build MoreLifeOS", detail: "Ship the system", status: "Active", targetDate: "2027-03-01" }];

    const migrated = mergeLegacyPersonalOS(current, legacy);

    expect(migrated.tasks).toHaveLength(1);
    expect(migrated.tasks[0].id).toBe("legacy-task");
    expect(migrated.growth.goals[0].id).toBe("legacy-goal");
    expect(migrated.legacyMigrationVersion).toBe(1);
  });


  it("deduplicates check-in records by date", () => {
    const current = createDefaultPersonalOS();
    current.routineCheckIns = [
      { id: "account-routine", routineId: "r1", date: "2026-12-01", status: "completed", note: "Account record" },
    ];
    current.challenge.checkIns = [
      { id: "account-challenge", date: "2026-12-01", commitmentIds: ["a"], status: "completed", createdAt: "2026-12-01T10:00:00Z" },
    ];
    const legacy = createDefaultPersonalOS();
    legacy.routineCheckIns = [
      { id: "legacy-routine", routineId: "r1", date: "2026-12-01", status: "missed" },
      { id: "legacy-routine-2", routineId: "r1", date: "2026-12-02", status: "completed" },
    ];
    legacy.challenge.checkIns = [
      { id: "legacy-challenge", date: "2026-12-01", commitmentIds: [], status: "missed", createdAt: "2026-12-01T11:00:00Z" },
      { id: "legacy-challenge-2", date: "2026-12-02", commitmentIds: ["a"], status: "completed", createdAt: "2026-12-02T10:00:00Z" },
    ];
    const migrated = mergeLegacyPersonalOS(current, legacy);
    expect(migrated.routineCheckIns).toHaveLength(2);
    expect(migrated.routineCheckIns.find((item) => item.date === "2026-12-01")?.status).toBe("completed");
    expect(migrated.challenge.checkIns).toHaveLength(2);
    expect(migrated.challenge.checkIns.find((item) => item.date === "2026-12-01")?.status).toBe("completed");
  });

  it("prefers account records on ID collisions while retaining legacy-only records", () => {
    const current = createDefaultPersonalOS();
    current.tasks = [{ id: "same", title: "Account version", dueDate: "", priority: "Normal", done: true }];
    const legacy = createDefaultPersonalOS();
    legacy.tasks = [
      { id: "same", title: "Legacy version", dueDate: "", priority: "Low", done: false },
      { id: "legacy-only", title: "Keep me", dueDate: "", priority: "Low", done: false },
    ];

    const migrated = mergeLegacyPersonalOS(current, legacy);

    expect(migrated.tasks.find((task) => task.id === "same")?.title).toBe("Account version");
    expect(migrated.tasks.some((task) => task.id === "legacy-only")).toBe(true);
  });
});
