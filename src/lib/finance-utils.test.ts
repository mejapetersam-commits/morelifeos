import { describe, it, expect } from "vitest";
import {
  computeMetrics,
  futureValue,
  computeSafeToSpend,
  parseMpesaMessages,
  parseCsvRows,
  computeWeekSummary,
  monthlySeries,
  computePipelineMetrics,
  computeSourceAnalytics,
  computeInvestmentSummary,
  calculateDebtPayoffPlan,
  computeEmergencyFundCoverage,
  computeCashFlowForecast,
  formatSystemDate,
} from "./finance-utils";
import type { FinanceState, Transaction, Account } from "./finance-types";
import { createDefaultPersonalOS } from "./personal-os-types";
import { getDateKey } from "./execution";

// ─── Shared test fixtures ──────────────────────────────────────────────

function makeState(overrides: Partial<FinanceState> = {}): FinanceState {
  return {
    profile: {
      currency: "KSh",
      monthlyIncome: 0,
      fixedExpenses: 0,
      variableExpenses: 0,
      savings: 0,
      investments: 0,
      debt: 0,
      vision: [],
      onboarded: false,
    },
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
    ...overrides,
  };
}

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "a1",
    name: "Test account",
    type: "bank",
    balance: 0,
    currency: "KSh",
    ...overrides,
  };
}

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: Math.random().toString(36).slice(2),
    type: "expense",
    amount: 0,
    category: "Other",
    accountId: "a1",
    date: new Date().toISOString(),
    ...overrides,
  };
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

/**
 * A recent date guaranteed to fall inside the CURRENT calendar month.
 * Using plain `daysAgo(1)` for month-scoped assertions makes those tests
 * fail on the 1st/2nd of every month, when "yesterday" belongs to the
 * previous month.
 */
function thisMonth(daysBack = 0): string {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1, 12, 0, 0);
  const candidate = new Date(now.getTime() - daysBack * 86_400_000);
  return (candidate < start ? start : candidate).toISOString();
}

function daysFromNow(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString();
}

// ─── computeMetrics ─────────────────────────────────────────────────────

describe("computeMetrics", () => {
  it("counts only debt interest as an expense while retaining the full cash outflow for net worth", () => {
    const state = makeState({
      accounts: [{ id: "cash", name: "Wallet", type: "bank", balance: 4_100, currency: "KSh" }],
      debts: [{ id: "loan", name: "Loan", type: "loan", balance: 2_200, currency: "KSh", annualInterestRate: 12, minimumPayment: 500, createdAt: "", updatedAt: "" }],
      transactions: [{
        id: "debt-payment-p1", type: "expense", amount: 900, category: "Debt", accountId: "cash",
        date: new Date().toISOString(), debtPayment: { debtId: "loan", principalAmount: 800, interestAmount: 100 },
      }],
    });
    const metrics = computeMetrics(state);
    expect(metrics.monthExpenses).toBe(100);
    expect(metrics.totalAssets).toBe(4_100);
    expect(metrics.totalDebt).toBe(2_200);
    expect(metrics.netWorth).toBe(1_900);
  });
  it("excludes investment accounts from availableCash but includes them in netWorth", () => {
    const state = makeState({
      accounts: [
        makeAccount({ id: "bank", type: "bank", balance: 10_000 }),
        makeAccount({ id: "inv", type: "investment", balance: 5_000 }),
      ],
    });
    const m = computeMetrics(state);
    expect(m.availableCash).toBe(10_000);
    expect(m.netWorth).toBe(15_000);
  });

  it("keeps goal contributions in net worth without counting them as expenses or double-counting manual savings", () => {
    const state = makeState({
      accounts: [makeAccount({ id: "bank", type: "bank", balance: 9_000 })],
      goals: [{
        id: "g1", name: "Emergency fund", target: 10_000, saved: 3_000,
        deadline: thisMonth(30), createdAt: "",
      }],
      transactions: [
        makeTx({
          id: "goal-transfer", type: "transfer", amount: 1_000,
          accountId: "bank", goalId: "g1", category: "Savings", date: thisMonth(1),
        }),
      ],
    });
    const metrics = computeMetrics(state);
    expect(metrics.availableCash).toBe(9_000);
    expect(metrics.goalAssets).toBe(1_000);
    expect(metrics.totalAssets).toBe(10_000);
    expect(metrics.netWorth).toBe(10_000);
    expect(metrics.monthExpenses).toBe(0);
  });

  it("reclassifies historical expense transactions linked to goals as internal funding", () => {
    const state = makeState({
      accounts: [makeAccount({ id: "bank", type: "bank", balance: 9_000 })],
      goals: [{ id: "g1", name: "Goal", target: 5_000, saved: 1_000, deadline: thisMonth(30), createdAt: "" }],
      transactions: [
        makeTx({
          id: "legacy-goal-expense", type: "expense", amount: 1_000,
          accountId: "a1", goalId: "g1", category: "Savings", date: thisMonth(1),
        }),
      ],
    });
    const metrics = computeMetrics(state);
    expect(metrics.goalAssets).toBe(1_000);
    expect(metrics.monthExpenses).toBe(0);
    expect(metrics.netWorth).toBe(10_000);
  });

  it("converts foreign-currency balances and transactions into the profile currency", () => {
    const state = makeState({
      profile: {
        ...makeState().profile,
        exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } },
      },
      accounts: [
        makeAccount({ id: "kes", balance: 1_000, currency: "KSh" }),
        makeAccount({ id: "usd", balance: 100, currency: "USD" }),
        makeAccount({ id: "usd-investment", type: "investment", balance: 50, currency: "USD" }),
      ],
      transactions: [
        makeTx({ id: "usd-income", type: "income", accountId: "usd", amount: 10, date: thisMonth(1) }),
        makeTx({ id: "usd-expense", type: "expense", accountId: "usd", amount: 2, date: thisMonth(1) }),
      ],
    });

    const metrics = computeMetrics(state);
    expect(metrics.availableCash).toBe(14_000);
    expect(metrics.netWorth).toBe(20_500);
    expect(metrics.monthIncome).toBe(1_300);
    expect(metrics.monthExpenses).toBe(260);
    expect(metrics.missingFxCurrencies).toEqual([]);
  });

  it("keeps legacy goal contributions out of weekly and monthly spending while reporting goal funding", () => {
    const now = new Date();
    const weekStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    weekStart.setUTCHours(0, 0, 0, 0);
    const transactionDate = new Date(weekStart.getTime() + 60 * 60 * 1000).toISOString();
    const state = makeState({
      accounts: [makeAccount({ id: "a1", balance: 8_500 })],
      goals: [{ id: "g1", name: "Goal", target: 5_000, saved: 1_500, deadline: thisMonth(30), createdAt: "" }],
      transactions: [
        makeTx({ id: "legacy-goal", type: "expense", amount: 1_000, goalId: "g1", category: "Savings", date: transactionDate }),
        makeTx({ id: "goal-transfer", type: "transfer", amount: 500, goalId: "g1", category: "Savings", date: transactionDate }),
        makeTx({ id: "real-expense", type: "expense", amount: 500, category: "Food", date: transactionDate }),
      ],
    });
    const week = computeWeekSummary(state, weekStart, "Africa/Nairobi", new Date(now.getTime() + 24 * 60 * 60 * 1000));
    expect(week.expenses).toBe(500);
    expect(week.goalContributions).toEqual([{ goalId: "g1", goalName: "Goal", amount: 1_500 }]);
    expect(monthlySeries(state.transactions, 1, state.accounts, state.profile)[0].expenses).toBe(500);
  });

  it("uses the configured EAT date boundary for monthly totals", () => {
    const personalOS = createDefaultPersonalOS();
    const [year, month] = getDateKey(new Date(), "Africa/Nairobi").split("-").map(Number);
    const justAfterEATMonthStart = new Date(Date.UTC(year, month - 1, 1) - 3 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString();
    const state = makeState({
      personalOS: { ...personalOS, calendar: { ...personalOS.calendar, timezone: "Africa/Nairobi" } },
      transactions: [
        makeTx({ id: "eat-month-start", type: "income", amount: 100, date: justAfterEATMonthStart }),
      ],
    });
    const metrics = computeMetrics(state);
    expect(metrics.monthIncome).toBe(100);
  });

  it("flags currencies without a current exchange rate instead of silently treating them as base currency", () => {
    const state = makeState({
      accounts: [makeAccount({ balance: 100, currency: "USD" })],
    });
    const metrics = computeMetrics(state);
    expect(metrics.availableCash).toBe(0);
    expect(metrics.missingFxCurrencies).toEqual(["USD"]);
  });

  it("does not flag missing FX for zero-balance foreign accounts or debts", () => {
    const state = makeState({
      accounts: [makeAccount({ id: "empty-usd", balance: 0, currency: "USD" })],
      debts: [
        { id: "cleared-usd", name: "Cleared loan", type: "loan", balance: 0, currency: "USD", annualInterestRate: 12, minimumPayment: 0, createdAt: "", updatedAt: "" },
      ],
    });
    const metrics = computeMetrics(state);
    expect(metrics.availableCash).toBe(0);
    expect(metrics.totalDebt).toBe(0);
    expect(metrics.missingFxCurrencies).toEqual([]);
  });

  it("subtracts profile debt from net worth", () => {
    const state = makeState({
      accounts: [makeAccount({ balance: 10_000 })],
      profile: {
        currency: "KSh",
        monthlyIncome: 0,
        fixedExpenses: 0,
        variableExpenses: 0,
        savings: 0,
        investments: 0,
        debt: 3_000,
        vision: [],
        onboarded: false,
      },
    });
    expect(computeMetrics(state).netWorth).toBe(7_000);
  });

  it("subtracts itemised debts after converting them to the profile currency", () => {
    const state = makeState({
      profile: {
        ...makeState().profile,
        exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } },
      },
      accounts: [makeAccount({ balance: 50_000 })],
      debts: [
        { id: "d1", name: "Personal loan", type: "loan", balance: 100, currency: "USD", annualInterestRate: 12, minimumPayment: 10, createdAt: "", updatedAt: "" },
      ],
    });
    const metrics = computeMetrics(state);
    expect(metrics.totalDebt).toBe(13_000);
    expect(metrics.netWorth).toBe(37_000);
  });

  it("does not count profile.investments toward net worth — real investment accounts are the source of truth, not the legacy onboarding figure", () => {
    // Regression test: this field used to be added on top of real
    // investment account balances, producing a phantom Net Worth number
    // for anyone with no investment accounts at all — untraceable to any
    // account or transaction, and with no UI to edit or clear it.
    const state = makeState({
      accounts: [], // no investment accounts
      profile: {
        currency: "KSh",
        monthlyIncome: 0,
        fixedExpenses: 0,
        variableExpenses: 0,
        savings: 0,
        investments: 3_000,
        debt: 0,
        vision: [],
        onboarded: true,
      },
    });
    expect(computeMetrics(state).netWorth).toBe(0);
  });

  it("does not count the legacy onboarding savings estimate when no cash account is tracked", () => {
    const state = makeState({
      accounts: [],
      profile: {
        ...makeState().profile,
        savings: 25_000,
        investments: 0,
        debt: 0,
      },
    });
    const metrics = computeMetrics(state);
    expect(metrics.availableCash).toBe(0);
    expect(metrics.netWorth).toBe(0);
  });

  it("only counts this month's transactions toward monthIncome/monthExpenses", () => {
    const state = makeState({
      transactions: [
        makeTx({ type: "income", amount: 50_000, date: thisMonth(2) }),
        makeTx({ type: "expense", amount: 5_000, category: "Food", date: thisMonth(2) }),
        // A transaction from ~60 days ago should not count toward this month.
        makeTx({ type: "expense", amount: 99_999, category: "Food", date: daysAgo(60) }),
      ],
    });
    const m = computeMetrics(state);
    expect(m.monthIncome).toBe(50_000);
    expect(m.monthExpenses).toBe(5_000);
  });

  it("aggregates expenses by category for the current month only", () => {
    const state = makeState({
      transactions: [
        makeTx({ type: "expense", amount: 1_000, category: "Food", date: thisMonth(1) }),
        makeTx({ type: "expense", amount: 500, category: "Food", date: thisMonth(1) }),
        makeTx({ type: "expense", amount: 2_000, category: "Transport", date: thisMonth(1) }),
      ],
    });
    const m = computeMetrics(state);
    expect(m.byCategory.Food).toBe(1_500);
    expect(m.byCategory.Transport).toBe(2_000);
  });

  it("computes a zero savings rate when there is no income, instead of dividing by zero", () => {
    const state = makeState({
      transactions: [makeTx({ type: "expense", amount: 1_000, date: thisMonth(1) })],
    });
    expect(computeMetrics(state).savingsRate).toBe(0);
  });

  it("excludes opening-balance transactions from monthIncome — they aren't real cash flow", () => {
    const state = makeState({
      transactions: [
        makeTx({
          type: "income",
          amount: 200_000,
          date: thisMonth(1),
          isOpeningBalance: true,
        }),
        makeTx({ type: "income", amount: 5_000, date: thisMonth(1) }),
      ],
    });
    const m = computeMetrics(state);
    expect(m.monthIncome).toBe(5_000);
  });
});

// ─── futureValue ────────────────────────────────────────────────────────

describe("futureValue", () => {
  it("returns the principal unchanged at a zero rate", () => {
    expect(futureValue(10_000, 0, 5, "annually")).toBe(10_000);
  });

  it("compounds annually as expected", () => {
    // 10,000 at 10%/yr for 1 year, compounded annually = 11,000
    expect(futureValue(10_000, 10, 1, "annually")).toBeCloseTo(11_000, 2);
  });

  it("projects negative annual returns instead of silently treating them as zero", () => {
    expect(futureValue(10_000, -10, 1, "annually")).toBeCloseTo(9_000, 2);
    expect(futureValue(10_000, -12, 1, "monthly")).toBeLessThan(10_000);
  });

  it("does not project a negative investment value when loss reaches 100%", () => {
    expect(futureValue(10_000, -100, 1, "annually")).toBe(0);
  });

  it("monthly compounding yields more than annual compounding at the same nominal rate", () => {
    const annual = futureValue(10_000, 12, 1, "annually");
    const monthly = futureValue(10_000, 12, 1, "monthly");
    expect(monthly).toBeGreaterThan(annual);
  });
});

describe("financial planning projections", () => {
  it("calculates emergency fund coverage only from budgets marked essential", () => {
    const state = makeState({
      accounts: [makeAccount({ balance: 60_000 })],
      budgets: [
        { id: "housing", category: "Housing", monthlyLimit: 20_000, essential: true },
        { id: "food", category: "Food", monthlyLimit: 10_000, essential: true },
        { id: "leisure", category: "Lifestyle", monthlyLimit: 5_000, essential: false },
      ],
    });
    const coverage = computeEmergencyFundCoverage(state, 3);
    expect(coverage.essentialMonthlySpend).toBe(30_000);
    expect(coverage.monthsCovered).toBe(2);
    expect(coverage.targetAmount).toBe(90_000);
    expect(coverage.shortfall).toBe(30_000);
  });


  it("excludes a completed month from the baseline when any income or expense lacks FX", () => {
    const state = makeState({
      accounts: [
        makeAccount({ id: "kes", currency: "KSh" }),
        makeAccount({ id: "usd", currency: "USD" }),
      ],
      transactions: [
        makeTx({ id: "kes-income", type: "income", accountId: "kes", amount: 1_000, date: "2026-11-10T12:00:00.000Z" }),
        makeTx({ id: "usd-income", type: "income", accountId: "usd", amount: 100, date: "2026-11-11T12:00:00.000Z" }),
      ],
    });
    const forecast = computeCashFlowForecast(state, 1, new Date("2026-12-15T12:00:00.000Z"));
    expect(forecast.historyMonths).toBe(0);
    expect(forecast.averageMonthlyIncome).toBe(0);
    expect(forecast.missingFxCurrencies).toEqual(["USD"]);
  });

  it("uses the configured timezone for completed and forecast month boundaries", () => {
    const personalOS = createDefaultPersonalOS();
    personalOS.calendar.timezone = "America/Los_Angeles";
    const state = makeState({
      personalOS,
      accounts: [makeAccount({ balance: 5_000 })],
      transactions: [
        makeTx({ id: "oct-income", type: "income", amount: 1_000, date: "2026-10-15T12:00:00.000Z" }),
        makeTx({ id: "oct-expense", type: "expense", amount: 500, date: "2026-10-20T12:00:00.000Z" }),
        makeTx({ id: "nov-income", type: "income", amount: 9_000, date: "2026-11-15T12:00:00.000Z" }),
        makeTx({ id: "nov-expense", type: "expense", amount: 8_000, date: "2026-11-20T12:00:00.000Z" }),
      ],
      opportunities: [
        {
          id: "boundary", client: "Boundary", amount: 1_000, expectedDate: "2026-12-01T00:30:00.000Z",
          status: "confirmed", probability: 50, createdAt: "",
        },
        {
          id: "december", client: "December", amount: 1_000, expectedDate: "2026-12-15T12:00:00.000Z",
          status: "confirmed", probability: 50, createdAt: "",
        },
      ],
    });
    // At this instant it is still November 30 in Los Angeles.
    const forecast = computeCashFlowForecast(state, 1, new Date("2026-12-01T00:30:00.000Z"));
    expect(forecast.historyMonths).toBe(1);
    expect(forecast.averageMonthlyIncome).toBe(1_000);
    expect(forecast.averageMonthlyExpenses).toBe(500);
    expect(forecast.months[0].pipelineIncome).toBe(500);
    expect(forecast.months[0].month).toBe("Dec 2026");
    expect(forecast.months[0].closingCash).toBe(6_000);
  });
});

describe("calculateDebtPayoffPlan", () => {
  const debts = [
    { id: "small-high", name: "Card", type: "credit_card" as const, balance: 1_000, currency: "KSh", annualInterestRate: 24, minimumPayment: 50, createdAt: "", updatedAt: "" },
    { id: "large-low", name: "Loan", type: "loan" as const, balance: 5_000, currency: "KSh", annualInterestRate: 10, minimumPayment: 150, createdAt: "", updatedAt: "" },
  ];

  it("projects a finite payoff date and positive interest for amortising debt", () => {
    const plan = calculateDebtPayoffPlan([debts[0]], makeState().profile, 50, "avalanche", new Date("2026-12-01T00:00:00.000Z"));
    expect(plan.monthsToPayoff).not.toBeNull();
    expect(plan.totalInterest).toBeGreaterThan(0);
    expect(plan.totalPaid).toBeGreaterThan(1_000);
    expect(plan.payoffDate).not.toBeNull();
  });

  it("compares avalanche and snowball strategies using the same payment budget", () => {
    const avalanche = calculateDebtPayoffPlan(debts, makeState().profile, 200, "avalanche");
    const snowball = calculateDebtPayoffPlan(debts, makeState().profile, 200, "snowball");
    expect(avalanche.monthsToPayoff).not.toBeNull();
    expect(snowball.monthsToPayoff).not.toBeNull();
    expect(avalanche.totalInterest).toBeLessThanOrEqual(snowball.totalInterest);
  });

  it("flags debt currencies that have no exchange rate", () => {
    const foreignDebt = { ...debts[0], balance: 100, currency: "USD" };
    const plan = calculateDebtPayoffPlan([foreignDebt], makeState().profile);
    expect(plan.missingFxCurrencies).toEqual(["USD"]);
    expect(plan.monthsToPayoff).toBeNull();
  });

  it("ignores fully cleared debts when checking for missing FX rates", () => {
    const clearedForeignDebt = { ...debts[0], balance: 0, currency: "USD" };
    const plan = calculateDebtPayoffPlan(
      [clearedForeignDebt],
      makeState().profile,
      0,
      "avalanche",
      new Date("2026-12-01T00:00:00.000Z"),
    );
    expect(plan.missingFxCurrencies).toEqual([]);
    expect(plan.monthsToPayoff).toBe(0);
    expect(plan.schedule).toEqual([]);
  });

  it("rolls a cleared debt's unused minimum payment into the remaining balance", () => {
    const plan = calculateDebtPayoffPlan([
      { ...debts[0], id: "small", balance: 40, minimumPayment: 100, annualInterestRate: 0 },
      { ...debts[1], id: "large", balance: 1_000, minimumPayment: 100, annualInterestRate: 0 },
    ], makeState().profile, 0, "avalanche", new Date("2026-12-01T00:00:00.000Z"));

    // The first debt needs only KSh 40 of its KSh 100 minimum.
    // The unused KSh 60 is rolled into the other debt's KSh 100 minimum.
    expect(plan.schedule[0].remaining).toBe(840);
    expect(plan.schedule[0].paid).toBe(200);
  });

  it("does not publish a partial payoff date when any debt lacks an FX rate", () => {
    const plan = calculateDebtPayoffPlan([
      debts[0],
      { ...debts[1], id: "foreign", balance: 100, currency: "USD" },
    ], makeState().profile);

    expect(plan.missingFxCurrencies).toEqual(["USD"]);
    expect(plan.monthsToPayoff).toBeNull();
    expect(plan.payoffDate).toBeNull();
    expect(plan.schedule).toEqual([]);
  });
});

// ─── computeSafeToSpend ─────────────────────────────────────────────────

describe("computeSafeToSpend", () => {
  it("converts foreign-currency recurring bills into the profile currency", () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts: [makeAccount({ id: "usd", currency: "USD" })],
      recurring: [{
        id: "rent",
        type: "expense",
        amount: 10,
        category: "Housing",
        accountId: "usd",
        frequency: "monthly",
        anchor: new Date(daysFromNow(5)).getDate(),
        nextDate: daysFromNow(5),
        active: true,
        createdAt: "",
      }],
    });
    expect(computeSafeToSpend(state, 20_000, 30).upcomingBills).toBe(1_300);
  });

  it("subtracts only bills due within the window, and each goal's monthly reserve", () => {
    const in3Months = new Date();
    in3Months.setMonth(in3Months.getMonth() + 3);

    const state = makeState({
      goals: [
        {
          id: "g1",
          name: "Emergency fund",
          target: 60_000,
          saved: 30_000,
          deadline: in3Months.toISOString(),
          createdAt: new Date().toISOString(),
        },
      ],
      recurring: [
        {
          id: "r1",
          type: "expense",
          amount: 5_000,
          category: "Housing",
          accountId: "a1",
          frequency: "monthly",
          anchor: new Date(daysFromNow(10)).getDate(),
          nextDate: daysFromNow(10), // inside a 30-day window
          active: true,
          createdAt: new Date().toISOString(),
        },
        {
          id: "r2",
          type: "expense",
          amount: 2_000,
          category: "Lifestyle",
          accountId: "a1",
          frequency: "monthly",
          anchor: new Date(daysFromNow(45)).getDate(),
          nextDate: daysFromNow(45), // outside a 30-day window
          active: true,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    const result = computeSafeToSpend(state, 50_000, 30);
    expect(result.upcomingBills).toBe(5_000); // only r1
    expect(result.goalReserve).toBe(10_000); // (60000-30000)/3 months
    expect(result.safeToSpend).toBe(50_000 - 5_000 - 10_000);
  });


  it("counts every weekly bill occurrence inside the window", () => {
    const state = makeState({
      recurring: [{
        id: "weekly",
        type: "expense",
        amount: 2_000,
        category: "Transport",
        accountId: "a1",
        frequency: "weekly",
        anchor: new Date().getDay(),
        nextDate: daysFromNow(5),
        active: true,
        createdAt: "",
      }],
    });
    expect(computeSafeToSpend(state, 20_000, 30).upcomingBills).toBe(8_000);
  });

  it("does not reserve goal money already allocated from an account", () => {
    const in3Months = new Date();
    in3Months.setMonth(in3Months.getMonth() + 3);
    const state = makeState({
      accounts: [makeAccount({ id: "savings", balance: 20_000 })],
      goals: [{
        id: "g1",
        name: "Emergency fund",
        target: 60_000,
        saved: 30_000,
        deadline: in3Months.toISOString(),
        createdAt: "",
      }],
      allocations: [{
        id: "allocation",
        goalId: "g1",
        accountId: "savings",
        amount: 10_000,
        createdAt: "",
        updatedAt: "",
      }],
    });
    expect(computeSafeToSpend(state, 20_000, 30).goalReserve).toBeCloseTo(6_666.6667, 3);
  });


  it("allocates over-subscribed liquid balances proportionally, independent of row order", () => {
    const soon = new Date();
    soon.setMonth(soon.getMonth() + 1);
    const later = new Date();
    later.setMonth(later.getMonth() + 12);
    const allocations = [
      { id: "a1", goalId: "soon", accountId: "cash", amount: 40_000, createdAt: "", updatedAt: "" },
      { id: "a2", goalId: "later", accountId: "cash", amount: 40_000, createdAt: "", updatedAt: "" },
    ];
    const base = {
      accounts: [makeAccount({ id: "cash", balance: 60_000 })],
      goals: [
        { id: "soon", name: "Soon", target: 100_000, saved: 0, deadline: soon.toISOString(), createdAt: "" },
        { id: "later", name: "Later", target: 100_000, saved: 0, deadline: later.toISOString(), createdAt: "" },
      ],
    };
    const forward = computeSafeToSpend(makeState({ ...base, allocations }), 60_000, 30);
    const reversed = computeSafeToSpend(makeState({ ...base, allocations: [...allocations].reverse() }), 60_000, 30);
    expect(forward.goalReserve).toBeCloseTo(reversed.goalReserve, 6);
  });

  it("does not treat investment-account allocations as liquid goal reserves", () => {
    const in3Months = new Date();
    in3Months.setMonth(in3Months.getMonth() + 3);
    const state = makeState({
      accounts: [makeAccount({ id: "mmf", type: "investment", balance: 20_000 })],
      goals: [{
        id: "g1",
        name: "Emergency fund",
        target: 60_000,
        saved: 30_000,
        deadline: in3Months.toISOString(),
        createdAt: "",
      }],
      allocations: [{
        id: "allocation",
        goalId: "g1",
        accountId: "mmf",
        amount: 10_000,
        createdAt: "",
        updatedAt: "",
      }],
    });
    expect(computeSafeToSpend(state, 20_000, 30).goalReserve).toBe(10_000);
  });


  it("flags missing FX on liquid accounts used by the safe-to-spend balance", () => {
    const state = makeState({
      accounts: [makeAccount({ id: "usd-cash", currency: "USD", balance: 100 })],
    });
    expect(computeSafeToSpend(state, 0, 30).missingFxCurrencies).toEqual(["USD"]);
  });

  it("ignores inactive recurring rules", () => {
    const state = makeState({
      recurring: [
        {
          id: "r1",
          type: "expense",
          amount: 5_000,
          category: "Housing",
          accountId: "a1",
          frequency: "monthly",
          anchor: 1,
          nextDate: daysFromNow(5),
          active: false,
          createdAt: new Date().toISOString(),
        },
      ],
    });
    expect(computeSafeToSpend(state, 10_000, 30).upcomingBills).toBe(0);
  });
});

// ─── parseMpesaMessages ─────────────────────────────────────────────────

describe("parseMpesaMessages", () => {
  it("parses a 'sent to' message as a high-confidence expense", () => {
    const rows = parseMpesaMessages(
      "QCI7X8Y9Z1 Confirmed. Ksh500.00 sent to JOHN DOE 0712345678 on 20/7/26 at 2:30 PM. New M-PESA balance is Ksh1,234.00.",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("expense");
    expect(rows[0].amount).toBe(500);
    expect(rows[0].confidence).toBe("high");
  });

  it("parses a 'received from' message as income", () => {
    const rows = parseMpesaMessages(
      "QCI7X8Y9Z2 Confirmed. You have received Ksh1,000.00 from JANE DOE 0798765432 on 21/7/26 at 9:15 AM. New M-PESA balance is Ksh5,678.00.",
    );
    expect(rows[0].type).toBe("income");
    expect(rows[0].amount).toBe(1_000);
  });

  it("guesses a sensible category from the counterparty name", () => {
    const rows = parseMpesaMessages(
      "QCI7X8Y9Z3 Confirmed. Ksh200.00 paid to NAIVAS SUPERMARKET on 22/7/26 at 6:45 PM. New M-PESA balance is Ksh478.00.",
    );
    expect(rows[0].category).toBe("Food");
  });

  it("does not swallow an unrecognized message that trails a recognized one in the same paste", () => {
    // Regression test: chunking used to merge a trailing unrecognized
    // paragraph into the preceding recognized message, silently dropping it.
    const text = `
QCI7X8Y9Z7 Confirmed. You have received Ksh1,000.00 cash deposit from AGENT SHOP on 23/7/26 at 8:00 AM. New M-PESA balance is Ksh2,000.00.

Some totally unrecognized message format but mentions Ksh75.50 somewhere in the middle of it.
`;
    const rows = parseMpesaMessages(text);
    expect(rows).toHaveLength(2);
    expect(rows[1].confidence).toBe("low");
    expect(rows[1].amount).toBe(75.5);
  });

  it("returns an empty array for text with no Ksh amount", () => {
    expect(parseMpesaMessages("Hello, just checking in, no transaction here.")).toHaveLength(0);
  });
});

// ─── parseCsvRows ───────────────────────────────────────────────────────

describe("parseCsvRows", () => {
  it("parses DD/MM/YYYY dates correctly, not as the ambiguous US MM/DD/YYYY format", () => {
    // Regression test: native `new Date("20/07/2026")` silently produces an
    // Invalid Date (20 isn't a valid month) and used to fall back to
    // "today" — this locks in the explicit day-first parser instead.
    const rows = parseCsvRows([["20/07/2026", "SALARY PAYMENT", "50000"]], {
      date: 0,
      description: 1,
      amount: 2,
    });
    expect(rows[0].date.slice(0, 10)).toBe("2026-07-20");
  });

  it("treats a negative amount as an expense and a positive one as income when there's a single amount column", () => {
    const rows = parseCsvRows(
      [
        ["2026-07-20", "Salary", "50000"],
        ["2026-07-21", "Groceries", "-2500"],
      ],
      { date: 0, description: 1, amount: 2 },
    );
    expect(rows[0].type).toBe("income");
    expect(rows[1].type).toBe("expense");
    expect(rows[1].amount).toBe(2500); // stored as a positive magnitude
  });

  it("uses the money-out column to decide type when in/out are separate columns", () => {
    const rows = parseCsvRows([["2026-07-20", "Rent", "0", "15000"]], {
      date: 0,
      description: 1,
      amount: 2,
      amountOut: 3,
    });
    expect(rows[0].type).toBe("expense");
    expect(rows[0].amount).toBe(15000);
  });

  it("skips rows with no usable amount", () => {
    const rows = parseCsvRows([["2026-07-20", "Nothing", "0"]], {
      date: 0,
      description: 1,
      amount: 2,
    });
    expect(rows).toHaveLength(0);
  });
});

// ─── computeWeekSummary ─────────────────────────────────────────────────

describe("computeWeekSummary", () => {
  it("only includes transactions within the 7-day window starting at weekStart", () => {
    const monday = new Date();
    monday.setUTCHours(0, 0, 0, 0);
    const weekday = monday.getUTCDay();
    monday.setUTCDate(monday.getUTCDate() - ((weekday + 6) % 7) - 7);
    const inWeek = new Date(monday.getTime() + 2 * 86_400_000).toISOString();
    const outOfWeek = new Date(monday.getTime() - 2 * 86_400_000).toISOString();

    const state = makeState({
      transactions: [
        makeTx({ type: "income", amount: 10_000, date: inWeek }),
        makeTx({ type: "expense", amount: 3_000, category: "Food", date: inWeek }),
        makeTx({ type: "expense", amount: 99_999, category: "Food", date: outOfWeek }),
      ],
    });

    const summary = computeWeekSummary(state, monday);
    expect(summary.income).toBe(10_000);
    expect(summary.expenses).toBe(3_000);
    expect(summary.net).toBe(7_000);
    expect(summary.topCategory).toBe("Food");
    expect(summary.txCount).toBe(2);
  });

  it("excludes transactions dated after the current EAT day from a live weekly review", () => {
    const state = makeState({
      transactions: [
        makeTx({ id: "past", type: "income", amount: 100, date: "2026-12-01T08:00:00.000Z" }),
        makeTx({ id: "future", type: "income", amount: 900, date: "2026-12-03T08:00:00.000Z" }),
      ],
    });
    const summary = computeWeekSummary(
      state,
      new Date("2026-11-30T00:00:00.000Z"),
      "Africa/Nairobi",
      new Date("2026-12-02T12:00:00.000Z"),
    );
    expect(summary.income).toBe(100);
    expect(summary.txCount).toBe(1);
  });

  it("reports zero transactions for a week with no activity", () => {
    const state = makeState();
    const summary = computeWeekSummary(state, new Date());
    expect(summary.txCount).toBe(0);
    expect(summary.topCategory).toBeNull();
  });
});

// ─── monthlySeries ──────────────────────────────────────────────────────

describe("weekly financial goal contributions", () => {
  it("groups contributions by linked goal in the profile currency", () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts: [makeAccount({ id: "usd", currency: "USD" })],
      goals: [{ id: "g1", name: "Emergency fund", target: 20_000, saved: 0, deadline: "", createdAt: "", kind: "financial" }],
      transactions: [
        makeTx({ id: "contribution", type: "expense", accountId: "usd", amount: 10, goalId: "g1", date: new Date().toISOString() }),
      ],
    });
    const summary = computeWeekSummary(state, new Date());
    expect(summary.goalContributions).toEqual([{ goalId: "g1", goalName: "Emergency fund", amount: 1_300 }]);
  });
});

describe("computeWeekSummary FX conversion", () => {
  it("converts weekly income and expenses to the profile currency", () => {
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - now.getDay());
    weekStart.setHours(0, 0, 0, 0);
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts: [makeAccount({ id: "usd", currency: "USD" })],
      transactions: [
        makeTx({ id: "inc", type: "income", accountId: "usd", amount: 10, date: new Date().toISOString() }),
        makeTx({ id: "exp", type: "expense", accountId: "usd", amount: 5, date: new Date().toISOString() }),
      ],
    });
    const summary = computeWeekSummary(state, weekStart);
    expect(summary.income).toBe(1_300);
    expect(summary.expenses).toBe(650);
    expect(summary.net).toBe(650);
  });
});

describe("monthlySeries", () => {
  it("returns one entry per requested month, most recent last", () => {
    const series = monthlySeries([], 3);
    expect(series).toHaveLength(3);
  });

  it("sums income and expenses into the correct month bucket", () => {
    const thisMonth = new Date().toISOString();
    const txs: Transaction[] = [
      makeTx({ type: "income", amount: 1_000, date: thisMonth }),
      makeTx({ type: "expense", amount: 400, date: thisMonth }),
    ];
    const series = monthlySeries(txs, 1);
    expect(series[0].income).toBe(1_000);
    expect(series[0].expenses).toBe(400);
    expect(series[0].net).toBe(600);
  });

  it("excludes opening-balance transactions from the cash flow chart", () => {
    const thisMonth = new Date().toISOString();
    const txs: Transaction[] = [
      makeTx({ type: "income", amount: 100_000, date: thisMonth, isOpeningBalance: true }),
      makeTx({ type: "income", amount: 1_000, date: thisMonth }),
    ];
    const series = monthlySeries(txs, 1);
    expect(series[0].income).toBe(1_000);
  });
});

// ─── computePipelineMetrics ─────────────────────────────────────────────

describe("monthlySeries FX conversion", () => {
  it("uses account currency and transaction rate snapshots when supplied", () => {
    const series = monthlySeries([
      makeTx({ id: "usd-inc", type: "income", accountId: "usd", amount: 10, date: thisMonth(1) }),
      makeTx({ id: "usd-exp", type: "expense", accountId: "usd", amount: 2, date: thisMonth(1) }),
    ], 1, [makeAccount({ id: "usd", currency: "USD" })], {
      ...makeState().profile,
      exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } },
    });
    expect(series[0].income).toBe(1_300);
    expect(series[0].expenses).toBe(260);
    expect(series[0].net).toBe(1_040);
  });
});

describe("computePipelineMetrics", () => {
  it("buckets opportunities by status correctly and computes a sane conversion rate", () => {
    const state = makeState({
      opportunities: [
        {
          id: "1",
          client: "A",
          amount: 1000,
          expectedDate: "",
          status: "idea",
          probability: 50,
          createdAt: "",
        },
        {
          id: "2",
          client: "B",
          amount: 2000,
          expectedDate: "",
          status: "confirmed",
          probability: 80,
          createdAt: "",
        },
        {
          id: "3",
          client: "C",
          amount: 3000,
          expectedDate: "",
          status: "paid",
          probability: 100,
          createdAt: "",
        },
        {
          id: "4",
          client: "D",
          amount: 500,
          expectedDate: "",
          status: "cancelled",
          probability: 0,
          createdAt: "",
        },
      ],
    });
    const m = computePipelineMetrics(state);
    expect(m.expected).toBe(2_100); // probability-weighted idea + confirmed (paid is "collected", not "expected")
    expect(m.confirmed).toBe(2000);
    expect(m.collected).toBe(3000);
    expect(m.lost).toBe(500);
    expect(m.conversionRate).toBe(50); // 1 paid / (1 paid + 1 cancelled) = 50%
  });

  it("reports a zero conversion rate when nothing has closed yet", () => {
    const state = makeState({
      opportunities: [
        {
          id: "1",
          client: "A",
          amount: 1000,
          expectedDate: "",
          status: "idea",
          probability: 50,
          createdAt: "",
        },
      ],
    });
    expect(computePipelineMetrics(state).conversionRate).toBe(0);
  });
});

// ─── computeInvestmentSummary ───────────────────────────────────────────

describe("computeInvestmentSummary", () => {
  it("computes a balance-weighted average return across investment accounts", () => {
    const state = makeState({
      accounts: [
        makeAccount({ id: "i1", type: "investment", balance: 8_000, expectedAnnualReturn: 10 }),
        makeAccount({ id: "i2", type: "investment", balance: 2_000, expectedAnnualReturn: 20 }),
        makeAccount({ id: "bank", type: "bank", balance: 5_000 }), // should be excluded
      ],
    });
    const summary = computeInvestmentSummary(state);
    expect(summary.totalInvested).toBe(10_000);
    // (8000*10 + 2000*20) / 10000 = 12
    expect(summary.weightedAvgReturn).toBeCloseTo(12, 5);
  });

  it("converts investment balances and projections to the profile currency", () => {
    const state = makeState({
      profile: {
        ...makeState().profile,
        exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } },
      },
      accounts: [
        makeAccount({ id: "kes-investment", type: "investment", balance: 10_000, currency: "KSh", expectedAnnualReturn: 10 }),
        makeAccount({ id: "usd-investment", type: "investment", balance: 100, currency: "USD", expectedAnnualReturn: 20 }),
      ],
    });
    const summary = computeInvestmentSummary(state);
    expect(summary.totalInvested).toBe(23_000);
    expect(summary.weightedAvgReturn).toBeCloseTo((10_000 * 10 + 13_000 * 20) / 23_000, 5);
    expect(summary.missingFxCurrencies).toEqual([]);
  });

  it("does not require FX for a zero-balance foreign investment account", () => {
    const state = makeState({
      accounts: [makeAccount({ id: "empty-usd-investment", type: "investment", balance: 0, currency: "USD", expectedAnnualReturn: 10 })],
    });
    const summary = computeInvestmentSummary(state);
    expect(summary.totalInvested).toBe(0);
    expect(summary.missingFxCurrencies).toEqual([]);
    expect(summary.projected.every((point) => point.value === 0)).toBe(true);
  });

  it("returns a zero weighted average return when there are no investment accounts", () => {
    const state = makeState({ accounts: [makeAccount({ type: "bank", balance: 5_000 })] });
    expect(computeInvestmentSummary(state).weightedAvgReturn).toBe(0);
  });
});


describe("formatSystemDate", () => {
  it("keeps date-only values on the saved calendar day in any system time zone", () => {
    expect(formatSystemDate("2026-12-04", "America/Los_Angeles", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("12/04/2026");
    expect(formatSystemDate("2026-12-04T00:00:00.000Z", "Asia/Tokyo", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("12/04/2026");
  });

  it("converts timestamps using the selected system time zone", () => {
    const instant = "2026-12-04T00:30:00.000Z";
    expect(formatSystemDate(instant, "Africa/Nairobi", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("12/04/2026");
    expect(formatSystemDate(instant, "America/Los_Angeles", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("12/03/2026");
  });
});


describe("computeSourceAnalytics timezone boundaries", () => {
  it("uses the configured timezone for current month, previous month, and YTD", () => {
    const personalOS = createDefaultPersonalOS();
    personalOS.calendar.timezone = "America/Los_Angeles";
    const state = makeState({
      personalOS,
      incomeSources: [{ id: "voice", name: "Voiceover", category: "Business", status: "active", createdAt: "" }],
      accounts: [makeAccount({ id: "kes" })],
      transactions: [
        makeTx({ id: "oct", type: "income", accountId: "kes", amount: 300, sourceId: "voice", date: "2026-11-01T06:30:00.000Z" }),
        makeTx({ id: "nov", type: "income", accountId: "kes", amount: 500, sourceId: "voice", date: "2026-12-01T00:30:00.000Z" }),
      ],
    });

    // December 1 UTC is still November 30 in Los Angeles.
    const [analytics] = computeSourceAnalytics(state, new Date("2026-12-01T00:30:00.000Z"));
    expect(analytics.thisMonth).toBe(500);
    expect(analytics.lastMonth).toBe(300);
    expect(analytics.ytd).toBe(800);
    expect(analytics.allTime).toBe(800);
  });
});


describe("income source FX completeness", () => {
  it("flags missing FX for an income source instead of presenting a complete-looking total", () => {
    const state = makeState({
      incomeSources: [{ id: "voice", name: "Voiceover", category: "Business", status: "active", createdAt: "" }],
      accounts: [makeAccount({ id: "usd", currency: "USD" })],
      transactions: [makeTx({ type: "income", accountId: "usd", amount: 100, sourceId: "voice", date: thisMonth(1) })],
    });
    const [analytics] = computeSourceAnalytics(state);
    expect(analytics.thisMonth).toBe(0);
    expect(analytics.missingFxCurrencies).toEqual(["USD"]);
  });

});


describe("amount parsing and display safety", () => {
  it("parses comma-formatted amounts and rejects invalid input", async () => {
    const { parseAmount, isValidAmount, formatMoney } = await import("./finance-utils");
    expect(parseAmount("3,000")).toBe(3000);
    expect(parseAmount(" 1,234.50 ")).toBe(1234.5);
    expect(isValidAmount("3,000")).toBe(true);
    expect(isValidAmount("abc")).toBe(false);
    expect(isValidAmount("0")).toBe(false);
    expect(formatMoney(Number.NaN)).toBe("KSh 0");
    expect(formatMoney(Number.POSITIVE_INFINITY)).toBe("KSh 0");
  });
});
