import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Account,
  Allocation,
  Budget,
  Decision,
  DecisionOutcome,
  Debt,
  FinanceState,
  Goal,
  IncomeOpportunity,
  IncomeSource,
  InboxItem,
  NetWorthSnapshot,
  Profile,
  RecurringTransaction,
  Review,
  Transaction,
} from "./finance-types";
import { pruneAllocations, validateAllocation } from "./allocations";
import { computeMetrics, convertBetweenCurrencies, convertFromBase, convertToBase, exchangeRateToBase, transactionToBase } from "./finance-utils";
import { useSession } from "./auth-client";
import { saveWithConflictRecovery } from "./sync-conflict-recovery";
import { createDefaultPersonalOS, mergeLegacyPersonalOS, type GrowthItem, type PersonalOSData, type PlanTask } from "./personal-os-types";

const STORAGE_KEY = "financeos:v1";
const LEGACY_STORAGE_KEY = STORAGE_KEY;
const GUEST_STORAGE_KEY = `${STORAGE_KEY}:guest`;
const LEGACY_PERSONAL_OS_KEY = "morelifeos:personal-os:v1";

const defaultProfile: Profile = {
  currency: "KSh",
  exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1 } },
  monthlyIncome: 0,
  fixedExpenses: 0,
  variableExpenses: 0,
  savings: 0,
  investments: 0,
  debt: 0,
  vision: [],
  onboarded: true,
};

function legacyGrowthGoalToGoal(item: GrowthItem): Goal {
  const statuses: Goal["status"][] = [
    "Not started", "Active", "In progress", "Paused", "Completed", "Archived",
  ];
  const status = statuses.includes(item.status as Goal["status"])
    ? (item.status as Goal["status"])
    : "Not started";
  return {
    id: `personal-${item.id}`,
    sourceId: item.id,
    kind: "personal",
    category: "Personal",
    name: item.title,
    description: item.detail,
    target: 0,
    saved: 0,
    deadline: item.targetDate || "",
    status,
    progress: status === "Completed" ? 100 : 0,
    createdAt: new Date().toISOString(),
  };
}

function normalizeFinanceState(value: unknown): FinanceState {
  const parsed = value && typeof value === "object" ? (value as Partial<FinanceState>) : {};
  const personalDefaults = createDefaultPersonalOS();
  const personal = parsed.personalOS;
  return {
    ...defaultState,
    ...parsed,
    profile: {
      ...defaultProfile,
      ...(parsed.profile ?? {}),
      vision: Array.isArray(parsed.profile?.vision) ? parsed.profile.vision : [],
      exchangeRates: parsed.profile?.exchangeRates ?? {
        baseCurrency: parsed.profile?.currency ?? defaultProfile.currency,
        rates: { [parsed.profile?.currency ?? defaultProfile.currency]: 1 },
      },
    },
    accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
    transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
    goals: Array.isArray(parsed.goals) ? parsed.goals : [],
    reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
    budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
    recurring: Array.isArray(parsed.recurring) ? parsed.recurring : [],
    opportunities: Array.isArray(parsed.opportunities) ? parsed.opportunities : [],
    incomeSources: Array.isArray(parsed.incomeSources) ? parsed.incomeSources : [],
    inbox: Array.isArray(parsed.inbox) ? parsed.inbox : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    allocations: Array.isArray(parsed.allocations) ? parsed.allocations : [],
    debts: Array.isArray(parsed.debts) ? parsed.debts : [],
    netWorthSnapshots: Array.isArray(parsed.netWorthSnapshots) ? parsed.netWorthSnapshots : [],
    deletedRecords: parsed.deletedRecords && typeof parsed.deletedRecords === "object" ? parsed.deletedRecords : {},
    personalOS: personal
      ? {
          ...personalDefaults,
          ...personal,
          challenge: {
            ...personalDefaults.challenge,
            ...personal.challenge,
            active: Array.isArray(personal.challenge?.checkIns) ? personal.challenge.active : false,
            commitments: Array.isArray(personal.challenge?.commitments) ? personal.challenge.commitments : [],
            checkIns: Array.isArray(personal.challenge?.checkIns) ? personal.challenge.checkIns : [],
          },
          routineCheckIns: Array.isArray(personal.routineCheckIns) ? personal.routineCheckIns : [],
          calendar: { ...personalDefaults.calendar, ...personal.calendar },
          growth: { ...personalDefaults.growth, ...personal.growth },
          ai: { ...personalDefaults.ai, ...personal.ai },
        }
      : personalDefaults,
  };
}

const defaultState: FinanceState = {
  profile: defaultProfile,
  accounts: [],
  transactions: [],
  goals: [],
  reviews: [],
  budgets: [],
  recurring: [],
  opportunities: [],
  incomeSources: [],
  inbox: [],
  decisions: [],
  allocations: [],
  debts: [],
  netWorthSnapshots: [],
  personalOS: createDefaultPersonalOS(),
};

interface Ctx {
  state: FinanceState;
  hydrated: boolean;
  legacyBackupAvailable: boolean;
  importLegacyBackup: () => void;
  dismissLegacyBackup: () => void;
  setPersonalOS: (update: PersonalOSData | ((current: PersonalOSData) => PersonalOSData)) => void;
  setGoals: (update: Goal[] | ((current: Goal[]) => Goal[])) => void;
  setProfile: (p: Partial<Profile>) => void;
  addAccount: (a: Omit<Account, "id">) => void;
  /** Creates an account and, if openingBalance is nonzero, posts a real opening-balance transaction for it instead of silently setting a number. */
  addAccountWithOpeningBalance: (
    a: Omit<Account, "id" | "balance">,
    openingBalance: number,
  ) => void;
  /** Backfills an opening-balance transaction for an existing account whose balance isn't traceable to any transaction — matches the current balance, doesn't change it. */
  recordOpeningBalance: (accountId: string) => void;
  updateAccount: (id: string, patch: Partial<Account>) => void;
  removeAccount: (id: string) => void;
  /** Posts accrued interest/growth as a real income transaction and refreshes the account's rate-confirmed date. */
  postAccountGrowth: (accountId: string, amount: number, expectedRateUpdatedAt: string | undefined) => void;
  addTransaction: (t: Omit<Transaction, "id">) => void;
  updateTransaction: (id: string, patch: Partial<Omit<Transaction, "id">>) => void;
  removeTransaction: (id: string) => void;
  addGoal: (g: Omit<Goal, "id" | "createdAt">) => void;
  updateGoal: (id: string, patch: Partial<Goal>) => void;
  removeGoal: (id: string) => void;
  /** Moves real money from an account into a goal — posts a transaction, doesn't just bump a number. */
  contributeToGoal: (goalId: string, accountId: string, amount: number) => void;
  addReview: (r: Omit<Review, "id" | "createdAt">) => void;
  addBudget: (b: Omit<Budget, "id">) => void;
  updateBudget: (id: string, patch: Partial<Budget>) => void;
  removeBudget: (id: string) => void;
  addRecurring: (r: Omit<RecurringTransaction, "id" | "createdAt">) => void;
  updateRecurring: (id: string, patch: Partial<RecurringTransaction>) => void;
  removeRecurring: (id: string) => void;
  addOpportunity: (o: Omit<IncomeOpportunity, "id" | "createdAt">) => void;
  updateOpportunity: (id: string, patch: Partial<IncomeOpportunity>) => void;
  removeOpportunity: (id: string) => void;
  /** Marks an opportunity paid and posts a matching income transaction to the given account. */
  markOpportunityPaid: (id: string, accountId: string) => void;
  addIncomeSource: (s: Omit<IncomeSource, "id" | "createdAt">) => void;
  updateIncomeSource: (id: string, patch: Partial<IncomeSource>) => void;
  removeIncomeSource: (id: string) => void;
  addInboxItem: (item: Omit<InboxItem, "id" | "createdAt" | "status">) => void;
  updateInboxItem: (id: string, patch: Partial<InboxItem>) => void;
  archiveInboxItem: (id: string) => void;
  removeInboxItem: (id: string) => void;
  convertInboxItemToTask: (id: string, task: Omit<PlanTask, "id">) => void;
  convertInboxItemToGoal: (id: string, goal: Omit<Goal, "id" | "createdAt">) => void;
  convertInboxItemToExpense: (id: string, transaction: Omit<Transaction, "id">) => void;
  convertInboxItemToTransaction: (id: string, transaction: Omit<Transaction, "id">) => void;
  convertInboxItemToOpportunity: (id: string, opportunity: Omit<IncomeOpportunity, "id" | "createdAt">) => void;
  addDecision: (d: Omit<Decision, "id" | "createdAt">) => void;
  recordDecisionOutcome: (id: string, outcome: DecisionOutcome, note?: string) => void;
  removeDecision: (id: string) => void;
  addDebt: (debt: Omit<Debt, "id" | "createdAt" | "updatedAt">) => void;
  updateDebt: (id: string, patch: Partial<Debt>) => void;
  removeDebt: (id: string) => void;
  /** Posts a cash-backed debt repayment; account and debt must use the same currency. */
  postDebtPayment: (debtId: string, accountId: string, principalAmount: number, interestAmount: number, paymentId: string, paidAt?: string) => void;
  /** Assigns (does NOT move) money from an account to a goal. amount <= 0 removes the allocation. Rejects over-allocation. */
  setAllocation: (goalId: string, accountId: string, amount: number) => void;
  removeAllocation: (id: string) => void;
  /** Wipes all financial data and returns the app to a first-run state. Auth is untouched. */
  resetFinancialData: () => void;
  reset: () => void;
  replaceState: (next: FinanceState) => void;
  /** "local" until logged in; reflects cloud sync progress once a session exists. */
  syncStatus: "local" | "syncing" | "synced" | "error";
}

const FinanceContext = createContext<Ctx | null>(null);

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function accountDelta(tx: Pick<Transaction, "type" | "amount">) {
  return tx.type === "income"
    ? tx.amount
    : tx.type === "expense" || tx.type === "investment" || tx.type === "transfer"
      ? -tx.amount
      : 0;
}

export function applyTxToAccounts(accounts: Account[], tx: Transaction): Account[] {
  return accounts.map((a) => {
    if (a.id === tx.accountId) {
      return { ...a, balance: a.balance + accountDelta(tx) };
    }
    // Both "transfer" and "investment" transactions move money FROM
    // accountId TO toAccountId — an investment contribution is really just
    // a transfer into an investment-type account, so the destination
    // account needs the same credit a transfer would get.
    if ((tx.type === "transfer" || tx.type === "investment") && a.id === tx.toAccountId) {
      return { ...a, balance: a.balance + (tx.toAmount ?? tx.amount) };
    }
    return a;
  });
}

export function prepareTransaction(state: FinanceState, transaction: Transaction): Transaction | null {
  if (!Number.isFinite(transaction.amount) || transaction.amount <= 0) return null;
  const source = state.accounts.find((account) => account.id === transaction.accountId);
  if (!source) return null;
  const sourceCurrency = source.currency;
  const sourceRate = exchangeRateToBase(sourceCurrency, state.profile);
  let toAmount = transaction.toAmount;

  if (transaction.type === "transfer" && transaction.goalId) {
    // A goal contribution moves money into a virtual goal asset, not another
    // tracked account. Its source balance is debited; net worth adds the goal asset.
    if (transaction.toAccountId) return null;
    toAmount = undefined;
  } else if (transaction.type === "transfer" || transaction.type === "investment") {
    if (!transaction.toAccountId || transaction.toAccountId === transaction.accountId) return null;
    const destination = state.accounts.find((account) => account.id === transaction.toAccountId);
    if (!destination) return null;
    if (toAmount === undefined) {
      toAmount = convertBetweenCurrencies(transaction.amount, sourceCurrency, destination.currency, state.profile) ?? undefined;
    }
    if (toAmount === undefined || !Number.isFinite(toAmount) || toAmount <= 0) return null;
  }

  return {
    ...transaction,
    toAmount,
    exchangeRateToBase: transaction.exchangeRateBaseCurrency === state.profile.currency && transaction.exchangeRateToBase && transaction.exchangeRateToBase > 0
      ? transaction.exchangeRateToBase
      : sourceRate ?? undefined,
    exchangeRateBaseCurrency: state.profile.currency,
  };
}

export function reverseTransaction(transaction: Transaction): Transaction {
  return {
    ...transaction,
    amount: -transaction.amount,
    toAmount: transaction.toAmount === undefined ? undefined : -transaction.toAmount,
  };
}
/** Advance a recurring rule's nextDate by one period without month-end rollover. */
export function advanceRecurringDate(rule: RecurringTransaction): string {
  const d = new Date(rule.nextDate);
  if (rule.frequency === "weekly") {
    d.setDate(d.getDate() + 7);
  } else {
    // Move to day 1 before changing months. Otherwise Jan 31 + one month
    // overflows into March and silently skips February.
    const nextMonth = d.getMonth() + 1;
    d.setDate(1);
    d.setMonth(nextMonth);
    d.setDate(Math.min(rule.anchor, daysInMonth(d.getFullYear(), d.getMonth())));
  }
  return d.toISOString();
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * Posts any recurring transactions whose nextDate has arrived, catching up
 * on missed periods (capped) if the app wasn't opened for a while.
 */
export function processDueRecurring(state: FinanceState, now = new Date()): FinanceState {
  if (state.recurring.length === 0) return state;

  let accounts = state.accounts;
  const newTxs: Transaction[] = [];
  const updatedRecurring = state.recurring.map((rule) => {
    if (!rule.active) return rule;
    let next = rule.nextDate;
    let guard = 0;
    while (new Date(next).getTime() <= now.getTime() && guard < 24) {
      // A stable ID makes concurrent processing on multiple devices converge.
      const transactionId = `recurring-${rule.id}-${next}`;
      const alreadyPosted = state.transactions.some((transaction) => transaction.id === transactionId);
      const wasDeleted = state.deletedRecords?.transactions?.includes(transactionId) ?? false;
      if (!alreadyPosted && !wasDeleted) {
        const tx: Transaction = {
          id: transactionId,
          type: rule.type,
          amount: rule.amount,
          category: rule.category,
          accountId: rule.accountId,
          toAccountId: rule.toAccountId,
          date: next,
          description: rule.description ? `${rule.description} (auto)` : undefined,
        };
        const prepared = prepareTransaction({ ...state, accounts }, tx);
        if (!prepared) break;
        accounts = applyTxToAccounts(accounts, prepared);
        newTxs.push(prepared);
      }
      // Advance even when the deterministic transaction already exists or
      // was deliberately deleted, so stale devices cannot repost it forever.
      next = advanceRecurringDate({ ...rule, nextDate: next });
      guard++;
    }
    return next === rule.nextDate ? rule : { ...rule, nextDate: next };
  });

  const recurringChanged = updatedRecurring.some((rule, index) => rule !== state.recurring[index]);
  if (newTxs.length === 0 && !recurringChanged) return state;

  return {
    ...state,
    accounts,
    transactions: newTxs.length > 0 ? [...newTxs, ...state.transactions] : state.transactions,
    recurring: updatedRecurring,
  };
}

/**
 * Union-by-id merge, local wins on id collision. Used when a cloud pull
 * resolves after local edits happened during the pull window — without
 * this, the pull would silently overwrite whatever the user just added
 * (e.g. a goal created right after login, before the pull finished).
 */
export function mergeById<T extends { id: string }>(local: T[], cloud: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of cloud) map.set(item.id, item);
  for (const item of local) map.set(item.id, item);
  return Array.from(map.values());
}

function mergeByKey<T>(primary: T[], secondary: T[], key: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of secondary) map.set(key(item), item);
  for (const item of primary) map.set(key(item), item);
  return Array.from(map.values());
}

function filterCalendarBacklog<T extends { source?: string; dueDate?: string }>(
  tasks: T[],
  timezone: string,
): T[] {
  let today: string;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    today = `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
  } catch {
    today = new Date().toISOString().slice(0, 10);
  }
  return tasks.filter((task) => task.source !== "google_calendar" || task.dueDate === today);
}

function mergePersonalOSState(local: PersonalOSData, cloud: PersonalOSData): PersonalOSData {
  const localUpdatedAt = local.updatedAt ? Date.parse(local.updatedAt) : 0;
  const cloudUpdatedAt = cloud.updatedAt ? Date.parse(cloud.updatedAt) : 0;
  // Prefer the most recently edited document. A one-time legacy import also
  // wins against an older cloud document that predates PersonalOS persistence.
  const localWins =
    localUpdatedAt > cloudUpdatedAt ||
    (cloudUpdatedAt === 0 && Boolean(local.legacyImportedAt));
  const preferLocal = <T extends { id: string }>(localItems: T[], cloudItems: T[]) =>
    localWins ? mergeById(localItems, cloudItems) : mergeById(cloudItems, localItems);
  const preferLocalByKey = <T,>(localItems: T[], cloudItems: T[], key: (item: T) => string) =>
    localWins ? mergeByKey(localItems, cloudItems, key) : mergeByKey(cloudItems, localItems, key);
  const latestTimestamp =
    localUpdatedAt >= cloudUpdatedAt ? local.updatedAt : cloud.updatedAt;

  return {
    ...(localWins ? { ...cloud, ...local } : { ...local, ...cloud }),
    // Local browser backups can still contain the old 5,219-event import.
    // Filter both sides before union-by-id so stale local entries cannot
    // reintroduce the backlog after the server has pruned the cloud snapshot.
    tasks: preferLocal(
      filterCalendarBacklog(local.tasks ?? [], (local.calendar?.timezone || cloud.calendar?.timezone || "Africa/Nairobi")),
      filterCalendarBacklog(cloud.tasks ?? [], (cloud.calendar?.timezone || local.calendar?.timezone || "Africa/Nairobi")),
    ),
    routines: preferLocal(local.routines ?? [], cloud.routines ?? []),
    routineCheckIns: preferLocalByKey(local.routineCheckIns ?? [], cloud.routineCheckIns ?? [], (item) => `${item.routineId}:${item.date}`),
    challenge: {
      ...(localWins
        ? { ...cloud.challenge, ...local.challenge }
        : { ...local.challenge, ...cloud.challenge }),
      commitments: preferLocal(
        local.challenge?.commitments ?? [],
        cloud.challenge?.commitments ?? [],
      ),
      checkIns: preferLocalByKey(
        local.challenge?.checkIns ?? [],
        cloud.challenge?.checkIns ?? [],
        (item) => item.date,
      ),
    },
    calendar: localWins
      ? { ...cloud.calendar, ...local.calendar }
      : { ...local.calendar, ...cloud.calendar },
    growth: {
      ...(localWins ? { ...cloud.growth, ...local.growth } : { ...local.growth, ...cloud.growth }),
      goals: preferLocal(local.growth?.goals ?? [], cloud.growth?.goals ?? []),
      learning: preferLocal(local.growth?.learning ?? [], cloud.growth?.learning ?? []),
      skills: preferLocal(local.growth?.skills ?? [], cloud.growth?.skills ?? []),
      projects: preferLocal(local.growth?.projects ?? [], cloud.growth?.projects ?? []),
      milestones: preferLocal(local.growth?.milestones ?? [], cloud.growth?.milestones ?? []),
    },
    ai: localWins ? { ...cloud.ai, ...local.ai } : { ...local.ai, ...cloud.ai },
    legacyMigrationVersion: Math.max(
      local.legacyMigrationVersion ?? 0,
      cloud.legacyMigrationVersion ?? 0,
    ) || undefined,
    updatedAt: latestTimestamp,
    legacyImportedAt: local.legacyImportedAt ?? cloud.legacyImportedAt,
  };
}

export function mergeByUpdatedAt<T extends { id: string; updatedAt?: string }>(local: T[], cloud: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of cloud) merged.set(item.id, item);
  for (const item of local) {
    const existing = merged.get(item.id);
    const localTime = Date.parse(item.updatedAt ?? "") || 0;
    const cloudTime = Date.parse(existing?.updatedAt ?? "") || 0;
    if (!existing || localTime >= cloudTime) merged.set(item.id, item);
  }
  return Array.from(merged.values());
}

function mergeGoals(local: Goal[], cloud: Goal[]): Goal[] {
  const ids = new Set([...local, ...cloud].map((goal) => goal.id));
  return Array.from(ids).map((id) => {
    const localGoal = local.find((goal) => goal.id === id);
    const cloudGoal = cloud.find((goal) => goal.id === id);
    if (!localGoal) return cloudGoal!;
    if (!cloudGoal) return localGoal;
    const localTime = Date.parse(localGoal.updatedAt ?? "") || 0;
    const cloudTime = Date.parse(cloudGoal.updatedAt ?? "") || 0;
    const primary = localTime >= cloudTime ? localGoal : cloudGoal;
    const secondary = primary === localGoal ? cloudGoal : localGoal;
    const history = new Map<string, NonNullable<Goal["progressHistory"]>[number]>();
    for (const entry of secondary.progressHistory ?? []) history.set(entry.date, entry);
    for (const entry of primary.progressHistory ?? []) {
      const existing = history.get(entry.date);
      const entryTime = Date.parse(entry.updatedAt ?? "") || 0;
      const existingTime = Date.parse(existing?.updatedAt ?? "") || 0;
      if (!existing || entryTime >= existingTime) history.set(entry.date, entry);
    }
    return {
      ...secondary,
      ...primary,
      progressHistory: Array.from(history.values()).sort((left, right) => left.date.localeCompare(right.date)),
    };
  });
}

function mergeProfile(local: Profile, cloud: Profile): Profile {
  if (local.currency !== cloud.currency) return local;
  const localFx = local.exchangeRates;
  const cloudFx = cloud.exchangeRates;
  if (cloudFx?.baseCurrency !== local.currency) return local;
  const localTime = Date.parse(localFx?.updatedAt ?? "") || 0;
  const cloudTime = Date.parse(cloudFx.updatedAt ?? "") || 0;
  return cloudTime > localTime ? { ...local, exchangeRates: cloudFx } : local;
}

function mergeNetWorthSnapshots(local: NetWorthSnapshot[], cloud: NetWorthSnapshot[]): NetWorthSnapshot[] {
  const byDate = new Map<string, NetWorthSnapshot>();
  for (const snapshot of cloud) byDate.set(snapshot.date, snapshot);
  for (const snapshot of local) {
    const existing = byDate.get(snapshot.date);
    if (!existing || (Date.parse(snapshot.recordedAt) || 0) >= (Date.parse(existing.recordedAt) || 0)) {
      byDate.set(snapshot.date, snapshot);
    }
  }
  return Array.from(byDate.values()).sort((left, right) => left.date.localeCompare(right.date)).slice(-365);
}


function mergeDeletionLedgers(...ledgers: Array<Record<string, string[]> | undefined>): Record<string, string[]> {
  const merged: Record<string, Set<string>> = {};
  for (const ledger of ledgers) {
    for (const [collection, ids] of Object.entries(ledger ?? {})) {
      merged[collection] ??= new Set<string>();
      for (const id of ids ?? []) merged[collection].add(id);
    }
  }
  return Object.fromEntries(Object.entries(merged).map(([key, ids]) => [key, Array.from(ids)]));
}

function applyDeletionLedger(state: FinanceState): FinanceState {
  const deleted = state.deletedRecords ?? {};
  const without = <T extends { id: string }>(collection: string, items: T[]) => {
    const ids = new Set(deleted[collection] ?? []);
    return items.filter((item) => !ids.has(item.id));
  };
  const personal = state.personalOS ?? createDefaultPersonalOS();
  const personalOS: PersonalOSData = {
    ...personal,
    tasks: without("tasks", personal.tasks ?? []),
    routines: without("routines", personal.routines ?? []),
    routineCheckIns: (personal.routineCheckIns ?? []).filter((item) => !(deleted.routineCheckIns ?? []).includes(item.routineId + ":" + item.date)),
    challenge: {
      ...personal.challenge,
      commitments: without("commitments", personal.challenge?.commitments ?? []),
      checkIns: (personal.challenge?.checkIns ?? []).filter((item) => !(deleted.challengeCheckIns ?? []).includes(item.date)),
    },
    growth: {
      ...personal.growth,
      goals: without("growth.goals", personal.growth?.goals ?? []),
      learning: without("growth.learning", personal.growth?.learning ?? []),
      skills: without("growth.skills", personal.growth?.skills ?? []),
      projects: without("growth.projects", personal.growth?.projects ?? []),
      milestones: without("growth.milestones", personal.growth?.milestones ?? []),
    },
  };
  return {
    ...state,
    accounts: without("accounts", state.accounts),
    transactions: without("transactions", state.transactions),
    goals: without("goals", state.goals),
    reviews: without("reviews", state.reviews),
    budgets: without("budgets", state.budgets),
    recurring: without("recurring", state.recurring),
    opportunities: without("opportunities", state.opportunities),
    incomeSources: without("incomeSources", state.incomeSources),
    inbox: without("inbox", state.inbox),
    decisions: without("decisions", state.decisions),
    allocations: without("allocations", state.allocations ?? []),
    debts: without("debts", state.debts ?? []),
    personalOS,
  };
}

function addDeletionMarkers(state: FinanceState, additions: Record<string, string[]>): FinanceState {
  return { ...state, deletedRecords: mergeDeletionLedgers(state.deletedRecords, additions) };
}

/** Keep goal.saved aligned with its linked contribution transaction. */
export function adjustGoalSavedForTransaction(
  state: FinanceState,
  goals: Goal[],
  transaction: Transaction,
  direction: 1 | -1,
): Goal[] {
  if ((transaction.type !== "expense" && transaction.type !== "transfer") || !transaction.goalId) return goals;
  const amount = transactionToBase(state, transaction);
  if (amount === null) return goals;
  return goals.map((goal) =>
    goal.id === transaction.goalId
      ? { ...goal, saved: Math.max(0, goal.saved + direction * amount) }
      : goal,
  );
}

/** Update a transaction while reversing and reapplying any linked goal funding. */
function adjustDebtForTransaction(debts: Debt[], transaction: Transaction, direction: 1 | -1): Debt[] {
  const payment = transaction.debtPayment;
  if (!payment) return debts;
  return debts.map((debt) => debt.id === payment.debtId
    ? { ...debt, balance: Math.max(0, debt.balance - direction * payment.principalAmount), updatedAt: new Date().toISOString() }
    : debt);
}

/** Post a debt repayment once. Principal reduces the liability; interest is the only expense. */
export function postDebtPaymentInState(
  state: FinanceState,
  debtId: string,
  accountId: string,
  principalAmount: number,
  interestAmount: number,
  paymentId: string,
  paidAt = new Date().toISOString(),
): FinanceState {
  const debt = (state.debts ?? []).find((item) => item.id === debtId);
  const account = state.accounts.find((item) => item.id === accountId);
  const total = principalAmount + interestAmount;
  const transactionId = `debt-payment-${paymentId}`;
  if (!debt || !account || !paymentId || state.transactions.some((item) => item.id === transactionId) ||
    state.deletedRecords?.transactions?.includes(transactionId) ||
    account.currency !== debt.currency ||
    !Number.isFinite(principalAmount) || principalAmount <= 0 || principalAmount > debt.balance ||
    !Number.isFinite(interestAmount) || interestAmount < 0 || !Number.isFinite(total) || total <= 0 ||
    account.balance < total) return state;
  const transaction: Transaction = {
    id: transactionId,
    type: "expense",
    amount: total,
    category: "Debt",
    accountId,
    date: paidAt,
    description: `Repayment — ${debt.name}`,
    debtPayment: { debtId, principalAmount, interestAmount },
  };
  const prepared = prepareTransaction(state, transaction);
  if (!prepared) return state;
  return {
    ...state,
    accounts: applyTxToAccounts(state.accounts, prepared),
    debts: adjustDebtForTransaction(state.debts ?? [], prepared, 1),
    transactions: [prepared, ...state.transactions],
  };
}

export function updateTransactionWithReversal(
  state: FinanceState,
  id: string,
  patch: Partial<Omit<Transaction, "id">>,
): FinanceState {
  const old = state.transactions.find((transaction) => transaction.id === id);
  if (!old) return state;
  const accountsAfterReversal = applyTxToAccounts(state.accounts, reverseTransaction(old));
  const goalsAfterReversal = adjustGoalSavedForTransaction(state, state.goals, old, -1);
  const debtsAfterReversal = adjustDebtForTransaction(state.debts ?? [], old, -1);
  const stateAfterReversal = { ...state, accounts: accountsAfterReversal, debts: debtsAfterReversal };
  const updated = prepareTransaction(stateAfterReversal, { ...old, ...patch });
  if (!updated) return state;
  const goals = adjustGoalSavedForTransaction(stateAfterReversal, goalsAfterReversal, updated, 1);
  return {
    ...state,
    accounts: applyTxToAccounts(accountsAfterReversal, updated),
    goals,
    debts: adjustDebtForTransaction(debtsAfterReversal, updated, 1),
    transactions: state.transactions.map((transaction) => transaction.id === id ? updated : transaction),
  };
}

/** Remove a transaction and reverse both its account effect and any goal funding. */
export function removeTransactionWithReversal(state: FinanceState, id: string): FinanceState {
  const transaction = state.transactions.find((item) => item.id === id);
  if (!transaction) return state;
  const goals = adjustGoalSavedForTransaction(state, state.goals, transaction, -1);
  const debts = adjustDebtForTransaction(state.debts ?? [], transaction, -1);
  return addDeletionMarkers({
    ...state,
    accounts: applyTxToAccounts(state.accounts, reverseTransaction(transaction)),
    goals,
    debts,
    transactions: state.transactions.filter((item) => item.id !== id),
  }, { transactions: [id] });
}

/**
 * Removes an account and reverses every transaction touching it before
 * deletion, so surviving accounts retain correct balances.
 */
export function removeAccountWithReversal(state: FinanceState, accountId: string): FinanceState {
  const affected = state.transactions.filter(
    (transaction) => transaction.accountId === accountId || transaction.toAccountId === accountId,
  );
  let accounts = state.accounts;
  let goals = state.goals;
  let debts = state.debts ?? [];
  for (const transaction of affected) {
    accounts = applyTxToAccounts(accounts, reverseTransaction(transaction));
    goals = adjustGoalSavedForTransaction(state, goals, transaction, -1);
    debts = adjustDebtForTransaction(debts, transaction, -1);
  }
  const allocations = state.allocations.filter((allocation) => allocation.accountId === accountId).map((allocation) => allocation.id);
  const next: FinanceState = {
    ...state,
    accounts: accounts.filter((account) => account.id !== accountId),
    goals,
    debts,
    transactions: state.transactions.filter(
      (transaction) => transaction.accountId !== accountId && transaction.toAccountId !== accountId,
    ),
    allocations: state.allocations.filter((allocation) => allocation.accountId !== accountId),
  };
  return addDeletionMarkers(next, {
    accounts: [accountId],
    transactions: affected.map((transaction) => transaction.id),
    allocations,
  });
}

/** Mark an opportunity paid once and post its matching income transaction. */
export function markOpportunityPaidInState(
  state: FinanceState,
  opportunityId: string,
  accountId: string,
  paidAt = new Date().toISOString(),
): FinanceState {
  const opportunity = state.opportunities.find((item) => item.id === opportunityId);
  const paymentTransactionId = `opportunity-payment-${opportunityId}`;
  if (!opportunity || opportunity.status === "paid" ||
    state.transactions.some((transaction) => transaction.id === paymentTransactionId) ||
    !Number.isFinite(opportunity.amount) || opportunity.amount <= 0) return state;
  const account = state.accounts.find((item) => item.id === accountId);
  if (!account) return state;
  const localAmount = convertFromBase(opportunity.amount, account.currency, state.profile);
  if (localAmount === null || !Number.isFinite(localAmount) || localAmount <= 0) return state;
  const rawTransaction: Transaction = {
    id: paymentTransactionId,
    type: "income",
    amount: localAmount,
    category: "Business",
    accountId,
    date: paidAt,
    description: `Payment from ${opportunity.client}`,
  };
  const transaction = prepareTransaction(state, rawTransaction);
  if (!transaction) return state;
  return {
    ...state,
    accounts: applyTxToAccounts(state.accounts, transaction),
    transactions: [transaction, ...state.transactions],
    opportunities: state.opportunities.map((item) =>
      item.id === opportunityId ? { ...item, status: "paid", paidDate: paidAt } : item,
    ),
  };
}

/** Post estimated investment growth once for a specific confirmed-rate period. */
export function postAccountGrowthInState(
  state: FinanceState,
  accountId: string,
  amount: number,
  expectedRateUpdatedAt: string | undefined,
  postedAt = new Date().toISOString(),
): FinanceState {
  if (!Number.isFinite(amount) || amount <= 0 || !expectedRateUpdatedAt) return state;
  const account = state.accounts.find((item) => item.id === accountId);
  if (!account || account.type !== "investment" || account.rateUpdatedAt !== expectedRateUpdatedAt) return state;
  const growthTransactionId = `investment-growth-${accountId}-${expectedRateUpdatedAt}`;
  if (state.transactions.some((transaction) => transaction.id === growthTransactionId)) return state;
  const rawTransaction: Transaction = {
    id: growthTransactionId,
    type: "income",
    amount,
    category: "Investment",
    accountId,
    date: postedAt,
    description: "Interest/growth accrued",
  };
  const transaction = prepareTransaction(state, rawTransaction);
  if (!transaction) return state;
  return {
    ...state,
    accounts: applyTxToAccounts(state.accounts, transaction).map((item) =>
      item.id === accountId ? { ...item, rateUpdatedAt: postedAt } : item,
    ),
    transactions: [transaction, ...state.transactions],
  };
}

function findRemovedIds<T extends { id: string }>(before: T[], after: T[]): string[] {
  const remaining = new Set(after.map((item) => item.id));
  return before.filter((item) => !remaining.has(item.id)).map((item) => item.id);
}

function personalOSDeletionMarkers(before: PersonalOSData, after: PersonalOSData): Record<string, string[]> {
  const markers: Record<string, string[]> = {};
  const add = (key: string, ids: string[]) => { if (ids.length) markers[key] = ids; };
  add("tasks", findRemovedIds(before.tasks ?? [], after.tasks ?? []));
  add("routines", findRemovedIds(before.routines ?? [], after.routines ?? []));
  const routineKeys = new Set((after.routineCheckIns ?? []).map((item) => item.routineId + ":" + item.date));
  add("routineCheckIns", (before.routineCheckIns ?? []).filter((item) => !routineKeys.has(item.routineId + ":" + item.date)).map((item) => item.routineId + ":" + item.date));
  add("commitments", findRemovedIds(before.challenge?.commitments ?? [], after.challenge?.commitments ?? []));
  const challengeDates = new Set((after.challenge?.checkIns ?? []).map((item) => item.date));
  add("challengeCheckIns", (before.challenge?.checkIns ?? []).filter((item) => !challengeDates.has(item.date)).map((item) => item.date));
  for (const key of ["goals", "learning", "skills", "projects", "milestones"] as const) {
    add("growth." + key, findRemovedIds(before.growth?.[key] ?? [], after.growth?.[key] ?? []));
  }
  return markers;
}

export function mergeStates(local: FinanceState, cloud: FinanceState): FinanceState {
  const merged: FinanceState = {
    profile: mergeProfile(local.profile, cloud.profile),
    accounts: mergeById(local.accounts, cloud.accounts),
    transactions: mergeById(local.transactions, cloud.transactions),
    goals: mergeGoals(local.goals, cloud.goals),
    reviews: mergeById(local.reviews, cloud.reviews),
    budgets: mergeById(local.budgets, cloud.budgets),
    recurring: mergeById(local.recurring, cloud.recurring),
    opportunities: mergeById(local.opportunities, cloud.opportunities),
    incomeSources: mergeById(local.incomeSources, cloud.incomeSources),
    inbox: mergeById(local.inbox, cloud.inbox),
    decisions: mergeById(local.decisions, cloud.decisions),
    allocations: mergeById(local.allocations ?? [], cloud.allocations ?? []),
    debts: mergeByUpdatedAt(local.debts ?? [], cloud.debts ?? []),
    netWorthSnapshots: mergeNetWorthSnapshots(local.netWorthSnapshots ?? [], cloud.netWorthSnapshots ?? []),
    personalOS: mergePersonalOSState(
      local.personalOS ?? createDefaultPersonalOS(),
      cloud.personalOS ?? createDefaultPersonalOS(),
    ),
    deletedRecords: mergeDeletionLedgers(local.deletedRecords, cloud.deletedRecords),
  };
  return applyDeletionLedger(merged);
}

export function FinanceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FinanceState>(defaultState);
  const [hydratedForKey, setHydratedForKey] = useState<string | null>(null);
  const [legacyBackupAvailable, setLegacyBackupAvailable] = useState(false);
  const [pendingBackupImport, setPendingBackupImport] = useState(false);
  const [syncStatus, setSyncStatus] = useState<Ctx["syncStatus"]>("local");
  const { data: session, isPending: sessionPending } = useSession();
  const userId = session?.user?.id;
  const storageKey = userId ? `${STORAGE_KEY}:user:${userId}` : `${STORAGE_KEY}:guest`;
  const importedBackupKey = `${STORAGE_KEY}:legacy-imported:${userId ?? "guest"}`;
  const hydrated = !sessionPending && hydratedForKey === storageKey;
  const cloudReady = useRef(false);
  const cloudRevision = useRef<string | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Always-current mirror of state, readable synchronously inside async
  // callbacks without the stale-closure problem a plain effect dependency
  // would have.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (sessionPending) return;
    try {
      const raw = localStorage.getItem(storageKey);
      const loaded = raw ? normalizeFinanceState(JSON.parse(raw)) : defaultState;
      setState(applyDeletionLedger(pruneAllocations(processDueRecurring(loaded))));
    } catch {
      setState(defaultState);
    }
    try {
      setLegacyBackupAvailable(
        !localStorage.getItem(importedBackupKey) &&
        (Boolean(localStorage.getItem(LEGACY_STORAGE_KEY)) ||
          Boolean(localStorage.getItem(LEGACY_PERSONAL_OS_KEY)) ||
          Boolean(userId && localStorage.getItem(GUEST_STORAGE_KEY))),
      );
    } catch {
      setLegacyBackupAvailable(false);
    }
    setSyncStatus(userId ? "syncing" : "local");
    setHydratedForKey(storageKey);
  }, [sessionPending, storageKey, userId, importedBackupKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Storage may be full or unavailable (e.g. private browsing) — data
      // stays in memory for this session even though it won't persist.
    }
  }, [state, hydrated, storageKey]);

  // Record a daily net-worth point whenever the underlying financial position changes.
  // The latest point for a day is retained; incomplete FX snapshots remain flagged.
  useEffect(() => {
    if (!hydrated) return;
    setState((current) => {
      const hasFinancialData = current.accounts.length > 0 || current.transactions.length > 0 ||
        (current.debts?.length ?? 0) > 0 || current.profile.savings > 0 ||
        current.profile.investments > 0 || current.profile.debt > 0;
      if (!hasFinancialData) return current;
      const metrics = computeMetrics(current);
      const timeZone = current.personalOS?.calendar.timezone || "Africa/Nairobi";
      let date: string;
      try {
        date = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      } catch {
        date = new Date().toISOString().slice(0, 10);
      }
      const recordedAt = new Date().toISOString();
      const snapshot: NetWorthSnapshot = {
        date,
        netWorth: metrics.netWorth,
        assets: metrics.netWorth + metrics.totalDebt,
        liabilities: metrics.totalDebt,
        currency: current.profile.currency,
        missingFxCurrencies: metrics.missingFxCurrencies,
        recordedAt,
      };
      const existing = current.netWorthSnapshots?.find((item) => item.date === date);
      if (existing && existing.netWorth === snapshot.netWorth && existing.assets === snapshot.assets &&
        existing.liabilities === snapshot.liabilities && existing.currency === snapshot.currency &&
        existing.missingFxCurrencies.join("|") === snapshot.missingFxCurrencies.join("|")) return current;
      return {
        ...current,
        netWorthSnapshots: [...(current.netWorthSnapshots ?? []).filter((item) => item.date !== date), snapshot]
          .sort((left, right) => left.date.localeCompare(right.date))
          .slice(-365),
      };
    });
  }, [hydrated, state.accounts, state.transactions, state.profile, state.debts, state.personalOS?.calendar.timezone]);
  useEffect(() => {
    if (!hydrated || !pendingBackupImport) return;
    try {
      // The scoped copy is written before the old backup is marked as imported.
      localStorage.setItem(storageKey, JSON.stringify(state));
      localStorage.setItem(importedBackupKey, "true");
      setPendingBackupImport(false);
    } catch {
      setLegacyBackupAvailable(true);
      setSyncStatus("error");
      setPendingBackupImport(false);
    }
  }, [state, hydrated, pendingBackupImport, storageKey, importedBackupKey]);

  // On login: pull the cloud copy if one exists, otherwise treat the
  // current (local) state as the first cloud save. Runs once per session.
  useEffect(() => {
    if (!hydrated || sessionPending || !userId) {
      cloudReady.current = false;
      if (!sessionPending && !userId) setSyncStatus("local");
      return;
    }
    let cancelled = false;
    cloudReady.current = false;
    setSyncStatus("syncing");
    const snapshotAtPullStart = stateRef.current;
    (async () => {
      try {
        const res = await fetch("/api/finance-data");
        if (!res.ok) throw new Error(`GET /api/finance-data failed: ${res.status}`);
        const body = (await res.json()) as { data: FinanceState | null; revision: string | null };
        cloudRevision.current = body.revision;
        if (cancelled) return;
        if (body.data) {
          const cloudData = pruneAllocations(
            processDueRecurring({ ...defaultState, ...body.data }),
          );
          setState((current) => {
            // If nothing changed locally while the pull was in flight, it's
            // safe to just take the cloud copy. If the user made edits
            // during that window (e.g. added a goal right after logging
            // in), merge rather than silently discarding them.
            if (current === snapshotAtPullStart) return cloudData;
            return mergeStates(current, cloudData);
          });
        } else {
          const seedResponse = await fetch("/api/finance-data", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data: stateRef.current, expectedRevision: null }),
          });
          if (!seedResponse.ok) {
            throw new Error(`PUT /api/finance-data failed: ${seedResponse.status}`);
          }
          const seedBody = (await seedResponse.json()) as { revision: string };
          cloudRevision.current = seedBody.revision;
        }
        if (!cancelled) {
          cloudReady.current = true;
          setSyncStatus("synced");
        }
      } catch {
        if (!cancelled) setSyncStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only re-run when the logged-in user changes, not on every state edit.
  }, [hydrated, sessionPending, userId]);

  // While logged in and past the initial pull, debounce-save edits to the cloud.
  useEffect(() => {
    if (!hydrated || sessionPending || !userId || !cloudReady.current) return;
    setSyncStatus("syncing");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
        try {
          const saved = await saveWithConflictRecovery({
            snapshot: stateRef.current,
            expectedRevision: cloudRevision.current,
            fetcher: fetch,
            merge: mergeStates,
            normalize: normalizeFinanceState,
            onMerged: setState,
          });
          cloudRevision.current = saved.revision;
          setSyncStatus("synced");
        } catch {
          setSyncStatus("error");
        }
      });
    }, 1200);
    return () => clearTimeout(saveTimer.current);
  }, [state, hydrated, sessionPending, userId]);

  const api = useMemo<Ctx>(
    () => ({
      state: hydrated ? state : defaultState,
      hydrated,
      legacyBackupAvailable: hydrated && legacyBackupAvailable,
      importLegacyBackup: () => {
        if (!hydrated || (userId && !cloudReady.current)) return;
        try {
          const financeRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
          const guestRaw = userId ? localStorage.getItem(GUEST_STORAGE_KEY) : null;
          const personalRaw = localStorage.getItem(LEGACY_PERSONAL_OS_KEY);
          const financeBackup = financeRaw ? normalizeFinanceState(JSON.parse(financeRaw)) : null;
          const guestBackup = guestRaw ? normalizeFinanceState(JSON.parse(guestRaw)) : null;
          const backup = guestBackup && financeBackup
            ? mergeStates(guestBackup, financeBackup)
            : guestBackup ?? financeBackup;
          const legacyPersonal = personalRaw
            ? (JSON.parse(personalRaw) as Partial<PersonalOSData>)
            : null;

          if (!backup && !legacyPersonal) {
            setLegacyBackupAvailable(false);
            return;
          }

          setState((current) => {
            const merged = backup ? mergeStates(current, backup) : current;
            const currentProfileHasData =
              current.profile.currency !== "KSh" ||
              current.profile.monthlyIncome > 0 ||
              current.profile.fixedExpenses > 0 ||
              current.profile.variableExpenses > 0 ||
              current.profile.savings > 0 ||
              current.profile.investments > 0 ||
              current.profile.debt > 0 ||
              (current.profile.vision?.length ?? 0) > 0;
            const personalBase = merged.personalOS ?? createDefaultPersonalOS();
            const migratedPersonal = legacyPersonal
              ? mergeLegacyPersonalOS(personalBase, legacyPersonal)
              : personalBase;

            const growthItems = new Map<string, GrowthItem>();
            for (const item of [
              ...(personalBase.growth?.goals ?? []),
              ...(legacyPersonal?.growth?.goals ?? []),
            ]) growthItems.set(item.id, item);

            const sourceIds = new Set(merged.goals.map((goal) => goal.sourceId).filter(Boolean));
            const additions: Goal[] = Array.from(growthItems.values())
              .filter((item) => !sourceIds.has(item.id))
              .map((item) => legacyGrowthGoalToGoal(item));

            return {
              ...merged,
              profile: currentProfileHasData || !backup ? current.profile : backup.profile,
              goals: [...merged.goals, ...additions],
              personalOS: {
                ...migratedPersonal,
                growth: { ...migratedPersonal.growth, goals: [] },
                legacyMigrationVersion: 1,
              },
            };
          });
          setPendingBackupImport(true);
          setLegacyBackupAvailable(false);
        } catch {
          setSyncStatus("error");
        }
      },
      dismissLegacyBackup: () => setLegacyBackupAvailable(false),
      setPersonalOS: (update) =>
        setState((s) => {
          const current = s.personalOS ?? createDefaultPersonalOS();
          const next = typeof update === "function" ? update(current) : { ...current, ...update };
          return { ...addDeletionMarkers(s, personalOSDeletionMarkers(current, next)), personalOS: next };
        }),
      setGoals: (update) =>
        setState((s) => ({
          ...s,
          goals: typeof update === "function" ? update(s.goals) : update,
        })),
      setProfile: (p) => setState((s) => ({ ...s, profile: { ...s.profile, ...p } })),
      addAccount: (a) =>
        setState((s) => ({ ...s, accounts: [...s.accounts, { ...a, id: uid() }] })),
      addAccountWithOpeningBalance: (a, openingBalance) =>
        setState((s) => {
          if (!Number.isFinite(openingBalance)) return s;
          const id = uid();
          const newAccount: Account = { ...a, id, balance: 0 };
          let accounts = [...s.accounts, newAccount];
          let transactions = s.transactions;
          if (openingBalance !== 0) {
            const tx: Transaction = {
              id: uid(),
              type: openingBalance >= 0 ? "income" : "expense",
              amount: Math.abs(openingBalance),
              category: "Other",
              accountId: id,
              date: new Date().toISOString(),
              description: "Opening balance",
              isOpeningBalance: true,
            };
            const prepared = prepareTransaction({ ...s, accounts }, tx) ?? tx;
            accounts = applyTxToAccounts(accounts, prepared);
            transactions = [prepared, ...transactions];
          }
          return { ...s, accounts, transactions };
        }),
      recordOpeningBalance: (accountId) =>
        setState((s) => {
          const acct = s.accounts.find((a) => a.id === accountId);
          if (!acct || acct.balance === 0) return s;
          const alreadyHas = s.transactions.some(
            (t) => t.accountId === accountId && t.isOpeningBalance,
          );
          if (alreadyHas) return s;
          const tx: Transaction = {
            id: uid(),
            type: acct.balance >= 0 ? "income" : "expense",
            amount: Math.abs(acct.balance),
            category: "Other",
            accountId,
            date: new Date().toISOString(),
            description: "Opening balance (recorded retroactively)",
            isOpeningBalance: true,
          };
          // Backfill only — the balance is already correct, so this
          // deliberately does NOT go through applyTxToAccounts.
          const prepared = prepareTransaction(s, tx);
          if (!prepared) return s;
          return { ...s, transactions: [prepared, ...s.transactions] };
        }),
      updateAccount: (id, patch) =>
        setState((s) => ({
          ...s,
          accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)),
        })),
      removeAccount: (id) => setState((s) => removeAccountWithReversal(s, id)),
      addTransaction: (t) =>
        setState((s) => {
          const tx = prepareTransaction(s, { ...t, id: uid() });
          if (!tx) return s;
          return {
            ...s,
            accounts: applyTxToAccounts(s.accounts, tx),
            transactions: [tx, ...s.transactions],
          };
        }),
      updateTransaction: (id, patch) =>
        setState((s) => updateTransactionWithReversal(s, id, patch)),
      postAccountGrowth: (accountId, amount, expectedRateUpdatedAt) =>
        setState((s) => postAccountGrowthInState(s, accountId, amount, expectedRateUpdatedAt)),
      removeTransaction: (id) =>
        setState((s) => removeTransactionWithReversal(s, id)),
      addGoal: (g) =>
        setState((s) => {
          const now = new Date().toISOString();
          const kind = g.kind ?? "financial";
          const initialProgress = kind === "financial"
            ? (g.target > 0 ? Math.round((g.saved / g.target) * 100) : 0)
            : (g.progress ?? 0);
          return {
            ...s,
            goals: [
              ...s.goals,
              {
                ...g,
                kind,
                id: uid(),
                createdAt: now,
                updatedAt: now,
                progressHistory: g.progressHistory ?? [{ date: now.slice(0, 10), progress: Math.max(0, Math.min(100, initialProgress)), updatedAt: now }],
              },
            ],
          };
        }),
      updateGoal: (id, patch) =>
        setState((s) => {
          const now = new Date().toISOString();
          const date = now.slice(0, 10);
          return {
            ...s,
            goals: s.goals.map((goal) => {
              if (goal.id !== id) return goal;
              const nextProgress = patch.progress !== undefined
                ? patch.progress
                : patch.status === "Completed" && goal.kind === "personal"
                  ? 100
                  : undefined;
              let progressHistory = goal.progressHistory ?? [];
              if (nextProgress !== undefined) {
                const entry = { date, progress: Math.max(0, Math.min(100, nextProgress)), updatedAt: now };
                const existingIndex = progressHistory.findIndex((item) => item.date === date);
                progressHistory = existingIndex >= 0
                  ? progressHistory.map((item, index) => index === existingIndex ? entry : item)
                  : [...progressHistory, entry];
              }
              return {
                ...goal,
                ...patch,
                ...(nextProgress !== undefined ? { progress: Math.max(0, Math.min(100, nextProgress)) } : {}),
                progressHistory,
                updatedAt: now,
              };
            }),
          };
        }),
      removeGoal: (id) =>
        setState((s) => {
          const allocations = s.allocations.filter((al) => al.goalId === id).map((al) => al.id);
          return addDeletionMarkers({ ...s, goals: s.goals.filter((g) => g.id !== id), allocations: s.allocations.filter((al) => al.goalId !== id) }, { goals: [id], allocations });
        }),
      setAllocation: (goalId, accountId, amount) =>
        setState((s) => {
          const existing = s.allocations.find(
            (a) => a.goalId === goalId && a.accountId === accountId,
          );
          if (!(amount > 0)) {
            return existing
              ? { ...s, allocations: s.allocations.filter((a) => a.id !== existing.id) }
              : s;
          }
          const check = validateAllocation(s.accounts, s.allocations, accountId, goalId, amount);
          if (!check.ok) return s;
          const now = new Date().toISOString();
          if (existing) {
            return {
              ...s,
              allocations: s.allocations.map((a) =>
                a.id === existing.id ? { ...a, amount, updatedAt: now } : a,
              ),
            };
          }
          const allocation: Allocation = {
            id: uid(),
            goalId,
            accountId,
            amount,
            createdAt: now,
            updatedAt: now,
          };
          return { ...s, allocations: [...s.allocations, allocation] };
        }),
      removeAllocation: (id) =>
        setState((s) => addDeletionMarkers({ ...s, allocations: s.allocations.filter((a) => a.id !== id) }, { allocations: [id] })),
      contributeToGoal: (goalId, accountId, amount) =>
        setState((s) => {
          if (!Number.isFinite(amount) || amount <= 0) return s;
          const goal = s.goals.find((g) => g.id === goalId);
          const account = s.accounts.find((item) => item.id === accountId);
          if (!goal || !account) return s;
          const baseAmount = convertToBase(amount, account.currency, s.profile);
          if (baseAmount === null) return s;
          const rawTx: Transaction = {
            id: uid(),
            type: "expense",
            amount,
            category: "Savings",
            accountId,
            goalId,
            date: new Date().toISOString(),
            description: `Contribution to ${goal.name}`,
          };
          const tx = prepareTransaction(s, rawTx);
          if (!tx) return s;
          return {
            ...s,
            accounts: applyTxToAccounts(s.accounts, tx),
            transactions: [tx, ...s.transactions],
            goals: s.goals.map((g) => (g.id === goalId ? { ...g, saved: g.saved + baseAmount } : g)),
          };
        }),
      addReview: (r) =>
        setState((s) => ({
          ...s,
          reviews: [{ ...r, id: uid(), createdAt: new Date().toISOString() }, ...s.reviews],
        })),
      addBudget: (b) => setState((s) => ({ ...s, budgets: [...s.budgets, { ...b, id: uid() }] })),
      updateBudget: (id, patch) =>
        setState((s) => ({
          ...s,
          budgets: s.budgets.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        })),
      removeBudget: (id) =>
        setState((s) => addDeletionMarkers({ ...s, budgets: s.budgets.filter((b) => b.id !== id) }, { budgets: [id] })),
      addRecurring: (r) =>
        setState((s) => ({
          ...s,
          recurring: [...s.recurring, { ...r, id: uid(), createdAt: new Date().toISOString() }],
        })),
      updateRecurring: (id, patch) =>
        setState((s) => ({
          ...s,
          recurring: s.recurring.map((r) => (r.id === id ? { ...r, ...patch } : r)),
        })),
      removeRecurring: (id) =>
        setState((s) => addDeletionMarkers({ ...s, recurring: s.recurring.filter((r) => r.id !== id) }, { recurring: [id] })),
      addOpportunity: (o) =>
        setState((s) => ({
          ...s,
          opportunities: [
            { ...o, id: uid(), createdAt: new Date().toISOString() },
            ...s.opportunities,
          ],
        })),
      updateOpportunity: (id, patch) =>
        setState((s) => ({
          ...s,
          opportunities: s.opportunities.map((o) => (o.id === id ? { ...o, ...patch } : o)),
        })),
      removeOpportunity: (id) =>
        setState((s) => addDeletionMarkers({ ...s, opportunities: s.opportunities.filter((o) => o.id !== id) }, { opportunities: [id] })),
      markOpportunityPaid: (id, accountId) =>
        setState((s) => markOpportunityPaidInState(s, id, accountId)),
      addIncomeSource: (src) =>
        setState((s) => ({
          ...s,
          incomeSources: [
            ...s.incomeSources,
            { ...src, id: uid(), createdAt: new Date().toISOString() },
          ],
        })),
      updateIncomeSource: (id, patch) =>
        setState((s) => ({
          ...s,
          incomeSources: s.incomeSources.map((src) => (src.id === id ? { ...src, ...patch } : src)),
        })),
      removeIncomeSource: (id) =>
        setState((s) => addDeletionMarkers({ ...s, incomeSources: s.incomeSources.filter((src) => src.id !== id) }, { incomeSources: [id] })),
      addInboxItem: (item) =>
        setState((s) => ({
          ...s,
          inbox: [
            { ...item, id: uid(), status: "new", createdAt: new Date().toISOString() },
            ...s.inbox,
          ],
        })),
      updateInboxItem: (id, patch) =>
        setState((s) => ({
          ...s,
          inbox: s.inbox.map((i) => (i.id === id ? { ...i, ...patch } : i)),
        })),
      archiveInboxItem: (id) =>
        setState((s) => ({
          ...s,
          inbox: s.inbox.map((i) =>
            i.id === id ? { ...i, status: "archived", archivedAt: new Date().toISOString() } : i,
          ),
        })),
      removeInboxItem: (id) =>
        setState((s) => addDeletionMarkers({ ...s, inbox: s.inbox.filter((i) => i.id !== id) }, { inbox: [id] })),
      convertInboxItemToTask: (id, task) =>
        setState((s) => {
          const item = s.inbox.find((entry) => entry.id === id && entry.status === "new");
          if (!item || !task.title.trim() || !task.dueDate) return s;
          const now = new Date().toISOString();
          const taskId = uid();
          const personalOS = s.personalOS ?? createDefaultPersonalOS();
          return {
            ...s,
            personalOS: { ...personalOS, tasks: [...personalOS.tasks, { ...task, id: taskId, createdAt: now }], updatedAt: now },
            inbox: s.inbox.map((entry) => entry.id === id ? { ...entry, status: "archived", archivedAt: now, convertedAt: now, convertedTo: { type: "task", id: taskId } } : entry),
          };
        }),
      convertInboxItemToGoal: (id, goal) =>
        setState((s) => {
          const item = s.inbox.find((entry) => entry.id === id && entry.status === "new");
          if (!item || !goal.name.trim() || goal.target < 0 || goal.saved < 0) return s;
          const now = new Date().toISOString();
          const goalId = uid();
          const kind = goal.kind ?? "personal";
          const initialProgress = kind === "financial" ? (goal.target > 0 ? Math.round((goal.saved / goal.target) * 100) : 0) : (goal.progress ?? 0);
          return {
            ...s,
            goals: [...s.goals, { ...goal, kind, id: goalId, createdAt: now, updatedAt: now, progressHistory: goal.progressHistory ?? [{ date: now.slice(0, 10), progress: Math.max(0, Math.min(100, initialProgress)), updatedAt: now }] }],
            inbox: s.inbox.map((entry) => entry.id === id ? { ...entry, status: "archived", archivedAt: now, convertedAt: now, convertedTo: { type: "goal", id: goalId } } : entry),
          };
        }),
      convertInboxItemToExpense: (id, transaction) =>
        setState((s) => {
          const item = s.inbox.find((entry) => entry.id === id && entry.status === "new");
          if (!item || transaction.type !== "expense" || !Number.isFinite(transaction.amount) || transaction.amount <= 0) return s;
          const tx = prepareTransaction(s, { ...transaction, id: uid() });
          if (!tx || tx.type !== "expense") return s;
          const now = new Date().toISOString();
          return {
            ...s,
            accounts: applyTxToAccounts(s.accounts, tx),
            transactions: [tx, ...s.transactions],
            inbox: s.inbox.map((entry) => entry.id === id ? { ...entry, status: "archived", archivedAt: now, convertedAt: now, convertedTo: { type: "transaction", id: tx.id } } : entry),
          };
        }),
      convertInboxItemToTransaction: (id, transaction) =>
        setState((s) => {
          const item = s.inbox.find((entry) => entry.id === id && entry.status === "new");
          if (!item || !["expense", "investment"].includes(transaction.type) || !Number.isFinite(transaction.amount) || transaction.amount <= 0) return s;
          const tx = prepareTransaction(s, { ...transaction, id: uid() });
          if (!tx || (tx.type !== "expense" && tx.type !== "investment")) return s;
          const now = new Date().toISOString();
          return {
            ...s,
            accounts: applyTxToAccounts(s.accounts, tx),
            transactions: [tx, ...s.transactions],
            inbox: s.inbox.map((entry) => entry.id === id ? { ...entry, status: "archived", archivedAt: now, convertedAt: now, convertedTo: { type: "transaction", id: tx.id } } : entry),
          };
        }),
      convertInboxItemToOpportunity: (id, opportunity) =>
        setState((s) => {
          const item = s.inbox.find((entry) => entry.id === id && entry.status === "new");
          if (!item || !opportunity.client.trim() || !Number.isFinite(opportunity.amount) || opportunity.amount < 0) return s;
          const now = new Date().toISOString();
          const opportunityId = uid();
          return {
            ...s,
            opportunities: [{ ...opportunity, id: opportunityId, createdAt: now }, ...s.opportunities],
            inbox: s.inbox.map((entry) => entry.id === id ? { ...entry, status: "archived", archivedAt: now, convertedAt: now, convertedTo: { type: "opportunity", id: opportunityId } } : entry),
          };
        }),
      addDecision: (d) =>
        setState((s) => ({
          ...s,
          decisions: [{ ...d, id: uid(), createdAt: new Date().toISOString() }, ...s.decisions],
        })),
      recordDecisionOutcome: (id, outcome, note) =>
        setState((s) => ({
          ...s,
          decisions: s.decisions.map((d) =>
            d.id === id
              ? { ...d, outcome, outcomeNote: note, outcomeRecordedAt: new Date().toISOString() }
              : d,
          ),
        })),
      removeDecision: (id) =>
        setState((s) => addDeletionMarkers({ ...s, decisions: s.decisions.filter((d) => d.id !== id) }, { decisions: [id] })),
      addDebt: (debt) =>
        setState((s) => {
          const now = new Date().toISOString();
          return { ...s, debts: [...(s.debts ?? []), { ...debt, id: uid(), createdAt: now, updatedAt: now }] };
        }),
      updateDebt: (id, patch) =>
        setState((s) => ({
          ...s,
          debts: (s.debts ?? []).map((debt) => debt.id === id
            ? { ...debt, ...patch, balance: patch.balance === undefined ? debt.balance : Math.max(0, patch.balance), updatedAt: new Date().toISOString() }
            : debt),
        })),
      removeDebt: (id) =>
        setState((s) => addDeletionMarkers({ ...s, debts: (s.debts ?? []).filter((debt) => debt.id !== id) }, { debts: [id] })),
      postDebtPayment: (debtId, accountId, principalAmount, interestAmount, paymentId, paidAt) =>
        setState((s) => postDebtPaymentInState(s, debtId, accountId, principalAmount, interestAmount, paymentId, paidAt)),
      resetFinancialData: () =>
        setState((s) => {
          const retainedGoals = s.goals.filter((goal) => goal.kind === "personal");
          const removedGoalIds = s.goals.filter((goal) => goal.kind !== "personal").map((goal) => goal.id);
          const removed = {
            accounts: s.accounts.map((item) => item.id),
            transactions: s.transactions.map((item) => item.id),
            goals: removedGoalIds,
            reviews: s.reviews.map((item) => item.id),
            budgets: s.budgets.map((item) => item.id),
            recurring: s.recurring.map((item) => item.id),
            opportunities: s.opportunities.map((item) => item.id),
            incomeSources: s.incomeSources.map((item) => item.id),
            inbox: s.inbox.map((item) => item.id),
            decisions: s.decisions.map((item) => item.id),
            allocations: s.allocations.map((item) => item.id),
            debts: (s.debts ?? []).map((item) => item.id),
          };
          return addDeletionMarkers({
            ...defaultState,
            deletedRecords: s.deletedRecords,
            goals: retainedGoals,
            personalOS: s.personalOS ?? createDefaultPersonalOS(),
            profile: { ...defaultProfile, currency: s.profile.currency },
          }, removed);
        }),
      reset: () =>
        setState((s) => {
          const removed = {
            accounts: s.accounts.map((item) => item.id),
            transactions: s.transactions.map((item) => item.id),
            goals: s.goals.map((item) => item.id),
            reviews: s.reviews.map((item) => item.id),
            budgets: s.budgets.map((item) => item.id),
            recurring: s.recurring.map((item) => item.id),
            opportunities: s.opportunities.map((item) => item.id),
            incomeSources: s.incomeSources.map((item) => item.id),
            inbox: s.inbox.map((item) => item.id),
            decisions: s.decisions.map((item) => item.id),
            allocations: s.allocations.map((item) => item.id),
            debts: (s.debts ?? []).map((item) => item.id),
            tasks: (s.personalOS?.tasks ?? []).map((item) => item.id),
            routines: (s.personalOS?.routines ?? []).map((item) => item.id),
            routineCheckIns: (s.personalOS?.routineCheckIns ?? []).map((item) => item.routineId + ":" + item.date),
            commitments: (s.personalOS?.challenge.commitments ?? []).map((item) => item.id),
            challengeCheckIns: (s.personalOS?.challenge.checkIns ?? []).map((item) => item.date),
            "growth.goals": (s.personalOS?.growth.goals ?? []).map((item) => item.id),
            "growth.learning": (s.personalOS?.growth.learning ?? []).map((item) => item.id),
            "growth.skills": (s.personalOS?.growth.skills ?? []).map((item) => item.id),
            "growth.projects": (s.personalOS?.growth.projects ?? []).map((item) => item.id),
            "growth.milestones": (s.personalOS?.growth.milestones ?? []).map((item) => item.id),
          };
          return addDeletionMarkers({ ...defaultState, deletedRecords: s.deletedRecords }, removed);
        }),
      replaceState: (next) =>
        setState((current) => applyDeletionLedger({
          ...pruneAllocations(processDueRecurring({ ...defaultState, ...next })),
          deletedRecords: mergeDeletionLedgers(current.deletedRecords, next.deletedRecords),
        })),
      syncStatus,
    }),
    [state, syncStatus, hydrated, legacyBackupAvailable, storageKey, importedBackupKey],
  );

  return (
    <FinanceContext.Provider value={api}>
      {hydrated ? children : (
        <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground" aria-busy="true">
          Loading your MoreLifeOS workspace…
        </div>
      )}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error("useFinance must be used inside FinanceProvider");
  return ctx;
}
