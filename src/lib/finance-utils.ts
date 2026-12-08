import { isFinancialGoal } from "./finance-types";
import { getDateKey, addDaysToDateKey } from "./execution";
import type {
  Account,
  CompoundingFrequency,
  FinanceState,
  Goal,
  InstitutionType,
  Transaction,
  TxType,
  Profile,
  Debt,
} from "./finance-types";

export function greeting(now = new Date(), name?: string, timeZone = "Africa/Nairobi") {
  const hour = new Intl.DateTimeFormat("en-US", { hour: "2-digit", hourCycle: "h23", timeZone }).formatToParts(now).find((part) => part.type === "hour")?.value;
  const h = Number(hour ?? now.getHours());
  const base = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${base}, ${name}` : base;
}

export function pct(now: number, prev: number) {
  if (prev === 0) return now === 0 ? 0 : 1;
  return (now - prev) / Math.abs(prev);
}

export function formatPct(v: number, digits = 1) {
  const s = v >= 0 ? "+" : "−";
  return `${s}${(Math.abs(v) * 100).toFixed(digits)}%`;
}

export function goalEta(g: Goal, monthlyContribution: number) {
  const remaining = Math.max(0, g.target - g.saved);
  if (remaining === 0) return { months: 0, date: new Date() };
  if (monthlyContribution <= 0) return { months: Infinity, date: null };
  const months = Math.ceil(remaining / monthlyContribution);
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return { months, date: d };
}

export function healthScore(m: FinanceMetrics, hasGoals: boolean): number | null {
  const hasAnyData = m.monthIncome > 0 || m.monthExpenses > 0 || m.availableCash > 0 || hasGoals;

  if (!hasAnyData) return null; // no data yet — let the UI show an empty state, not a score

  let s = 40;

  // Rewards
  if (m.savingsRate >= 0.2) s += 25;
  else if (m.savingsRate >= 0.1) s += 15;
  else if (m.savingsRate > 0) s += 8;

  if (m.availableCash > m.monthExpenses * 3) s += 20;
  else if (m.availableCash > m.monthExpenses) s += 10;

  if (m.monthIncome > m.monthExpenses) s += 10;
  if (hasGoals) s += 5;

  // Penalties
  if (m.savingsRate < 0) s -= 15; // spending into savings
  if (m.monthIncome < m.monthExpenses) s -= 10; // negative cash flow
  if (m.availableCash <= 0) s -= 15; // no buffer at all

  return Math.max(0, Math.min(100, s));
}

/** Returns the current base-currency value of one unit of the supplied currency. */
export function exchangeRateToBase(currency: string, profile: Profile): number | null {
  if (currency === profile.currency) return 1;
  const fx = profile.exchangeRates;
  if (!fx || fx.baseCurrency !== profile.currency) return null;
  const rate = fx.rates?.[currency];
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function convertToBase(amount: number, currency: string, profile: Profile): number | null {
  const rate = exchangeRateToBase(currency, profile);
  return rate === null ? null : amount * rate;
}

export function convertFromBase(amount: number, currency: string, profile: Profile): number | null {
  const rate = exchangeRateToBase(currency, profile);
  return rate === null ? null : amount / rate;
}

export function convertBetweenCurrencies(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  profile: Profile,
): number | null {
  const fromRate = exchangeRateToBase(fromCurrency, profile);
  const toRate = exchangeRateToBase(toCurrency, profile);
  return fromRate === null || toRate === null ? null : (amount * fromRate) / toRate;
}

export function transactionToBase(state: FinanceState, transaction: Transaction): number | null {
  const account = state.accounts.find((item) => item.id === transaction.accountId);
  const currency = account?.currency ?? state.profile.currency;
  const snapshotIsCurrent = transaction.exchangeRateBaseCurrency === state.profile.currency;
  const rate = snapshotIsCurrent && transaction.exchangeRateToBase && transaction.exchangeRateToBase > 0
    ? transaction.exchangeRateToBase
    : exchangeRateToBase(currency, state.profile);
  return rate === null ? null : transaction.amount * rate;
}

/** The expense-recognised portion of a transaction; debt principal is a liability reduction, not an expense. */
export function transactionExpenseToBase(state: FinanceState, transaction: Transaction): number | null {
  if (transaction.type !== "expense") return 0;
  const amount = transaction.debtPayment ? transaction.debtPayment.interestAmount : transaction.amount;
  const account = state.accounts.find((item) => item.id === transaction.accountId);
  const currency = account?.currency ?? state.profile.currency;
  const snapshotIsCurrent = transaction.exchangeRateBaseCurrency === state.profile.currency;
  const rate = snapshotIsCurrent && transaction.exchangeRateToBase && transaction.exchangeRateToBase > 0
    ? transaction.exchangeRateToBase
    : exchangeRateToBase(currency, state.profile);
  return rate === null ? null : amount * rate;
}

export function formatMoney(amount: number, currency = "KSh") {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const sign = safeAmount < 0 ? "-" : "";
  const abs = Math.abs(safeAmount);
  return `${sign}${currency} ${abs.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

export function startOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function inMonth(iso: string, ref = new Date(), timeZone = "Africa/Nairobi") {
  return getDateKey(new Date(iso), timeZone).slice(0, 7) === getDateKey(ref, timeZone).slice(0, 7);
}

export function inPrevMonth(iso: string, ref = new Date(), timeZone = "Africa/Nairobi") {
  const [year, month] = getDateKey(ref, timeZone).slice(0, 7).split("-").map(Number);
  const previousMonth = new Date(Date.UTC(year, month - 2, 1));
  const previousKey = `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}`;
  return getDateKey(new Date(iso), timeZone).slice(0, 7) === previousKey;
}

export interface FinanceMetrics {
  netWorth: number;
  totalAssets: number;
  totalDebt: number;
  availableCash: number;
  /** Goal funds backed by linked contribution transactions; excludes manually entered goal.saved. */
  goalAssets: number;
  monthIncome: number;
  monthExpenses: number;
  savingsRate: number;
  prevIncome: number;
  prevExpenses: number;
  byCategory: Record<string, number>;
  prevByCategory: Record<string, number>;
  missingFxCurrencies: string[];
}

export function computeMetrics(state: FinanceState): FinanceMetrics {
  const missingFx = new Set<string>();
  const accountValue = (account: Account) => {
    if (account.balance === 0) return 0;
    const value = convertToBase(account.balance, account.currency, state.profile);
    if (value === null) missingFx.add(account.currency);
    return value ?? 0;
  };
  const cashAccounts = state.accounts.filter((account) => account.type !== "investment");
  // Only tracked cash accounts are a source of truth. The legacy
  // onboarding savings estimate is not backed by an account or transaction.
  const availableCash = cashAccounts.reduce((sum, account) => sum + accountValue(account), 0);
  const invest = state.accounts
    .filter((account) => account.type === "investment")
    .reduce((sum, account) => sum + accountValue(account), 0);
  // profile.investments is a legacy onboarding estimate; actual investment
  // accounts remain the source of truth to avoid double counting.
  const itemisedDebt = (state.debts ?? []).reduce((sum, debt) => {
    if (debt.balance === 0) return sum;
    const value = convertToBase(debt.balance, debt.currency, state.profile);
    if (value === null) {
      missingFx.add(debt.currency);
      return sum;
    }
    return sum + value;
  }, 0);
  // Contributions debit their source account but remain the user's asset.
  // Derive this virtual asset from linked transactions, not goal.saved:
  // goal.saved may include manually entered amounts already held in tracked accounts.
  const goalAssets = state.transactions.reduce((sum, transaction) => {
    if (!transaction.goalId || (transaction.type !== "expense" && transaction.type !== "transfer")) return sum;
    const value = transactionToBase(state, transaction);
    if (value === null) {
      const account = state.accounts.find((item) => item.id === transaction.accountId);
      if (account) missingFx.add(account.currency);
      return sum;
    }
    return sum + Math.max(0, value);
  }, 0);
  const totalAssets = availableCash + invest + goalAssets;
  const totalDebt = state.profile.debt + itemisedDebt;
  const netWorth = totalAssets - totalDebt;

  let monthIncome = 0;
  let monthExpenses = 0;
  let prevIncome = 0;
  let prevExpenses = 0;
  const byCategory: Record<string, number> = {};
  const prevByCategory: Record<string, number> = {};

  const timeZone = state.personalOS?.calendar.timezone || "Africa/Nairobi";
  for (const transaction of state.transactions) {
    if (transaction.isOpeningBalance) continue;
    const amount = transactionToBase(state, transaction);
    if (amount === null) {
      const account = state.accounts.find((item) => item.id === transaction.accountId);
      if (account) missingFx.add(account.currency);
      continue;
    }
    if (inMonth(transaction.date, new Date(), timeZone)) {
      if (transaction.type === "income") monthIncome += amount;
      else if (transaction.type === "expense" && !transaction.goalId) {
        const expenseAmount = transactionExpenseToBase(state, transaction) ?? 0;
        monthExpenses += expenseAmount;
        byCategory[transaction.category] = (byCategory[transaction.category] || 0) + expenseAmount;
      }
    } else if (inPrevMonth(transaction.date, new Date(), timeZone)) {
      if (transaction.type === "income") prevIncome += amount;
      else if (transaction.type === "expense" && !transaction.goalId) {
        const expenseAmount = transactionExpenseToBase(state, transaction) ?? 0;
        prevExpenses += expenseAmount;
        prevByCategory[transaction.category] = (prevByCategory[transaction.category] || 0) + expenseAmount;
      }
    }
  }

  const savingsRate = monthIncome > 0 ? (monthIncome - monthExpenses) / monthIncome : 0;
  return {
    netWorth,
    totalAssets,
    totalDebt,
    availableCash,
    goalAssets,
    monthIncome,
    monthExpenses,
    savingsRate,
    prevIncome,
    prevExpenses,
    byCategory,
    prevByCategory,
    missingFxCurrencies: Array.from(missingFx).sort(),
  };
}

export interface Insight {
  id: string;
  tone: "positive" | "neutral" | "attention";
  observation: string;
  explanation: string;
  options: string[];
}

export function generateInsights(state: FinanceState, m: FinanceMetrics): Insight[] {
  const out: Insight[] = [];
  const currency = state.profile.currency;

  if (m.missingFxCurrencies.length > 0) {
    out.push({
      id: "fx-rates-missing",
      tone: "attention",
      observation: `Exchange rates are missing for ${m.missingFxCurrencies.join(", ")}.`,
      explanation: "Balances and transactions in these currencies are excluded from base-currency totals until you add a rate. Current totals are partial.",
      options: ["Add the missing exchange rates", "Review foreign-currency accounts"],
    });
  }

  if (m.monthIncome > 0) {
    if (m.savingsRate >= 0.2) {
      out.push({
        id: "sr-good",
        tone: "positive",
        observation: `Your savings rate is ${(m.savingsRate * 100).toFixed(0)}% this month.`,
        explanation:
          "You're keeping more than 20% of income — a strong foundation for long-term wealth.",
        options: [
          "Direct the surplus to a goal",
          "Increase an investment contribution",
          "Keep the current plan",
        ],
      });
    } else if (m.savingsRate < 0.05) {
      out.push({
        id: "sr-low",
        tone: "attention",
        observation: `Your savings rate is ${(m.savingsRate * 100).toFixed(0)}% this month.`,
        explanation:
          "Little is being retained after expenses, which slows progress toward your goals.",
        options: [
          "Review top expense categories",
          "Extend a goal deadline",
          "Explore ways to increase income",
        ],
      });
    }
  }

  // Category jumps vs last month
  for (const cat of Object.keys(m.byCategory)) {
    const now = m.byCategory[cat];
    const prev = m.prevByCategory[cat] || 0;
    if (prev > 0 && now > prev * 1.2) {
      const pct = Math.round(((now - prev) / prev) * 100);
      out.push({
        id: `cat-up-${cat}`,
        tone: "attention",
        observation: `${cat} spending is up ${pct}% vs last month.`,
        explanation:
          "A meaningful shift here reduces the capacity available for goals and savings.",
        options: [
          `Set a monthly ${cat.toLowerCase()} intention`,
          "Explore lower-cost alternatives",
          "Accept and adjust your plan",
        ],
      });
    }
  }

  // Budget overruns — uses the budgets already set on the Money page
  for (const b of state.budgets) {
    const spent = m.byCategory[b.category] || 0;
    if (b.monthlyLimit <= 0) continue;
    if (spent > b.monthlyLimit) {
      out.push({
        id: `budget-over-${b.id}`,
        tone: "attention",
        observation: `You're ${formatMoney(spent - b.monthlyLimit, currency)} over your ${b.category} budget.`,
        explanation: `You've spent ${formatMoney(spent, currency)} of a ${formatMoney(b.monthlyLimit, currency)} monthly limit, with time still left in the month.`,
        options: [
          `Pause non-essential ${b.category.toLowerCase()} spending`,
          "Raise the budget if it's no longer realistic",
          "Accept and adjust next month",
        ],
      });
    } else if (spent >= b.monthlyLimit * 0.8) {
      out.push({
        id: `budget-near-${b.id}`,
        tone: "neutral",
        observation: `You're close to your ${b.category} budget — ${Math.round((spent / b.monthlyLimit) * 100)}% used.`,
        explanation: "Worth a glance before the month closes out.",
        options: [
          `Review recent ${b.category.toLowerCase()} transactions`,
          "Keep the current pace",
        ],
      });
    }
  }

  const emergencyFund = computeEmergencyFundCoverage(state, 3);
  if (emergencyFund.essentialMonthlySpend > 0 && emergencyFund.missingFxCurrencies.length === 0 && (emergencyFund.monthsCovered ?? 0) < 3) {
    out.push({
      id: "emergency-fund-gap",
      tone: "attention",
      observation: `Your emergency fund covers ${(emergencyFund.monthsCovered ?? 0).toFixed(1)} of 3 target months.`,
      explanation: `Based on essential budgets, you are ${formatMoney(emergencyFund.shortfall, currency)} short of the selected three-month buffer.`,
      options: ["Set a monthly emergency-fund contribution", "Review essential budgets", "Protect available cash"],
    });
  }

  const highInterestDebts = (state.debts ?? []).filter((debt) => debt.annualInterestRate >= 18);
  if (highInterestDebts.length > 0) {
    out.push({
      id: "high-interest-debt",
      tone: "attention",
      observation: `${highInterestDebts.length} debt account(s) have interest rates of 18% or higher.`,
      explanation: "High-interest balances can erode cash flow quickly. Compare avalanche repayment before increasing lower-return savings.",
      options: ["Compare avalanche and snowball", "Review minimum payments", "Update outstanding balances"],
    });
  }

  const forecast = computeCashFlowForecast(state, 3);
  const cashShortfall = forecast.historyMonths > 0 && forecast.missingFxCurrencies.length === 0 ? forecast.months.find((month) => month.closingCash < 0) : undefined;
  if (cashShortfall) {
    out.push({
      id: "forecast-cash-shortfall",
      tone: "attention",
      observation: `Projected liquid cash becomes negative in ${cashShortfall.month}.`,
      explanation: "This projection uses recent operating cash flow and probability-weighted pipeline income. Review upcoming spending and expected receipts.",
      options: ["Review recurring commitments", "Follow up on expected income", "Rebuild the cash-flow forecast"],
    });
  }
  if (m.monthIncome > m.prevIncome && m.prevIncome > 0) {
    out.push({
      id: "inc-up",
      tone: "positive",
      observation: "Income increased compared to last month.",
      explanation:
        "Additional income unlocks options — the choice of how to use it shapes long-term outcomes.",
      options: ["Assign it to a goal", "Increase investing", "Rebuild an emergency buffer"],
    });
  }

  if (state.goals.filter(isFinancialGoal).length === 0) {
    out.push({
      id: "no-goals",
      tone: "neutral",
      observation: "You haven't defined a financial goal yet.",
      explanation:
        "Goals give money direction. Even one clear goal changes how everyday choices feel.",
      options: [
        "Start with an emergency fund",
        "Define a medium-term goal",
        "Set a long-term investing target",
      ],
    });
  }

  const personal = state.personalOS;
  if (personal) {
    const timezone = personal.calendar.timezone || "Africa/Nairobi";
    const dateKey = (date: Date) => {
      try { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }
      catch { return date.toISOString().slice(0, 10); }
    };
    const todayKey = dateKey(new Date());
    const overdueTasks = personal.tasks.filter((task) => task.dueDate && task.dueDate < todayKey && !task.done && task.status !== "completed" && task.status !== "cancelled");
    if (overdueTasks.length > 0) {
      out.push({
        id: "execution-overdue-tasks",
        tone: "attention",
        observation: `${overdueTasks.length} task(s) are overdue.`,
        explanation: "Unreviewed overdue tasks make the daily plan less reliable. Reschedule, complete, or cancel them deliberately.",
        options: ["Review overdue tasks", "Rebuild today’s priorities", "Reschedule blocked work"],
      });
    }
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const weekAgoKey = dateKey(weekAgo);
    const missedRoutineCheckIns = personal.routineCheckIns.filter((item) => item.date >= weekAgoKey && item.date <= todayKey && item.status === "missed");
    if (missedRoutineCheckIns.length >= 3) {
      out.push({
        id: "execution-routine-consistency",
        tone: "attention",
        observation: `${missedRoutineCheckIns.length} routine check-ins were missed in the last seven days.`,
        explanation: "The current routine load may not fit the available time. Reduce or reschedule commitments rather than repeatedly carrying them forward.",
        options: ["Review active routines", "Reduce the daily commitment load", "Adjust routine schedules"],
      });
    }
    const staleGoals = state.goals.filter((goal) => {
      if (!["active", "in progress"].includes((goal.status ?? "").toLowerCase())) return false;
      const lastProgress = goal.progressHistory?.at(-1)?.date ?? goal.createdAt.slice(0, 10);
      const age = (new Date(todayKey).getTime() - new Date(lastProgress).getTime()) / 86_400_000;
      return Number.isFinite(age) && age >= 14;
    });
    if (staleGoals.length > 0) {
      out.push({
        id: "growth-stale-goals",
        tone: "attention",
        observation: `${staleGoals.length} active goal(s) have had no progress update for at least two weeks.`,
        explanation: "A goal without a next action tends to become background noise. Choose a small milestone or deliberately pause it.",
        options: ["Review inactive goals", "Create a next milestone", "Pause goals that no longer matter"],
      });
    }
  }
  if (out.length === 0) {
    out.push({
      id: "quiet",
      tone: "neutral",
      observation: "Things look steady this month.",
      explanation:
        "No unusual movements. A calm month is a good time to plan the next intentional step.",
      options: ["Review your goals", "Reflect on the week", "Explore a new savings target"],
    });
  }

  return out;
}

export function monthlySeries(txs: Transaction[], months = 6, accounts: Account[] = [], profile?: Profile, timeZone = "Africa/Nairobi") {
  const now = new Date();
  const [year, month] = getDateKey(now, timeZone).slice(0, 7).split("-").map(Number);
  const out: { label: string; income: number; expenses: number; net: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    const monthKey = getDateKey(d, "UTC").slice(0, 7);
    let inc = 0;
    let exp = 0;
    for (const t of txs) {
      if (t.isOpeningBalance) continue;
      if (getDateKey(new Date(t.date), timeZone).slice(0, 7) === monthKey) {
        const account = accounts.find((item) => item.id === t.accountId);
        const snapshotIsCurrent = profile && t.exchangeRateBaseCurrency === profile.currency;
        const rate = !profile
          ? 1
          : snapshotIsCurrent && t.exchangeRateToBase && t.exchangeRateToBase > 0
            ? t.exchangeRateToBase
            : exchangeRateToBase(account?.currency ?? profile.currency, profile);
        if (rate === null) continue;
        const amount = t.amount * rate;
        if (t.type === "income") inc += amount;
        else if (t.type === "expense" && !t.goalId) exp += amount;
      }
    }
    out.push({
      label: d.toLocaleString(undefined, { month: "short", timeZone: "UTC" }),
      income: inc,
      expenses: exp,
      net: inc - exp,
    });
  }
  return out;
}

// ─── Investments & Savings ─────────────────────────────────────────────

const PERIODS_PER_YEAR: Record<CompoundingFrequency, number> = {
  monthly: 12,
  quarterly: 4,
  annually: 1,
};

/** Standard compound interest future value. rate is annual percent (e.g. 9.5, not 0.095). */
export function futureValue(
  principal: number,
  annualRatePct: number,
  years: number,
  compounding: CompoundingFrequency = "annually",
): number {
  const n = PERIODS_PER_YEAR[compounding];
  const r = annualRatePct / 100;
  if (!Number.isFinite(principal) || !Number.isFinite(r) || !Number.isFinite(years) || years <= 0 || r === 0) {
    return principal;
  }
  // A loss can reduce an investment's value; treating negative returns as
  // zero makes downside projections falsely optimistic.
  if (r <= -1) return 0;
  return principal * Math.pow(1 + r / n, n * years);
}

/**
 * Growth accrued since the account's rate was last confirmed (or since the
 * account existed, if never set), using its own expected annual return.
 * This is a projection, not a real transaction — the account's "Post
 * accrued growth" action turns it into one.
 */
export function accruedSinceUpdate(account: Account, now = new Date()): number {
  if (!account.expectedAnnualReturn || account.expectedAnnualReturn <= 0) return 0;
  const since = account.rateUpdatedAt ? new Date(account.rateUpdatedAt) : null;
  if (!since) return 0;
  const days = (now.getTime() - since.getTime()) / (1000 * 60 * 60 * 24);
  if (days <= 0) return 0;
  const years = days / 365;
  return (
    futureValue(
      account.balance,
      account.expectedAnnualReturn,
      years,
      account.compoundingFrequency,
    ) - account.balance
  );
}

export interface InvestmentSummary {
  accounts: Account[];
  totalInvested: number;
  weightedAvgReturn: number; // percent
  projected: { years: number; value: number }[];
  byInstitutionType: { name: string; value: number }[];
  missingFxCurrencies: string[];
}

const INSTITUTION_LABELS: Record<InstitutionType, string> = {
  bank: "Bank / Fixed Deposit",
  mmf: "Money Market Fund",
  sacco: "SACCO",
  broker: "Stocks / Broker",
  crypto: "Crypto",
  bond: "Government Bond / T-Bill",
  other: "Other",
};

export function institutionLabel(t?: InstitutionType) {
  return t ? INSTITUTION_LABELS[t] : "Other";
}

export function computeInvestmentSummary(state: FinanceState): InvestmentSummary {
  const accounts = state.accounts.filter((account) => account.type === "investment");
  const missingFx = new Set<string>();
  const converted = accounts.map((account) => {
    if (account.balance === 0) return { account, baseValue: 0 };
    const value = convertToBase(account.balance, account.currency, state.profile);
    if (value === null) missingFx.add(account.currency);
    return { account, baseValue: value ?? 0 };
  });
  const totalInvested = converted.reduce((sum, item) => sum + item.baseValue, 0);
  const weightedAvgReturn = totalInvested > 0
    ? converted.reduce((sum, item) => sum + item.baseValue * (item.account.expectedAnnualReturn || 0), 0) / totalInvested
    : 0;

  const horizons = [1, 5, 10];
  const projected = horizons.map((years) => ({
    years,
    value: converted.reduce((sum, item) => {
      const future = futureValue(
        item.account.balance,
        item.account.expectedAnnualReturn || 0,
        years,
        item.account.compoundingFrequency,
      );
      const convertedFuture = future === 0 ? 0 : convertToBase(future, item.account.currency, state.profile);
      return sum + (convertedFuture ?? 0);
    }, 0),
  }));

  const byType = new Map<string, number>();
  for (const item of converted) {
    const label = institutionLabel(item.account.institutionType);
    byType.set(label, (byType.get(label) || 0) + item.baseValue);
  }
  const byInstitutionType = Array.from(byType.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((left, right) => right.value - left.value);

  return {
    accounts,
    totalInvested,
    weightedAvgReturn,
    projected,
    byInstitutionType,
    missingFxCurrencies: Array.from(missingFx).sort(),
  };
}

export interface DebtPayoffPlan {
  strategy: "snowball" | "avalanche";
  monthsToPayoff: number | null;
  payoffDate: string | null;
  totalInterest: number;
  totalPaid: number;
  schedule: { month: number; remaining: number; interest: number; paid: number }[];
  missingFxCurrencies: string[];
}

/** Projects debt repayment in the profile currency using fixed monthly minimums and optional extra payment. */
export function calculateDebtPayoffPlan(
  debts: Debt[],
  profile: Profile,
  extraMonthlyPayment = 0,
  strategy: "snowball" | "avalanche" = "avalanche",
  startDate = new Date(),
): DebtPayoffPlan {
  const missingFx = new Set<string>();
  // Cleared liabilities do not need FX conversion and must not block a payoff plan.
  const balances = debts.filter((debt) => Number.isFinite(debt.balance) && debt.balance > 0).map((debt) => {
    const balance = convertToBase(debt.balance, debt.currency, profile);
    const minimum = convertToBase(debt.minimumPayment, debt.currency, profile);
    if (balance === null || minimum === null) missingFx.add(debt.currency);
    return {
      id: debt.id,
      balance: Math.max(0, balance ?? 0),
      minimum: Math.max(0, minimum ?? 0),
      annualInterestRate: Math.max(0, debt.annualInterestRate || 0),
    };
  }).filter((debt) => debt.balance > 0);
  const schedule: DebtPayoffPlan["schedule"] = [];
  if (missingFx.size > 0) {
    return {
      strategy,
      monthsToPayoff: null,
      payoffDate: null,
      totalInterest: 0,
      totalPaid: 0,
      schedule,
      missingFxCurrencies: Array.from(missingFx).sort(),
    };
  }
  let totalInterest = 0;
  let totalPaid = 0;
  let monthsToPayoff: number | null = balances.length === 0 && missingFx.size === 0 ? 0 : null;

  if (balances.length === 0) {
    return { strategy, monthsToPayoff, payoffDate: monthsToPayoff === 0 ? startDate.toISOString() : null, totalInterest, totalPaid, schedule, missingFxCurrencies: Array.from(missingFx).sort() };
  }

  const extra = Math.max(0, Number.isFinite(extraMonthlyPayment) ? extraMonthlyPayment : 0);
  for (let month = 1; month <= 600; month++) {
    const openingBalance = balances.reduce((sum, debt) => sum + debt.balance, 0);
    let monthInterest = 0;
    let monthPaid = 0;
    let rolledOverMinimum = 0;
    for (const debt of balances) {
      const interest = debt.balance * (debt.annualInterestRate / 1200);
      debt.balance += interest;
      monthInterest += interest;
      totalInterest += interest;
      const payment = Math.min(debt.balance, debt.minimum);
      debt.balance -= payment;
      rolledOverMinimum += debt.minimum - payment;
      monthPaid += payment;
      totalPaid += payment;
    }

    // Keep the total monthly debt budget constant as individual debts are cleared.
    let extraRemaining = extra + rolledOverMinimum;
    const priority = balances.filter((debt) => debt.balance > 0.01).sort((left, right) =>
      strategy === "snowball"
        ? left.balance - right.balance
        : right.annualInterestRate - left.annualInterestRate,
    );
    for (const debt of priority) {
      if (extraRemaining <= 0) break;
      const payment = Math.min(debt.balance, extraRemaining);
      debt.balance -= payment;
      extraRemaining -= payment;
      monthPaid += payment;
      totalPaid += payment;
    }

    const remaining = balances.reduce((sum, debt) => sum + debt.balance, 0);
    schedule.push({ month, remaining, interest: monthInterest, paid: monthPaid });
    if (remaining <= 0.01) {
      monthsToPayoff = month;
      break;
    }
    if (remaining >= openingBalance - 0.001) break;
  }

  const payoffDate = monthsToPayoff === null ? null : (() => {
    const date = new Date(startDate);
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + monthsToPayoff);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, lastDay));
    return date.toISOString();
  })();
  return { strategy, monthsToPayoff, payoffDate, totalInterest, totalPaid, schedule, missingFxCurrencies: Array.from(missingFx).sort() };
}
// ─── Income Pipeline ───────────────────────────────────────────────────

export interface PipelineMetrics {
  expected: number;
  confirmed: number;
  collected: number;
  lost: number;
  conversionRate: number; // percent
}

export function computePipelineMetrics(state: FinanceState): PipelineMetrics {
  const opps = state.opportunities;
  const expected = opps
    .filter(
      (o) =>
        o.status === "idea" ||
        o.status === "quoted" ||
        o.status === "negotiating" ||
        o.status === "confirmed",
    )
    .reduce((s, o) => s + o.amount * Math.max(0, Math.min(100, o.probability)) / 100, 0);
  const confirmed = opps.filter((o) => o.status === "confirmed").reduce((s, o) => s + o.amount, 0);
  const collected = opps.filter((o) => o.status === "paid").reduce((s, o) => s + o.amount, 0);
  const lost = opps.filter((o) => o.status === "cancelled").reduce((s, o) => s + o.amount, 0);
  const paidCount = opps.filter((o) => o.status === "paid").length;
  const cancelledCount = opps.filter((o) => o.status === "cancelled").length;
  const closed = paidCount + cancelledCount;
  const conversionRate = closed > 0 ? (paidCount / closed) * 100 : 0;
  return { expected, confirmed, collected, lost, conversionRate };
}

// ─── Income Sources ────────────────────────────────────────────────────

function monthKeyAtOffset(monthKey: string, offset: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function sumInMonth(state: FinanceState, sourceId: string, monthKey: string, timeZone: string): number {
  return state.transactions
    .filter((transaction) =>
      transaction.type === "income" &&
      transaction.sourceId === sourceId &&
      !transaction.isOpeningBalance &&
      getDateKey(new Date(transaction.date), timeZone).slice(0, 7) === monthKey,
    )
    .reduce((sum, transaction) => sum + (transactionToBase(state, transaction) ?? 0), 0);
}

export interface SourceAnalytics {
  source: FinanceState["incomeSources"][number];
  allTime: number;
  thisMonth: number;
  lastMonth: number;
  momGrowthPct: number | null;
  ytd: number;
  pctContributionThisMonth: number;
  isBestPerforming: boolean;
  isMostConsistent: boolean;
  missingFxCurrencies: string[];
}

export function computeSourceAnalytics(state: FinanceState, now = new Date()): SourceAnalytics[] {
  const timeZone = state.personalOS?.calendar.timezone || "Africa/Nairobi";
  const currentMonthKey = getDateKey(now, timeZone).slice(0, 7);
  const [currentYear] = currentMonthKey.split("-").map(Number);
  const lastMonthKey = monthKeyAtOffset(currentMonthKey, -1);
  const yearStartKey = `${currentYear}-01`;
  const yearEndKey = `${currentYear + 1}-01`;
  const monthWindows = Array.from({ length: 6 }, (_, index) => monthKeyAtOffset(currentMonthKey, index - 5));

  const base = state.incomeSources.map((source) => {
    const sourceTransactions = state.transactions.filter((transaction) =>
      transaction.type === "income" &&
      transaction.sourceId === source.id &&
      !transaction.isOpeningBalance,
    );
    const missingFx = new Set<string>();
    for (const transaction of sourceTransactions) {
      if (transactionToBase(state, transaction) === null) {
        const account = state.accounts.find((item) => item.id === transaction.accountId);
        if (account) missingFx.add(account.currency);
      }
    }
    const allTime = sourceTransactions
      .reduce((sum, transaction) => sum + (transactionToBase(state, transaction) ?? 0), 0);
    const thisMonth = sumInMonth(state, source.id, currentMonthKey, timeZone);
    const lastMonth = sumInMonth(state, source.id, lastMonthKey, timeZone);
    const ytd = state.transactions
      .filter((transaction) => {
        if (transaction.type !== "income" || transaction.sourceId !== source.id || transaction.isOpeningBalance) return false;
        const month = getDateKey(new Date(transaction.date), timeZone).slice(0, 7);
        return month >= yearStartKey && month < yearEndKey;
      })
      .reduce((sum, transaction) => sum + (transactionToBase(state, transaction) ?? 0), 0);
    const momGrowthPct = lastMonth > 0 ? ((thisMonth - lastMonth) / lastMonth) * 100 : null;
    const monthlyAmounts = monthWindows.map((monthKey) => sumInMonth(state, source.id, monthKey, timeZone));
    return { source, allTime, thisMonth, lastMonth, momGrowthPct, ytd, monthlyAmounts, missingFxCurrencies: Array.from(missingFx).sort() };
  });

  const totalThisMonth = base.reduce((sum, item) => sum + item.thisMonth, 0);
  let bestId: string | null = null;
  let bestVal = -1;
  for (const item of base) {
    if (item.thisMonth > bestVal) {
      bestVal = item.thisMonth;
      bestId = item.source.id;
    }
  }

  let mostConsistentId: string | null = null;
  let lowestCv = Infinity;
  for (const item of base) {
    const nonZeroMonths = item.monthlyAmounts.filter((value) => value > 0);
    if (nonZeroMonths.length < 2) continue;
    const mean = nonZeroMonths.reduce((sum, value) => sum + value, 0) / nonZeroMonths.length;
    const variance = nonZeroMonths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / nonZeroMonths.length;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : Infinity;
    if (cv < lowestCv) {
      lowestCv = cv;
      mostConsistentId = item.source.id;
    }
  }

  return base.map((item) => ({
    source: item.source,
    allTime: item.allTime,
    thisMonth: item.thisMonth,
    lastMonth: item.lastMonth,
    momGrowthPct: item.momGrowthPct,
    ytd: item.ytd,
    pctContributionThisMonth: totalThisMonth > 0 ? (item.thisMonth / totalThisMonth) * 100 : 0,
    isBestPerforming: item.source.id === bestId && bestVal > 0,
    isMostConsistent: item.source.id === mostConsistentId,
    missingFxCurrencies: item.missingFxCurrencies,
  }));
}

// ─── Statement / M-Pesa import ─────────────────────────────────────────

export interface ParsedImportRow {
  tempId: string;
  date: string; // ISO
  type: TxType;
  amount: number;
  category: string;
  description: string;
  raw: string;
  confidence: "high" | "low";
}

function tempId() {
  return Math.random().toString(36).slice(2, 10);
}

const CATEGORY_KEYWORDS: [RegExp, string][] = [
  [/naivas|carrefour|quickmart|tuskys|supermarket|chandarana|greenspoon/i, "Food"],
  [/uber|bolt|little cab|matatu|taxi|shuttle/i, "Transport"],
  [/kplc|nairobi water|dstv|gotv|zuku|jamii ?telkom|kenya power/i, "Housing"],
  [/safaricom|airtime|airtel ?ke/i, "Lifestyle"],
];

function guessCategory(name: string, fallback: string): string {
  for (const [re, cat] of CATEGORY_KEYWORDS) {
    if (re.test(name)) return cat;
  }
  return fallback;
}

/** M-Pesa dates are DD/MM/YY (or YYYY). Returns an ISO string, midday to avoid timezone drift. */
function parseMpesaDate(dateStr: string, timeStr?: string): string {
  const [d, m, yRaw] = dateStr.split("/").map((s) => parseInt(s, 10));
  const y = yRaw < 100 ? 2000 + yRaw : yRaw;
  let hours = 12;
  let minutes = 0;
  if (timeStr) {
    const match = timeStr.match(/(\d{1,2}):(\d{2})\s*([AP]M)/i);
    if (match) {
      hours = parseInt(match[1], 10) % 12;
      minutes = parseInt(match[2], 10);
      if (/PM/i.test(match[3])) hours += 12;
    }
  }
  return new Date(y, (m || 1) - 1, d || 1, hours, minutes).toISOString();
}

export function parseAmount(raw: string): number {
  const normalized = raw.replace(/,/g, "").trim();
  return normalized ? Number(normalized) : Number.NaN;
}

/** Rejects empty, non-finite, zero, and negative user-entered amounts. */
export function isValidAmount(raw: string): boolean {
  const amount = parseAmount(raw);
  return Number.isFinite(amount) && amount > 0;
}

/**
 * Native `new Date(string)` parsing is ambiguous for slash-separated dates
 * (it assumes US MM/DD/YYYY), which silently misreads the DD/MM/YYYY format
 * common in Kenyan bank and M-Pesa exports — "20/07/2026" would otherwise
 * parse as an invalid month and fall back to today's date. This checks
 * unambiguous formats explicitly before ever trusting native parsing.
 */
function parseFlexibleDate(raw: string): string {
  const trimmed = raw.trim();

  // ISO-ish: 2026-07-20 or 2026/07/20
  let m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const [, y, mo, d] = m;
    return new Date(Number(y), Number(mo) - 1, Number(d), 12).toISOString();
  }

  // Day-first: 20/07/2026, 20-07-26, etc.
  m = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (m) {
    const [, d, mo, yRaw] = m;
    const y = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
    return new Date(y, Number(mo) - 1, Number(d), 12).toISOString();
  }

  const native = new Date(trimmed);
  if (!isNaN(native.getTime())) return native.toISOString();
  return new Date().toISOString();
}

const DATE_TIME_RE = /on\s+(\d{1,2}\/\d{1,2}\/\d{2,4})(?:\s+at\s+(\d{1,2}:\d{2}\s?[AP]M))?/i;

/**
 * Parses one or more pasted M-Pesa SMS confirmations into candidate
 * transactions. Safaricom's exact wording varies by transaction type and
 * has changed over time, so this covers the common patterns (send, receive,
 * pay bill/till, withdraw, airtime, cash deposit) with a low-confidence
 * fallback for anything it doesn't recognize — everything here is meant to
 * be reviewed and edited before import, never trusted blindly.
 */
export function parseMpesaMessages(text: string): ParsedImportRow[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);

  const chunks = paragraphs.flatMap((p) =>
    p
      .split(/(?=[A-Z0-9]{8,12}\s+Confirmed)/g)
      .map((c) => c.trim())
      .filter(Boolean),
  );

  const rows: ParsedImportRow[] = [];

  for (const msg of chunks) {
    const dateMatch = msg.match(DATE_TIME_RE);
    const date = dateMatch ? parseMpesaDate(dateMatch[1], dateMatch[2]) : new Date().toISOString();

    let m: RegExpMatchArray | null;

    if ((m = msg.match(/received\s+Ksh\s?([\d,]+\.\d{2})\s+cash deposit/i))) {
      rows.push({
        tempId: tempId(),
        date,
        type: "income",
        amount: parseAmount(m[1]),
        category: "Income",
        description: "M-Pesa cash deposit",
        raw: msg,
        confidence: "high",
      });
    } else if (
      (m = msg.match(
        /received\s+Ksh\s?([\d,]+\.\d{2})\s+from\s+([A-Z0-9'&. ]+?)\s+(?:\d{9,12})?\s*on/i,
      ))
    ) {
      const name = m[2].trim();
      rows.push({
        tempId: tempId(),
        date,
        type: "income",
        amount: parseAmount(m[1]),
        category: "Income",
        description: `From ${name}`,
        raw: msg,
        confidence: "high",
      });
    } else if (
      (m = msg.match(/Ksh\s?([\d,]+\.\d{2})\s+sent to\s+([A-Z0-9'&. ]+?)\s+(?:\d{9,12})?\s*on/i))
    ) {
      const name = m[2].trim();
      rows.push({
        tempId: tempId(),
        date,
        type: "expense",
        amount: parseAmount(m[1]),
        category: guessCategory(name, "Other"),
        description: `Sent to ${name}`,
        raw: msg,
        confidence: "high",
      });
    } else if (
      (m = msg.match(
        /Ksh\s?([\d,]+\.\d{2})\s+paid to\s+([A-Z0-9'&. ]+?)(?:\s+for account\s+\S+)?\s*on/i,
      ))
    ) {
      const name = m[2].trim();
      rows.push({
        tempId: tempId(),
        date,
        type: "expense",
        amount: parseAmount(m[1]),
        category: guessCategory(name, "Other"),
        description: `Paid ${name}`,
        raw: msg,
        confidence: "high",
      });
    } else if ((m = msg.match(/Ksh\s?([\d,]+\.\d{2})\s+withdrawn/i))) {
      rows.push({
        tempId: tempId(),
        date,
        type: "expense",
        amount: parseAmount(m[1]),
        category: "Cash withdrawal",
        description: "M-Pesa cash withdrawal",
        raw: msg,
        confidence: "high",
      });
    } else if ((m = msg.match(/Ksh\s?([\d,]+\.\d{2})\s+airtime purchased/i))) {
      rows.push({
        tempId: tempId(),
        date,
        type: "expense",
        amount: parseAmount(m[1]),
        category: "Lifestyle",
        description: "Airtime purchase",
        raw: msg,
        confidence: "high",
      });
    } else {
      // Fallback: grab any Ksh amount so the row still shows up for manual
      // fixing, rather than silently dropping a message we don't recognize.
      const anyAmount = msg.match(/Ksh\s?([\d,]+\.\d{2})/i);
      if (anyAmount) {
        rows.push({
          tempId: tempId(),
          date,
          type: "expense",
          amount: parseAmount(anyAmount[1]),
          category: "Other",
          description: msg.slice(0, 60),
          raw: msg,
          confidence: "low",
        });
      }
    }
  }

  return rows;
}

export interface CsvColumnMapping {
  date: number;
  description: number;
  amount: number;
  /** If set, amount's sign/column alone isn't enough — a separate "money out" column marks expenses. */
  amountOut?: number;
}

/**
 * Converts raw CSV rows (already split into cells, header excluded) into
 * candidate transactions using a user-confirmed column mapping — bank CSV
 * formats vary too much to guess reliably.
 */
export function parseCsvRows(rows: string[][], mapping: CsvColumnMapping): ParsedImportRow[] {
  const out: ParsedImportRow[] = [];
  for (const row of rows) {
    const rawDate = row[mapping.date]?.trim();
    const description = row[mapping.description]?.trim() || "Imported transaction";
    if (!rawDate) continue;

    let amount = 0;
    let type: TxType = "expense";
    if (mapping.amountOut !== undefined) {
      const inVal = parseFloat((row[mapping.amount] || "0").replace(/[^0-9.-]/g, "")) || 0;
      const outVal = parseFloat((row[mapping.amountOut] || "0").replace(/[^0-9.-]/g, "")) || 0;
      if (outVal > 0) {
        amount = outVal;
        type = "expense";
      } else {
        amount = inVal;
        type = "income";
      }
    } else {
      const raw = parseFloat((row[mapping.amount] || "0").replace(/[^0-9.-]/g, "")) || 0;
      type = raw < 0 ? "expense" : "income";
      amount = Math.abs(raw);
    }
    if (amount <= 0) continue;

    const date = parseFlexibleDate(rawDate);

    out.push({
      tempId: tempId(),
      date,
      type,
      amount,
      category: type === "income" ? "Income" : guessCategory(description, "Other"),
      description,
      raw: row.join(" | "),
      confidence: "high",
    });
  }
  return out;
}

// ─── Safe to spend ─────────────────────────────────────────────────────

export interface SafeToSpendResult {
  liquidBalance: number;
  upcomingBills: number;
  goalReserve: number;
  safeToSpend: number;
  windowDays: number;
  missingFxCurrencies: string[];
}

function monthsUntil(deadline: string, now: Date): number | null {
  const d = new Date(deadline);
  if (Number.isNaN(d.getTime())) return null; // no usable deadline — don't let it poison the total
  const months = (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth());
  return Math.max(1, months);
}

/**
 * What's actually free to spend right now, after money that's already
 * spoken for: bills due in the next `windowDays` (from active recurring
 * expenses) and the monthly contribution each goal needs to stay on track
 * for its deadline. This is deliberately conservative — it doesn't touch
 * investment-account balances (those aren't liquid for daily spending) and
 * doesn't try to net out budgets, since a budget is a spending ceiling, not
 * money that's already committed elsewhere.
 */
export function computeSafeToSpend(
  state: FinanceState,
  liquidBalance: number,
  windowDays = 30,
): SafeToSpendResult {
  const now = new Date();
  const safeWindowDays = Number.isFinite(windowDays) ? Math.max(0, windowDays) : 30;
  const windowEnd = new Date(now.getTime() + safeWindowDays * 24 * 60 * 60 * 1000);

  const missingFx = new Set<string>();
  for (const account of state.accounts) {
    if (account.type === "investment") continue;
    if (convertToBase(account.balance, account.currency, state.profile) === null) {
      missingFx.add(account.currency);
    }
  }
  const upcomingBills = state.recurring
    .filter((recurring) => recurring.active && recurring.type === "expense")
    .reduce((sum, recurring) => {
      const account = state.accounts.find((item) => item.id === recurring.accountId);
      const currency = account?.currency ?? state.profile.currency;
      const converted = convertToBase(recurring.amount, currency, state.profile);
      if (converted === null) {
        missingFx.add(currency);
        return sum;
      }

      let due = new Date(recurring.nextDate);
      if (Number.isNaN(due.getTime())) return sum;
      let occurrences = 0;
      while (due >= now && due <= windowEnd && occurrences < 100) {
        occurrences += 1;
        if (recurring.frequency === "weekly") {
          due = new Date(due.getTime() + 7 * 24 * 60 * 60 * 1000);
        } else {
          const year = due.getUTCFullYear();
          const month = due.getUTCMonth() + 1;
          const anchor = Math.min(31, Math.max(1, recurring.anchor || due.getUTCDate()));
          const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
          due = new Date(Date.UTC(year, month, Math.min(anchor, lastDay), due.getUTCHours(), due.getUTCMinutes()));
        }
      }
      return sum + occurrences * converted;
    }, 0);

  // Only allocations backed by liquid accounts reduce the cash reserve. Cap
  // each account's allocations at its current balance so a stale over-allocation
  // cannot make safe-to-spend look artificially high.
  const liquidAccounts = state.accounts.filter((account) => account.type !== "investment");
  const allocationsByAccount = new Map<string, typeof state.allocations>();
  for (const allocation of state.allocations ?? []) {
    const rows = allocationsByAccount.get(allocation.accountId) ?? [];
    rows.push(allocation);
    allocationsByAccount.set(allocation.accountId, rows);
  }
  const allocatedByGoal = new Map<string, number>();
  for (const [accountId, rows] of allocationsByAccount) {
    const account = liquidAccounts.find((item) => item.id === accountId);
    if (!account) continue;
    const totalAllocated = rows.reduce((sum, allocation) => sum + Math.max(0, allocation.amount), 0);
    const availableBalance = Math.max(0, account.balance);
    const scale = totalAllocated > 0 ? Math.min(1, availableBalance / totalAllocated) : 0;
    for (const allocation of rows) {
      const amount = Math.max(0, allocation.amount) * scale;
      if (amount <= 0) continue;
      const converted = convertToBase(amount, account.currency, state.profile);
      if (converted === null) {
        missingFx.add(account.currency);
        continue;
      }
      allocatedByGoal.set(allocation.goalId, (allocatedByGoal.get(allocation.goalId) ?? 0) + converted);
    }
  }

  const goalReserve = state.goals.filter(isFinancialGoal).reduce((sum, goal) => {
    const remaining = Math.max(0, goal.target - goal.saved);
    if (remaining <= 0) return sum;
    const allocated = allocatedByGoal.get(goal.id) ?? 0;
    const unallocatedRemaining = Math.max(0, remaining - allocated);
    const months = monthsUntil(goal.deadline, now);
    if (months === null) return sum;
    return sum + unallocatedRemaining / months;
  }, 0);

  const safeToSpend = liquidBalance - upcomingBills - goalReserve;
  return { liquidBalance, upcomingBills, goalReserve, safeToSpend, windowDays: safeWindowDays, missingFxCurrencies: Array.from(missingFx).sort() };
}

export interface EmergencyFundCoverage {
  essentialMonthlySpend: number;
  liquidCash: number;
  monthsCovered: number | null;
  targetMonths: number;
  targetAmount: number;
  shortfall: number;
  missingFxCurrencies: string[];
}

/** Uses only budgets explicitly marked essential; it does not guess which spending is essential. */
export function computeEmergencyFundCoverage(state: FinanceState, targetMonths = 3): EmergencyFundCoverage {
  const essentialMonthlySpend = state.budgets.filter((budget) => budget.essential).reduce((sum, budget) => sum + budget.monthlyLimit, 0);
  const metrics = computeMetrics(state);
  const target = Number.isFinite(targetMonths) ? Math.max(1, targetMonths) : 3;
  const targetAmount = essentialMonthlySpend * target;
  return {
    essentialMonthlySpend,
    liquidCash: metrics.availableCash,
    monthsCovered: essentialMonthlySpend > 0 ? metrics.availableCash / essentialMonthlySpend : null,
    targetMonths: target,
    targetAmount,
    shortfall: essentialMonthlySpend > 0 ? Math.max(0, targetAmount - metrics.availableCash) : 0,
    missingFxCurrencies: metrics.missingFxCurrencies,
  };
}

export interface CashFlowForecastMonth {
  month: string;
  baselineIncome: number;
  pipelineIncome: number;
  projectedIncome: number;
  projectedExpenses: number;
  projectedNet: number;
  closingCash: number;
}

export interface CashFlowForecast {
  months: CashFlowForecastMonth[];
  averageMonthlyIncome: number;
  averageMonthlyExpenses: number;
  historyMonths: number;
  startingCash: number;
  missingFxCurrencies: string[];
}

/**
 * Projects cash using the average of up to three completed months of actual
 * income/expenses, then adds probability-weighted pipeline income by expected date.
 * Transfers and investment movements are excluded from operating cash flow.
 */
export function computeCashFlowForecast(state: FinanceState, horizon = 3, now = new Date()): CashFlowForecast {
  const timeZone = state.personalOS?.calendar.timezone || "Africa/Nairobi";
  const currentMonthKey = getDateKey(now, timeZone).slice(0, 7);
  const [currentYear, currentMonth] = currentMonthKey.split("-").map(Number);
  const monthKeyAtOffset = (offset: number) => {
    const date = new Date(Date.UTC(currentYear, currentMonth - 1 + offset, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const monthLabel = (monthKey: string) => {
    const [year, month] = monthKey.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" });
  };
  const missingFx = new Set<string>(computeMetrics(state).missingFxCurrencies);
  const history = Array.from({ length: 3 }, (_, index) => {
    const monthKey = monthKeyAtOffset(-index - 1);
    let income = 0;
    let expenses = 0;
    let hasData = false;
    let hasMissingFx = false;
    for (const transaction of state.transactions) {
      if (transaction.isOpeningBalance) continue;
      if (getDateKey(new Date(transaction.date), timeZone).slice(0, 7) !== monthKey) continue;
      if (transaction.type !== "income" && transaction.type !== "expense") continue;
      const amount = transactionToBase(state, transaction);
      if (amount === null) {
        hasMissingFx = true;
        const account = state.accounts.find((item) => item.id === transaction.accountId);
        if (account) missingFx.add(account.currency);
        continue;
      }
      hasData = true;
      if (transaction.type === "income") income += amount;
      else expenses += amount;
    }
    // A month with an unconvertible transaction is incomplete; don't use a
    // partial month to set the forecast baseline.
    return { income, expenses, hasData: hasData && !hasMissingFx };
  });
  const activeHistory = history.filter((month) => month.hasData);
  const historyMonths = activeHistory.length;
  const averageMonthlyIncome = historyMonths ? activeHistory.reduce((sum, month) => sum + month.income, 0) / historyMonths : 0;
  const averageMonthlyExpenses = historyMonths ? activeHistory.reduce((sum, month) => sum + month.expenses, 0) / historyMonths : 0;
  const startingCash = computeMetrics(state).availableCash;
  let closingCash = startingCash;
  const months: CashFlowForecastMonth[] = [];

  const forecastHorizon = Number.isFinite(horizon) ? Math.max(1, Math.min(12, Math.floor(horizon))) : 3;
  for (let index = 1; index <= forecastHorizon; index++) {
    const monthKey = monthKeyAtOffset(index);
    const pipelineIncome = state.opportunities
      .filter((opportunity) => ["idea", "quoted", "negotiating", "confirmed"].includes(opportunity.status))
      .filter((opportunity) => {
        const expected = new Date(opportunity.expectedDate);
        return opportunity.expectedDate && !Number.isNaN(expected.getTime()) &&
          getDateKey(expected, timeZone).slice(0, 7) === monthKey;
      })
      .reduce((sum, opportunity) => sum + opportunity.amount * Math.max(0, Math.min(100, opportunity.probability)) / 100, 0);
    const projectedIncome = averageMonthlyIncome + pipelineIncome;
    const projectedExpenses = averageMonthlyExpenses;
    const projectedNet = projectedIncome - projectedExpenses;
    closingCash += projectedNet;
    months.push({
      month: monthLabel(monthKey),
      baselineIncome: averageMonthlyIncome,
      pipelineIncome,
      projectedIncome,
      projectedExpenses,
      projectedNet,
      closingCash,
    });
  }

  return { months, averageMonthlyIncome, averageMonthlyExpenses, historyMonths, startingCash, missingFxCurrencies: Array.from(missingFx).sort() };
}
// ─── Weekly review context ─────────────────────────────────────────────

export interface WeekSummary {
  income: number;
  expenses: number;
  net: number;
  topCategory: string | null;
  topCategoryAmount: number;
  txCount: number;
  goalContributions: { goalId: string; goalName: string; amount: number }[];
  missingFxCurrencies: string[];
}

/** What actually happened in the 7 days starting at weekStart — the data context a review should be reflecting on, not a blank page. */
export function computeWeekSummary(
  state: FinanceState,
  weekStart: Date,
  timeZone = state.personalOS?.calendar.timezone || "Africa/Nairobi",
  todayDate = new Date(),
): WeekSummary {
  const startKey = weekStart.toISOString().slice(0, 10);
  const endKey = addDaysToDateKey(startKey, 7);
  const todayKey = getDateKey(todayDate, timeZone);
  const effectiveEndKey = todayKey < endKey ? addDaysToDateKey(todayKey, 1) : endKey;

  const txs = state.transactions.filter((t) => {
    if (t.isOpeningBalance) return false;
    const transactionKey = getDateKey(new Date(t.date), timeZone);
    return transactionKey >= startKey && transactionKey < effectiveEndKey;
  });

  const missingFx = new Set<string>();
  const converted = txs.map((transaction) => {
    const amount = transactionToBase(state, transaction);
    if (amount === null) {
      const account = state.accounts.find((item) => item.id === transaction.accountId);
      if (account) missingFx.add(account.currency);
    }
    return { transaction, amount: amount ?? 0 };
  });
  const income = converted.filter((item) => item.transaction.type === "income").reduce((sum, item) => sum + item.amount, 0);
  const expenses = converted.filter((item) => item.transaction.type === "expense" && !item.transaction.goalId).reduce((sum, item) => sum + (item.transaction.debtPayment ? transactionExpenseToBase(state, item.transaction) ?? 0 : item.amount), 0);

  const byCategory = new Map<string, number>();
  for (const item of converted) {
    if (item.transaction.type !== "expense" || item.transaction.goalId) continue;
    const category = item.transaction.category;
    const categoryAmount = item.transaction.debtPayment ? transactionExpenseToBase(state, item.transaction) ?? 0 : item.amount;
    byCategory.set(category, (byCategory.get(category) || 0) + categoryAmount);
  }
  const goalContributionMap = new Map<string, number>();
  for (const item of converted) {
    if ((item.transaction.type !== "expense" && item.transaction.type !== "transfer") || !item.transaction.goalId || item.amount <= 0) continue;
    goalContributionMap.set(item.transaction.goalId, (goalContributionMap.get(item.transaction.goalId) ?? 0) + item.amount);
  }
  const goalContributions = Array.from(goalContributionMap.entries()).map(([goalId, amount]) => ({
    goalId,
    goalName: state.goals.find((goal) => goal.id === goalId)?.name ?? "Archived goal",
    amount,
  }));

  let topCategory: string | null = null;
  let topCategoryAmount = 0;
  for (const [cat, amt] of byCategory) {
    if (amt > topCategoryAmount) {
      topCategory = cat;
      topCategoryAmount = amt;
    }
  }

  return {
    income,
    expenses,
    net: income - expenses,
    topCategory,
    topCategoryAmount,
    txCount: txs.length,
    goalContributions,
    missingFxCurrencies: Array.from(missingFx).sort(),
  };
}


/**
 * Format a saved date using the user's system time zone.
 * Date-only values stay on their saved calendar day; timestamps are converted
 * into the selected time zone before display.
 */
export function formatSystemDate(
  value: string | Date,
  timeZone = "Africa/Nairobi",
  options: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" },
): string {
  const raw = typeof value === "string" ? value : "";
  const dateOnly = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.000)?Z)?$/.exec(raw);
  const date = dateOnly ? new Date(`${dateOnly[1]}T12:00:00.000Z`) : value instanceof Date ? value : new Date(value);
  const effectiveTimeZone = dateOnly ? "UTC" : (timeZone || "Africa/Nairobi");
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: effectiveTimeZone }).format(date);
}
