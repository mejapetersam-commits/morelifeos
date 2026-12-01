import { useEffect, useRef, useState } from "react";
import { useFinance } from "./finance-store";
import type { GoalStatus } from "./finance-types";
import {
  createDefaultPersonalOS,
  mergeLegacyPersonalOS,
  type GrowthItem,
  type PersonalOSData,
} from "./personal-os-types";

export type { PlanTask, Routine, Commitment, GrowthItem, PersonalOSData } from "./personal-os-types";

const LEGACY_KEY = "morelifeos:personal-os:v1";

/**
 * Plan and Growth now share the authenticated FinanceState persistence path.
 * The old browser-only record is merged once and retained as a local backup;
 * account records win on ID collisions and legacy-only records are preserved.
 */
export function usePersonalOS() {
  const { state, setPersonalOS, setGoals, hydrated } = useFinance();
  const [loaded, setLoaded] = useState(false);
  const migrationStarted = useRef(false);

  useEffect(() => {
    if (!hydrated || migrationStarted.current) return;
    migrationStarted.current = true;

    let legacy: Partial<PersonalOSData> = {};
    try {
      const raw = localStorage.getItem(LEGACY_KEY);
      if (raw) legacy = JSON.parse(raw) as Partial<PersonalOSData>;
    } catch {
      // Keep the existing FinanceState untouched if the legacy record is corrupt.
      setLoaded(true);
      return;
    }

    const current = state.personalOS ?? createDefaultPersonalOS();
    if (current.legacyMigrationVersion !== 1) {
      const growthGoals = new Map<string, GrowthItem>();
      for (const item of [...(current.growth?.goals ?? []), ...(legacy.growth?.goals ?? [])]) {
        growthGoals.set(item.id, item);
      }

      if (growthGoals.size > 0) {
        setGoals((existing) => {
          const migratedSourceIds = new Set(existing.map((goal) => goal.sourceId).filter(Boolean));
          const additions = Array.from(growthGoals.values())
            .filter((item) => !migratedSourceIds.has(item.id))
            .map((item) => {
              const allowedStatuses: GoalStatus[] = [
                "Not started", "Active", "In progress", "Paused", "Completed", "Archived",
              ];
              const status = allowedStatuses.includes(item.status as GoalStatus)
                ? (item.status as GoalStatus)
                : "Not started";
              return {
                id: `personal-${item.id}`,
                sourceId: item.id,
                kind: "personal" as const,
                category: "Personal" as const,
                name: item.title,
                description: item.detail,
                target: 0,
                saved: 0,
                deadline: item.targetDate || "",
                status,
                progress: status === "Completed" ? 100 : 0,
                createdAt: new Date().toISOString(),
              };
            });
          return [...existing, ...additions];
        });
      }

      const migrated = mergeLegacyPersonalOS(current, legacy);
      setPersonalOS({
        ...migrated,
        growth: { ...migrated.growth, goals: [] },
      });
    }
    setLoaded(true);
  }, [hydrated, setPersonalOS, state.personalOS]);

  const setData = (
    update: PersonalOSData | ((current: PersonalOSData) => PersonalOSData),
  ) => {
    setPersonalOS((current) => ({
      ...(typeof update === "function" ? update(current) : update),
      updatedAt: new Date().toISOString(),
    }));
  };

  return {
    data: state.personalOS ?? createDefaultPersonalOS(),
    setData,
    loaded,
  };
}

export function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}
