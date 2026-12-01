import { describe, expect, it } from "vitest";
import { isFinancialGoal, type Goal } from "./finance-types";

const makeGoal = (patch: Partial<Goal> = {}): Goal => ({
  id: "goal-1",
  name: "Test goal",
  target: 100,
  saved: 20,
  deadline: "2027-01-01",
  createdAt: "2026-12-01T00:00:00.000Z",
  ...patch,
});

describe("unified goal classification", () => {
  it("treats legacy goals without a kind as financial", () => {
    expect(isFinancialGoal(makeGoal())).toBe(true);
  });

  it("keeps personal goals out of financial calculations", () => {
    expect(isFinancialGoal(makeGoal({ kind: "personal", category: "Career" }))).toBe(false);
  });

  it("keeps explicitly financial goals in the Money workflow", () => {
    expect(isFinancialGoal(makeGoal({ kind: "financial", category: "Financial" }))).toBe(true);
  });
});
