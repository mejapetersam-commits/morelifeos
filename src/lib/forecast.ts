import type { FinanceState, RecurringTransaction, Transaction } from "./finance-types";
import { convertToBase } from "./finance-utils";

/**
 * Cash-flow forecasting.
 *
 * Two signals are combined:
 *  1. Known, scheduled money — active recurring transactions, expanded
 *     occurrence by occurrence across the horizon. These are facts, not guesses.
 *  2. Unscheduled drift — the average daily net of the last 90 days of real
 *     transactions, excluding anything already covered by a recurring rule
 *     and excluding opening balances.
 *
 * The result is a daily balance projection plus the headline questions:
 * where will I be in 7 / 30 / 90 / 365 days, and do I run out of money first?
 */

const DAY = 86_400_000;

export interface ForecastPoint {
  date: string; // ISO date (yyyy-mm-dd)
  balance: number;
  /** Scheduled money landing on this exact day (signed). */
  scheduled: number;
}

export interface CashFlowForecast {
  startingBalance: number;
  points: ForecastPoint[];
  horizons: { days: number; balance: number; change: number }[];
  /** First day the projected balance goes negative, or null if it never does. */
  shortfallDate: string | null;
  /** Average net movement per day used for unscheduled drift. */
  dailyDrift: number;
  /** True when there is too little history to project drift honestly. */
  lowConfidence: boolean;
  missingFxCurrencies: string[];
}

function iso(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);
}

/** Signed daily amounts for every occurrence of a recurring rule in [from, to]. */
export function expandRecurring(
  rule: RecurringTransaction,
  from: Date,
  to: Date,
): { date: string; amount: number }[] {
  if (!rule.active) return [];
  const out: { date: string; amount: number }[] = [];
  const sign = rule.type === "income" ? 1 : rule.type === "expense" ? -1 : 0;
  if (sign === 0) return []; // transfers move money between own accounts — net zero

  let cursor = new Date(rule.nextDate);
  // Guard against a stale nextDate far in the past.
  let safety = 0;
  const advance = (date: Date) => {
    if (rule.frequency === "weekly") return new Date(date.getTime() + 7 * DAY);
    // Preserve the intended day (e.g. the 31st) while clamping shorter months.
    // Native Date rollover would incorrectly turn Jan 31 into Mar 3.
    const anchor = Math.min(31, Math.max(1, rule.anchor || date.getDate()));
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(anchor, lastDay), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
  };
  while (cursor < from && safety++ < 2_000) {
    cursor = advance(cursor);
  }
  safety = 0;
  while (cursor <= to && safety++ < 2_000) {
    out.push({ date: iso(cursor), amount: sign * rule.amount });
    cursor = advance(cursor);
  }
  return out;
}

export function forecastCashFlow(
  state: FinanceState,
  opts: { days?: number; now?: Date } = {},
): CashFlowForecast {
  const days = opts.days ?? 365;
  const now = opts.now ?? new Date();
  const end = new Date(now.getTime() + days * DAY);

  const missingFx = new Set<string>();
  const amountToBase = (amount: number, currency: string) => {
    const converted = convertToBase(amount, currency, state.profile);
    if (converted === null) missingFx.add(currency);
    return converted;
  };
  const transactionToBase = (transaction: Transaction) => {
    const account = state.accounts.find((item) => item.id === transaction.accountId);
    const currency = account?.currency ?? state.profile.currency;
    if (
      transaction.exchangeRateBaseCurrency === state.profile.currency &&
      typeof transaction.exchangeRateToBase === "number" &&
      Number.isFinite(transaction.exchangeRateToBase) &&
      transaction.exchangeRateToBase > 0
    ) return transaction.amount * transaction.exchangeRateToBase;
    return amountToBase(transaction.amount, currency);
  };

  const startingBalance = state.accounts
    .filter((account) => account.type !== "investment")
    .reduce((sum, account) => sum + (amountToBase(account.balance, account.currency) ?? 0), 0);

  // ── Scheduled money ──────────────────────────────────────────────────
  const scheduledByDate = new Map<string, number>();
  for (const rule of state.recurring ?? []) {
    const account = state.accounts.find((item) => item.id === rule.accountId);
    const currency = account?.currency ?? state.profile.currency;
    const convertedAmount = amountToBase(rule.amount, currency);
    if (convertedAmount === null) continue;
    for (const occ of expandRecurring(rule, now, end)) {
      const signedAmount = rule.type === "income" ? convertedAmount : -convertedAmount;
      scheduledByDate.set(occ.date, (scheduledByDate.get(occ.date) ?? 0) + signedAmount);
    }
  }

  // ── Unscheduled drift from the last 90 days ──────────────────────────
  const windowStart = now.getTime() - 90 * DAY;
  let netHistoric = 0;
  let observedDays = 0;
  let earliest = Infinity;
  for (const t of state.transactions) {
    if (t.isOpeningBalance) continue;
    const ts = new Date(t.date).getTime();
    if (ts < windowStart || ts > now.getTime()) continue;
    earliest = Math.min(earliest, ts);
    if ((t.type !== "income" && t.type !== "expense") || t.goalId) continue;
    const converted = transactionToBase(t);
    if (converted === null) continue;
    if (t.type === "income") netHistoric += converted;
    else netHistoric -= converted;
  }
  if (earliest !== Infinity) {
    observedDays = Math.max(1, Math.round((now.getTime() - earliest) / DAY));
  }

  // Money that is ALREADY represented by a recurring rule must not be counted
  // twice — subtract the recurring rules' equivalent daily rate from drift.
  const recurringDailyRate = (state.recurring ?? [])
    .filter((rule) => rule.active && rule.type !== "transfer" && rule.type !== "investment")
    .reduce((sum, rule) => {
      const account = state.accounts.find((item) => item.id === rule.accountId);
      const converted = amountToBase(rule.amount, account?.currency ?? state.profile.currency);
      if (converted === null) return sum;
      const per = rule.frequency === "weekly" ? converted / 7 : (converted * 12) / 365;
      return sum + (rule.type === "income" ? per : -per);
    }, 0);

  // Averaging over a window shorter than a month makes a single monthly
  // salary look like a huge daily inflow, so the denominator is floored at
  // 30 days: short history projects conservatively rather than optimistically.
  const averagingDays = Math.max(30, observedDays);
  const rawDrift = observedDays > 0 ? netHistoric / averagingDays : 0;
  const dailyDrift = observedDays > 0 ? rawDrift - recurringDailyRate : 0;
  const lowConfidence = observedDays < 14 || missingFx.size > 0;

  // ── Project day by day ───────────────────────────────────────────────
  const points: ForecastPoint[] = [];
  let balance = startingBalance;
  let shortfallDate: string | null = null;

  for (let i = 1; i <= days; i++) {
    const d = new Date(now.getTime() + i * DAY);
    const key = iso(d);
    const scheduled = scheduledByDate.get(key) ?? 0;
    balance += scheduled + dailyDrift;
    if (shortfallDate === null && balance < 0) shortfallDate = key;
    points.push({ date: key, balance: Math.round(balance), scheduled });
  }

  const at = (n: number) => points[Math.min(points.length, n) - 1]?.balance ?? startingBalance;
  const horizons = [7, 30, 90, 365]
    .filter((h) => h <= days)
    .map((h) => ({ days: h, balance: at(h), change: at(h) - startingBalance }));

  return {
    startingBalance,
    points,
    horizons,
    shortfallDate,
    dailyDrift,
    lowConfidence,
    missingFxCurrencies: Array.from(missingFx).sort(),
  };
}
