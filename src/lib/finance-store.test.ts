import { describe, it, expect } from "vitest";
import { advanceRecurringDate, applyTxToAccounts, markOpportunityPaidInState, mergeById, mergeByUpdatedAt, mergeStates, postAccountGrowthInState, postDebtPaymentInState, prepareTransaction, processDueRecurring, removeAccountWithReversal, removeTransactionWithReversal, reverseTransaction, updateTransactionWithReversal } from "./finance-store";
import type { Account, FinanceState, Goal, Transaction } from "./finance-types";
import { createDefaultPersonalOS } from "./personal-os-types";

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "g1",
    name: "Test goal",
    target: 10_000,
    saved: 0,
    deadline: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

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

describe("investment growth posting", () => {
  it("posts growth once for a confirmed-rate period, including across stale devices", () => {
    const rateUpdatedAt = "2026-12-01T00:00:00.000Z";
    const state = makeState({
      accounts: [{
        id: "mmf",
        name: "Money market fund",
        type: "investment",
        balance: 10_000,
        currency: "KSh",
        expectedAnnualReturn: 10,
        rateUpdatedAt,
      }],
    });
    const first = postAccountGrowthInState(state, "mmf", 100, rateUpdatedAt, "2026-12-08T10:00:00.000Z");
    const repeated = postAccountGrowthInState(first, "mmf", 100, rateUpdatedAt, "2026-12-08T10:01:00.000Z");
    const staleDevice = postAccountGrowthInState(state, "mmf", 100, rateUpdatedAt, "2026-12-08T10:00:01.000Z");

    expect(first.accounts[0].balance).toBe(10_100);
    expect(repeated.accounts[0].balance).toBe(10_100);
    expect(repeated.transactions).toHaveLength(1);
    expect(repeated.transactions[0].id).toBe(`investment-growth-mmf-${rateUpdatedAt}`);
    expect(staleDevice.transactions[0].id).toBe(first.transactions[0].id);
    expect(mergeById(first.transactions, staleDevice.transactions)).toHaveLength(1);
    expect(repeated.accounts[0].rateUpdatedAt).toBe("2026-12-08T10:00:00.000Z");
  });

  it("rejects a stale growth action after the rate has already been refreshed", () => {
    const oldRateDate = "2026-12-01T00:00:00.000Z";
    const state = makeState({
      accounts: [{
        id: "mmf",
        name: "Money market fund",
        type: "investment",
        balance: 10_000,
        currency: "KSh",
        expectedAnnualReturn: 10,
        rateUpdatedAt: "2026-12-08T10:00:00.000Z",
      }],
    });
    const result = postAccountGrowthInState(state, "mmf", 100, oldRateDate, "2026-12-08T10:01:00.000Z");
    expect(result).toBe(state);
  });
});

describe("opportunity payment posting", () => {
  it("posts a paid opportunity only once, even when the action is called repeatedly", () => {
    const state = makeState({
      accounts: [{ id: "bank", name: "Bank", type: "bank", balance: 1_000, currency: "KSh" }],
      opportunities: [{
        id: "opp-1",
        client: "Client A",
        amount: 5_000,
        expectedDate: "2026-12-01",
        status: "confirmed",
        probability: 100,
        createdAt: "",
      }],
    });
    const first = markOpportunityPaidInState(state, "opp-1", "bank", "2026-12-08T10:00:00.000Z");
    const second = markOpportunityPaidInState(first, "opp-1", "bank", "2026-12-08T10:01:00.000Z");
    // A second device acting on the same stale opportunity state generates the same transaction ID.
    const staleDevice = markOpportunityPaidInState(state, "opp-1", "bank", "2026-12-08T10:00:01.000Z");

    expect(first.accounts[0].balance).toBe(6_000);
    expect(second.accounts[0].balance).toBe(6_000);
    expect(second.transactions).toHaveLength(1);
    expect(second.transactions[0].id).toBe("opportunity-payment-opp-1");
    expect(staleDevice.transactions[0].id).toBe(first.transactions[0].id);
    expect(mergeById(first.transactions, staleDevice.transactions)).toHaveLength(1);
    expect(second.opportunities[0].status).toBe("paid");
  });
});

describe("recurring transaction posting idempotency", () => {
  const nextDate = "2027-01-31T09:00:00.000Z";
  const dueState = () => makeState({
    accounts: [{ id: "cash", name: "Cash", type: "bank", balance: 1_000, currency: "KSh" }],
    recurring: [{
      id: "rent",
      type: "expense",
      amount: 100,
      category: "Housing",
      accountId: "cash",
      frequency: "monthly",
      anchor: 31,
      nextDate,
      active: true,
      createdAt: "",
    }],
  });

  it("posts each due occurrence once and converges across two devices", () => {
    const now = new Date("2027-03-31T10:00:00.000Z");
    const firstDevice = processDueRecurring(dueState(), now);
    const secondDevice = processDueRecurring(dueState(), now);
    const mergedTransactions = mergeById(firstDevice.transactions, secondDevice.transactions);

    expect(firstDevice.accounts[0].balance).toBe(700);
    expect(firstDevice.transactions).toHaveLength(3);
    expect(mergedTransactions).toHaveLength(3);
    expect(mergedTransactions.map((transaction) => transaction.id).sort()).toEqual([
      "recurring-rent-2027-01-31T09:00:00.000Z",
      "recurring-rent-2027-02-28T09:00:00.000Z",
      "recurring-rent-2027-03-31T09:00:00.000Z",
    ]);
    expect(firstDevice.recurring[0].nextDate).toBe("2027-04-30T09:00:00.000Z");
    expect(processDueRecurring(firstDevice, now).accounts[0].balance).toBe(700);
  });

  it("does not recreate a deliberately deleted recurring occurrence", () => {
    const transactionId = `recurring-rent-${nextDate}`;
    const state = {
      ...dueState(),
      deletedRecords: { transactions: [transactionId] },
    };
    const result = processDueRecurring(state, new Date("2027-01-31T10:00:00.000Z"));
    expect(result.transactions).toHaveLength(0);
    expect(result.accounts[0].balance).toBe(1_000);
    expect(result.recurring[0].nextDate).toBe("2027-02-28T09:00:00.000Z");
  });
});

describe("recurring date advancement", () => {
  const monthlyRule = (nextDate: string, anchor = 31) => ({
    id: "month-end",
    type: "expense" as const,
    amount: 1_000,
    category: "Housing",
    accountId: "account",
    frequency: "monthly" as const,
    anchor,
    nextDate,
    active: true,
    createdAt: "",
  });

  it("posts February for a 31st-of-month schedule, then restores the 31st in March", () => {
    const february = advanceRecurringDate(monthlyRule("2027-01-31T09:00:00.000Z"));
    expect(february).toBe("2027-02-28T09:00:00.000Z");
    expect(advanceRecurringDate(monthlyRule(february))).toBe("2027-03-31T09:00:00.000Z");
  });

  it("handles leap-year February without shifting the time", () => {
    expect(advanceRecurringDate(monthlyRule("2028-01-31T09:00:00.000Z"))).toBe("2028-02-29T09:00:00.000Z");
  });

  it("keeps weekly schedules on seven-day intervals", () => {
    expect(advanceRecurringDate({ ...monthlyRule("2027-01-31T09:00:00.000Z"), frequency: "weekly" }))
      .toBe("2027-02-07T09:00:00.000Z");
  });
});

describe("goal funding follows its contribution transaction", () => {
  const stateWithContribution = () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts: [{ id: "usd", name: "USD account", type: "bank", balance: 100, currency: "USD" }],
      goals: [makeGoal({ id: "g1", saved: 3_300 })],
    });
    const transaction = prepareTransaction(state, {
      id: "goal-contribution",
      type: "transfer",
      amount: 10,
      category: "Savings",
      accountId: "usd",
      goalId: "g1",
      date: "2026-12-01T00:00:00.000Z",
      description: "Contribution to Test goal",
    })!;
    return {
      ...state,
      accounts: applyTxToAccounts(state.accounts, transaction),
      transactions: [transaction],
    };
  };

  it("reverses goal funding when its contribution transaction is deleted", () => {
    const state = stateWithContribution();
    const result = removeTransactionWithReversal(state, "goal-contribution");
    expect(result.accounts[0].balance).toBe(100);
    expect(result.goals[0].saved).toBe(2_000);
    expect(result.transactions).toHaveLength(0);
  });

  it("adjusts goal funding when a contribution transaction amount is edited", () => {
    const state = stateWithContribution();
    const result = updateTransactionWithReversal(state, "goal-contribution", { amount: 20 });
    expect(result.accounts[0].balance).toBe(80);
    expect(result.goals[0].saved).toBe(4_600);
    expect(result.transactions[0].amount).toBe(20);
  });

  it("reverses goal funding when deleting the account that funded it", () => {
    const state = stateWithContribution();
    const result = removeAccountWithReversal(state, "usd");
    expect(result.accounts).toHaveLength(0);
    expect(result.goals[0].saved).toBe(2_000);
    expect(result.transactions).toHaveLength(0);
  });

  it("still reverses historical goal contributions stored as expenses", () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts: [{ id: "usd", name: "USD account", type: "bank", balance: 90, currency: "USD" }],
      goals: [makeGoal({ id: "g1", saved: 1_300 })],
      transactions: [{
        id: "legacy-goal-contribution",
        type: "expense",
        amount: 10,
        category: "Savings",
        accountId: "usd",
        goalId: "g1",
        date: "2026-12-01T00:00:00.000Z",
      }],
    });
    const result = removeTransactionWithReversal(state, "legacy-goal-contribution");
    expect(result.accounts[0].balance).toBe(100);
    expect(result.goals[0].saved).toBe(0);
  });

  it("does not adjust goal funding for transactions that are not goal contributions", () => {
    const state = makeState({
      accounts: [{ id: "kes", name: "KES", type: "bank", balance: 1_000, currency: "KSh" }],
      goals: [makeGoal({ id: "g1", saved: 500 })],
      transactions: [{
        id: "ordinary-expense",
        type: "expense",
        amount: 100,
        category: "Food",
        accountId: "kes",
        date: "2026-12-01T00:00:00.000Z",
      }],
    });
    const result = removeTransactionWithReversal(state, "ordinary-expense");
    expect(result.goals[0].saved).toBe(500);
  });
});

describe("account deletion reverses linked transactions", () => {
  const accounts: Account[] = [
    { id: "cash", name: "Cash account", type: "bank", balance: 1_000, currency: "KSh" },
    { id: "mmf", name: "MMF", type: "investment", balance: 0, currency: "KSh" },
  ];
  const state = makeState({ accounts });
  const contribution = prepareTransaction(state, {
    id: "contribution",
    type: "investment",
    amount: 400,
    toAmount: 400,
    category: "Investment",
    accountId: "cash",
    toAccountId: "mmf",
    date: "2026-12-01T00:00:00.000Z",
  })!;

  it("restores the source account when deleting the destination investment account", () => {
    const postedAccounts = applyTxToAccounts(accounts, contribution);
    const result = removeAccountWithReversal(
      { ...state, accounts: postedAccounts, transactions: [contribution] },
      "mmf",
    );
    expect(result.accounts).toEqual([accounts[0]]);
    expect(result.transactions).toHaveLength(0);
    expect(result.deletedRecords?.accounts).toContain("mmf");
    expect(result.deletedRecords?.transactions).toContain("contribution");
  });

  it("restores the destination account when deleting the source account", () => {
    const postedAccounts = applyTxToAccounts(accounts, contribution);
    const result = removeAccountWithReversal(
      { ...state, accounts: postedAccounts, transactions: [contribution] },
      "cash",
    );
    expect(result.accounts).toEqual([{ ...accounts[1], balance: 0 }]);
    expect(result.transactions).toHaveLength(0);
  });
});

describe("FX-aware transactions", () => {
  const accounts: Account[] = [
    { id: "usd", name: "USD account", type: "bank", balance: 100, currency: "USD" },
    { id: "kes", name: "KES account", type: "bank", balance: 0, currency: "KSh" },
  ];

  it("converts the destination amount and reverses both sides of a cross-currency transfer", () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts,
    });
    const raw: Transaction = { id: "fx-transfer", type: "transfer", amount: 10, category: "Other", accountId: "usd", toAccountId: "kes", date: "2026-12-01T00:00:00.000Z" };
    const prepared = prepareTransaction(state, raw)!;
    expect(prepared.toAmount).toBe(1_300);
    expect(prepared.exchangeRateToBase).toBe(130);
    const after = applyTxToAccounts(accounts, prepared);
    expect(after.find((account) => account.id === "usd")?.balance).toBe(90);
    expect(after.find((account) => account.id === "kes")?.balance).toBe(1_300);
    const restored = applyTxToAccounts(after, reverseTransaction(prepared));
    expect(restored.find((account) => account.id === "usd")?.balance).toBe(100);
    expect(restored.find((account) => account.id === "kes")?.balance).toBe(0);
  });

  it("requires an explicit received amount when no FX rate exists", () => {
    const state = makeState({ accounts });
    const base = { id: "manual-transfer", type: "transfer" as const, amount: 10, category: "Other", accountId: "usd", toAccountId: "kes", date: "2026-12-01T00:00:00.000Z" };
    expect(prepareTransaction(state, base)).toBeNull();
    expect(prepareTransaction(state, { ...base, toAmount: 1_250 })?.toAmount).toBe(1_250);
  });

  it("rejects non-finite and non-positive transaction amounts", () => {
    const state = makeState({ accounts });
    const base: Transaction = {
      id: "invalid-amount",
      type: "expense",
      amount: 1,
      category: "Other",
      accountId: "kes",
      date: "2026-12-01T00:00:00.000Z",
    };

    for (const amount of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
      expect(prepareTransaction(state, { ...base, amount })).toBeNull();
    }
  });

  it("rejects zero or non-finite destination amounts on cross-currency transfers", () => {
    const state = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 } } },
      accounts,
    });
    const base: Transaction = {
      id: "invalid-transfer",
      type: "transfer",
      amount: 10,
      category: "Other",
      accountId: "usd",
      toAccountId: "kes",
      date: "2026-12-01T00:00:00.000Z",
    };

    expect(prepareTransaction(state, { ...base, toAmount: 0 })).toBeNull();
    expect(prepareTransaction(state, { ...base, toAmount: Number.NaN })).toBeNull();
  });
});

describe("mergeById", () => {
  it("keeps items that only exist locally (a new goal added during the pull window)", () => {
    const local = [makeGoal({ id: "new-goal", name: "Just added" })];
    const cloud: Goal[] = [];
    const merged = mergeById(local, cloud);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("new-goal");
  });

  it("keeps items that only exist in the cloud (added from another device)", () => {
    const local: Goal[] = [];
    const cloud = [makeGoal({ id: "other-device-goal" })];
    const merged = mergeById(local, cloud);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("other-device-goal");
  });

  it("prefers the local version on an id collision, since it reflects the most recent edit", () => {
    const local = [makeGoal({ id: "g1", saved: 500 })];
    const cloud = [makeGoal({ id: "g1", saved: 0 })];
    const merged = mergeById(local, cloud);
    expect(merged).toHaveLength(1);
    expect(merged[0].saved).toBe(500);
  });
});


describe("deletion tombstones", () => {
  it("does not resurrect a deleted financial record while retaining cloud-only additions", () => {
    const local = makeState({
      goals: [makeGoal({ id: "local-only" })],
      deletedRecords: { goals: ["deleted-goal"] },
    });
    const cloud = makeState({
      goals: [makeGoal({ id: "deleted-goal" }), makeGoal({ id: "cloud-only" })],
    });

    const merged = mergeStates(local, cloud);
    expect(merged.goals.map((goal) => goal.id).sort()).toEqual(["cloud-only", "local-only"]);
    expect(merged.deletedRecords?.goals).toContain("deleted-goal");
  });

  it("does not resurrect deleted Plan and Growth records from a stale cloud snapshot", () => {
    const localPersonal = createDefaultPersonalOS();
    localPersonal.updatedAt = "2026-12-03T10:00:00.000Z";
    localPersonal.tasks = [{ id: "new-task", title: "New task", dueDate: "2026-12-04", priority: "Normal", done: false }];
    const cloudPersonal = createDefaultPersonalOS();
    cloudPersonal.tasks = [
      { id: "removed-task", title: "Old task", dueDate: "2026-12-01", priority: "Normal", done: false },
      { id: "new-task", title: "New task", dueDate: "2026-12-04", priority: "Normal", done: false },
    ];
    cloudPersonal.growth.learning = [
      { id: "removed-learning", title: "Old course", detail: "", status: "Active", targetDate: "" },
      { id: "cloud-learning", title: "Cloud course", detail: "", status: "Active", targetDate: "" },
    ];

    const merged = mergeStates(
      makeState({
        personalOS: localPersonal,
        deletedRecords: { tasks: ["removed-task"], "growth.learning": ["removed-learning"] },
      }),
      makeState({ personalOS: cloudPersonal }),
    );
    expect(merged.personalOS?.tasks.map((task) => task.id)).toEqual(["new-task"]);
    expect(merged.personalOS?.growth.learning.map((item) => item.id)).toEqual(["cloud-learning"]);
  });

  it("unions deletion ledgers from both devices before filtering merged records", () => {
    const local = makeState({ deletedRecords: { goals: ["deleted-local"] } });
    const cloud = makeState({
      goals: [makeGoal({ id: "deleted-local" }), makeGoal({ id: "deleted-cloud" })],
      deletedRecords: { goals: ["deleted-cloud"] },
    });
    expect(mergeStates(local, cloud).goals).toHaveLength(0);
    expect(mergeStates(local, cloud).deletedRecords?.goals.sort()).toEqual(["deleted-cloud", "deleted-local"]);
  });
});

describe("mergeStates — regression test for the goals-not-saving bug", () => {
  it("preserves a goal added locally during the cloud pull window instead of discarding it", () => {
    // This is exactly the scenario that was losing data: the cloud pull
    // starts, the user adds a goal before it resolves, and the pull's
    // response (which doesn't know about that goal yet) used to
    // unconditionally overwrite local state and silently drop it.
    const cloudSnapshot = makeState({ goals: [makeGoal({ id: "existing" })] });
    const localWithNewGoal = makeState({
      goals: [makeGoal({ id: "existing" }), makeGoal({ id: "just-added", name: "New goal" })],
    });

    const merged = mergeStates(localWithNewGoal, cloudSnapshot);
    expect(merged.goals).toHaveLength(2);
    expect(merged.goals.some((g) => g.id === "just-added")).toBe(true);
  });

  it("prefers the latest debt record when the same debt changes on two devices", () => {
    const local = [{ id: "loan", name: "Loan", type: "loan" as const, balance: 4_000, currency: "KSh", annualInterestRate: 12, minimumPayment: 250, createdAt: "", updatedAt: "2026-12-01T10:00:00.000Z" }];
    const cloud = [{ id: "loan", name: "Loan", type: "loan" as const, balance: 3_500, currency: "KSh", annualInterestRate: 12, minimumPayment: 250, createdAt: "", updatedAt: "2026-12-02T10:00:00.000Z" }];
    expect(mergeByUpdatedAt(local, cloud)[0].balance).toBe(3_500);
  });

  it("merges goal progress history and keeps the latest goal state", () => {
    const local = makeState({
      goals: [{
        id: "career", name: "Career goal", target: 0, saved: 0, deadline: "", createdAt: "",
        kind: "personal", progress: 20, updatedAt: "2026-12-01T10:00:00.000Z",
        progressHistory: [{ date: "2026-12-01", progress: 20, updatedAt: "2026-12-01T10:00:00.000Z" }],
      }],
    });
    const cloud = makeState({
      goals: [{
        id: "career", name: "Career goal", target: 0, saved: 0, deadline: "", createdAt: "",
        kind: "personal", progress: 35, updatedAt: "2026-12-02T10:00:00.000Z",
        progressHistory: [{ date: "2026-12-02", progress: 35, updatedAt: "2026-12-02T10:00:00.000Z" }],
      }],
    });
    const merged = mergeStates(local, cloud).goals[0];
    expect(merged.progress).toBe(35);
    expect(merged.progressHistory?.map((entry) => entry.progress)).toEqual([20, 35]);
  });

  it("merges net-worth snapshots by date and keeps the newest point", () => {
    const local = makeState({ netWorthSnapshots: [
      { date: "2026-12-01", netWorth: 100, assets: 120, liabilities: 20, currency: "KSh", missingFxCurrencies: [], recordedAt: "2026-12-01T08:00:00.000Z" },
    ] });
    const cloud = makeState({ netWorthSnapshots: [
      { date: "2026-11-30", netWorth: 80, assets: 100, liabilities: 20, currency: "KSh", missingFxCurrencies: [], recordedAt: "2026-11-30T08:00:00.000Z" },
      { date: "2026-12-01", netWorth: 110, assets: 130, liabilities: 20, currency: "KSh", missingFxCurrencies: [], recordedAt: "2026-12-01T10:00:00.000Z" },
    ] });
    const merged = mergeStates(local, cloud).netWorthSnapshots ?? [];
    expect(merged.map((snapshot) => snapshot.date)).toEqual(["2026-11-30", "2026-12-01"]);
    expect(merged[1].netWorth).toBe(110);
  });
  it("keeps the most recently updated exchange-rate set across devices", () => {
    const local = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 129 }, updatedAt: "2026-12-01T10:00:00.000Z" } },
    });
    const cloud = makeState({
      profile: { ...makeState().profile, exchangeRates: { baseCurrency: "KSh", rates: { KSh: 1, USD: 130 }, updatedAt: "2026-12-02T10:00:00.000Z" } },
    });
    expect(mergeStates(local, cloud).profile.exchangeRates?.rates.USD).toBe(130);
  });

  it("posts a debt repayment as cash outflow, principal reduction, and interest-only expense", () => {
    const state = makeState({
      accounts: [{ id: "cash", name: "Wallet", type: "bank", balance: 5_000, currency: "KSh" }],
      debts: [{ id: "loan", name: "Loan", type: "loan", balance: 3_000, currency: "KSh", annualInterestRate: 12, minimumPayment: 500, createdAt: "", updatedAt: "" }],
    });
    const posted = postDebtPaymentInState(state, "loan", "cash", 800, 100, "payment-1", "2026-12-08T10:00:00.000Z");
    expect(posted.accounts[0].balance).toBe(4_100);
    expect(posted.debts?.[0].balance).toBe(2_200);
    expect(posted.transactions[0].amount).toBe(900);
    expect(posted.transactions[0].debtPayment?.interestAmount).toBe(100);
    expect(postDebtPaymentInState(posted, "loan", "cash", 800, 100, "payment-1")).toBe(posted);
  });
  it("rejects debt repayments that exceed the account cash or principal balance", () => {
    const state = makeState({
      accounts: [{ id: "cash", name: "Wallet", type: "bank", balance: 500, currency: "KSh" }],
      debts: [{ id: "loan", name: "Loan", type: "loan", balance: 300, currency: "KSh", annualInterestRate: 12, minimumPayment: 50, createdAt: "", updatedAt: "" }],
    });
    expect(postDebtPaymentInState(state, "loan", "cash", 400, 0, "too-much")).toBe(state);
    expect(postDebtPaymentInState(state, "loan", "cash", 300, 250, "too-expensive")).toBe(state);
  });
  it("reverses debt principal and cash when a repayment transaction is deleted", () => {
    const state = makeState({
      accounts: [{ id: "cash", name: "Wallet", type: "bank", balance: 4_100, currency: "KSh" }],
      debts: [{ id: "loan", name: "Loan", type: "loan", balance: 2_200, currency: "KSh", annualInterestRate: 12, minimumPayment: 500, createdAt: "", updatedAt: "" }],
      transactions: [{ id: "debt-payment-p1", type: "expense", amount: 900, category: "Debt", accountId: "cash", date: "2026-12-08T10:00:00.000Z", debtPayment: { debtId: "loan", principalAmount: 800, interestAmount: 100 } }],
    });
    const removed = removeTransactionWithReversal(state, "debt-payment-p1");
    expect(removed.accounts[0].balance).toBe(5_000);
    expect(removed.debts?.[0].balance).toBe(3_000);
  });
  it("reverses the original principal portion when a repayment is edited", () => {
    const state = makeState({
      accounts: [{ id: "cash", name: "Wallet", type: "bank", balance: 4_100, currency: "KSh" }],
      debts: [{ id: "loan", name: "Loan", type: "loan", balance: 2_200, currency: "KSh", annualInterestRate: 12, minimumPayment: 500, createdAt: "", updatedAt: "" }],
      transactions: [{ id: "debt-payment-p1", type: "expense", amount: 900, category: "Debt", accountId: "cash", date: "2026-12-08T10:00:00.000Z", debtPayment: { debtId: "loan", principalAmount: 800, interestAmount: 100 } }],
    });
    const updated = updateTransactionWithReversal(state, "debt-payment-p1", { amount: 1_100, debtPayment: { debtId: "loan", principalAmount: 1_000, interestAmount: 100 } });
    expect(updated.accounts[0].balance).toBe(3_900);
    expect(updated.debts?.[0].balance).toBe(2_000);
  });
  it("merges itemised debt records from both devices", () => {
    const local = makeState({
      debts: [{ id: "local-debt", name: "Card", type: "credit_card", balance: 1_000, currency: "KSh", annualInterestRate: 18, minimumPayment: 100, createdAt: "", updatedAt: "" }],
    });
    const cloud = makeState({
      debts: [{ id: "cloud-debt", name: "Loan", type: "loan", balance: 5_000, currency: "KSh", annualInterestRate: 12, minimumPayment: 250, createdAt: "", updatedAt: "" }],
    });
    expect(mergeStates(local, cloud).debts?.map((debt) => debt.id).sort()).toEqual(["cloud-debt", "local-debt"]);
  });

  it("merges routine and challenge check-ins by their natural date keys across devices", () => {
    const localPersonal = createDefaultPersonalOS();
    localPersonal.updatedAt = "2026-12-02T10:00:00.000Z";
    localPersonal.routineCheckIns = [
      { id: "local-routine", routineId: "walk", date: "2026-12-01", status: "completed" },
      { id: "local-routine-2", routineId: "walk", date: "2026-12-02", status: "completed" },
    ];
    localPersonal.challenge.checkIns = [
      { id: "local-challenge", date: "2026-12-01", commitmentIds: ["walk"], status: "completed", createdAt: "2026-12-01T10:00:00.000Z" },
    ];

    const cloudPersonal = createDefaultPersonalOS();
    cloudPersonal.updatedAt = "2026-12-01T10:00:00.000Z";
    cloudPersonal.routineCheckIns = [
      { id: "cloud-routine", routineId: "walk", date: "2026-12-01", status: "missed" },
      { id: "cloud-routine-3", routineId: "walk", date: "2026-12-03", status: "completed" },
    ];
    cloudPersonal.challenge.checkIns = [
      { id: "cloud-challenge", date: "2026-12-01", commitmentIds: [], status: "missed", createdAt: "2026-12-01T11:00:00.000Z" },
      { id: "cloud-challenge-2", date: "2026-12-02", commitmentIds: ["walk"], status: "completed", createdAt: "2026-12-02T10:00:00.000Z" },
    ];

    const merged = mergeStates(
      makeState({ personalOS: localPersonal }),
      makeState({ personalOS: cloudPersonal }),
    );
    const personal = merged.personalOS!;

    expect(personal.routineCheckIns).toHaveLength(3);
    expect(personal.routineCheckIns.find((item) => item.date === "2026-12-01")?.status).toBe("completed");
    expect(personal.routineCheckIns.some((item) => item.date === "2026-12-03")).toBe(true);
    expect(personal.challenge.checkIns).toHaveLength(2);
    expect(personal.challenge.checkIns.find((item) => item.date === "2026-12-01")?.status).toBe("completed");
    expect(personal.challenge.checkIns.some((item) => item.date === "2026-12-02")).toBe(true);
  });
  it("keeps the local profile rather than the cloud's, since the user is actively looking at it", () => {
    const local = makeState({ profile: { ...makeState().profile, monthlyIncome: 5000 } });
    const cloud = makeState({ profile: { ...makeState().profile, monthlyIncome: 1000 } });
    expect(mergeStates(local, cloud).profile.monthlyIncome).toBe(5000);
  });
});
