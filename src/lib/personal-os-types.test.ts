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
