import { useEffect, useRef, useState } from "react";
import { useFinance } from "./finance-store";
import { createDefaultPersonalOS, type PersonalOSData } from "./personal-os-types";

export type { PlanTask, Routine, Commitment, GrowthItem, PersonalOSData } from "./personal-os-types";

/**
 * Plan and Growth share the authenticated FinanceState persistence path.
 * Legacy browser backups are never imported into an account automatically:
 * the user must explicitly choose to restore them from the recovery notice.
 */
export function usePersonalOS() {
  const { state, setPersonalOS, hydrated } = useFinance();
  const [loaded, setLoaded] = useState(false);
  const migrationStarted = useRef(false);

  useEffect(() => {
    if (!hydrated || migrationStarted.current) return;
    migrationStarted.current = true;

    const current = state.personalOS ?? createDefaultPersonalOS();
    if (current.legacyMigrationVersion !== 1) {
      setPersonalOS({ ...current, legacyMigrationVersion: 1 });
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
