import { useEffect, useRef, useState } from "react";
import { useFinance } from "./finance-store";
import {
  createDefaultPersonalOS,
  mergeLegacyPersonalOS,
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
  const { state, setPersonalOS, hydrated } = useFinance();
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
      setPersonalOS((latest) => mergeLegacyPersonalOS(latest, legacy));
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
