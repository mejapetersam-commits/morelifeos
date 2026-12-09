import type { PersonalOSData } from "./personal-os-types";

export type AccountType = "bank" | "mobile" | "cash" | "investment";

export type InstitutionType = "bank" | "mmf" | "sacco" | "broker" | "crypto" | "bond" | "other";
export type CompoundingFrequency = "monthly" | "quarterly" | "annually";
export type RiskLevel = "low" | "medium" | "high";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: number;
  currency: string;
  // The following only apply to type === "investment" accounts.
  institution?: string;
  institutionType?: InstitutionType;
  expectedAnnualReturn?: number; // percent, e.g. 9.5
  compoundingFrequency?: CompoundingFrequency;
  riskLevel?: RiskLevel;
  rateUpdatedAt?: string; // ISO date — when expectedAnnualReturn was last confirmed
  maturityDate?: string; // ISO date — for bonds/fixed-term deposits
}

export type TxType = "income" | "expense" | "transfer" | "investment";

export type Category =
  | "Food"
  | "Transport"
  | "Housing"
  | "Lifestyle"
  | "Business"
  | "Investment"
  | "Savings"
  | "Debt"
  | "Income"
  | "Other";

export interface Transaction {
  id: string;
  type: TxType;
  amount: number;
  category: Category | string;
  accountId: string;
  goalId?: string;
  toAccountId?: string;
  /** Amount credited to the destination account for cross-currency transfers. */
  toAmount?: number;
  /** FX rate snapshot: base-currency units per 1 unit of the source account currency. */
  exchangeRateToBase?: number;
  exchangeRateBaseCurrency?: string;
  date: string; // ISO
  description?: string;
  /** For income transactions only — which income source this came from. */
  sourceId?: string;
  /** Debt repayment split. amount is total cash paid; only interest is an expense. */
  debtPayment?: { debtId: string; principalAmount: number; interestAmount: number };
  /**
   * True for the transaction representing an account's starting balance.
   * Excluded from income/spending analytics (it's not real cash flow —
   * just money that existed before tracking started) but still shown and
   * editable in transaction history like anything else.
   */
  isOpeningBalance?: boolean;
}

export type GoalKind = "financial" | "personal";
export type GoalCategory = "Financial" | "Personal" | "Career" | "Health" | "Learning" | "Business" | "Custom";
export type GoalStatus = "Not started" | "Active" | "In progress" | "Paused" | "Completed" | "Archived";

export interface GoalProgressEntry {
  date: string;
  progress: number;
  updatedAt?: string;
}

export interface Goal {
  id: string;
  name: string;
  target: number;
  saved: number;
  deadline: string; // ISO date; financial deadline or personal target date
  createdAt: string;
  /** Missing kind is treated as financial for backwards compatibility. */
  kind?: GoalKind;
  category?: GoalCategory;
  description?: string;
  status?: GoalStatus;
  progress?: number;
  /** Original GrowthItem ID, used to make the legacy migration idempotent. */
  sourceId?: string;
  progressHistory?: GoalProgressEntry[];
  updatedAt?: string;
}

export function isFinancialGoal(goal: Goal): boolean {
  return goal.kind !== "personal";
}

export interface ReviewFinanceSnapshot {
  weekStart: string;
  weekEnd: string;
  income: number;
  expenses: number;
  net: number;
  topCategory: string | null;
  topCategoryAmount: number;
  txCount: number;
  goalContributions: { goalId: string; goalName: string; amount: number }[];
  missingFxCurrencies: string[];
}

export interface ReviewExecutionSnapshot {
  weekStart: string;
  weekEnd: string;
  plannedTasks: number;
  completedTasks: number;
  tasksCompletedDuringWeek: number;
  overdueTasks: number;
  taskCompletionRate: number;
  routinesScheduled: number;
  routinesCompleted: number;
  routinesSkipped: number;
  routinesMissed: number;
  routineCompletionRate: number;
  challengeCheckIns: number;
  challengeCompletedDays: number;
  challengePartialDays: number;
  challengeMissedDays: number;
  growthMilestonesCompleted: number;
  goalProgressUpdates: number;
  goalProgressChanges: { goalId: string; name: string; previousProgress: number; currentProgress: number; delta: number }[];
}

export interface Review {
  id: string;
  weekOf: string; // ISO date (Monday)
  wentWell: string;
  challenged: string;
  learned: string;
  focus: string;
  createdAt: string;
  /** Frozen metrics at the time the review was saved, so later edits do not rewrite history. */
  financeSnapshot?: ReviewFinanceSnapshot;
  executionSnapshot?: ReviewExecutionSnapshot;
}

export type DecisionOutcome = "good" | "mixed" | "bad";

export interface Decision {
  id: string;
  reviewId?: string;
  description: string;
  amount?: number;
  expectedOutcome?: string;
  date: string; // ISO — when the decision was made
  followUpDate: string; // ISO — when to ask "was this the right call"
  outcome?: DecisionOutcome;
  outcomeNote?: string;
  outcomeRecordedAt?: string;
  createdAt: string;
}

export interface ExchangeRateSet {
  /** Currency all rates are expressed in. Each rate is base-currency units per 1 unit of foreign currency. */
  baseCurrency: string;
  rates: Record<string, number>;
  updatedAt?: string;
}

export interface Debt {
  id: string;
  name: string;
  lender?: string;
  type: "loan" | "credit_card" | "sacco" | "other";
  balance: number;
  currency: string;
  annualInterestRate: number;
  /** False when the lender rate has not been confirmed. */
  annualInterestRateKnown?: boolean;
  minimumPayment: number;
  dueDay?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Profile {
  currency: string;
  exchangeRates?: ExchangeRateSet;
  monthlyIncome: number;
  fixedExpenses: number;
  variableExpenses: number;
  savings: number;
  investments: number;
  debt: number;
  vision: string[]; // selected focus areas
  onboarded: boolean;
}

export interface Budget {
  id: string;
  category: Category | string;
  monthlyLimit: number;
  /** Included in emergency-fund coverage calculations. */
  essential?: boolean;
}

export type RecurrenceFrequency = "weekly" | "monthly";

export interface RecurringTransaction {
  id: string;
  type: TxType;
  amount: number;
  category: Category | string;
  accountId: string;
  toAccountId?: string;
  description?: string;
  frequency: RecurrenceFrequency;
  /** Day of month (1-31) for "monthly", day of week (0=Sun..6=Sat) for "weekly" */
  anchor: number;
  nextDate: string; // ISO date of the next occurrence to post
  active: boolean;
  createdAt: string;
}

export type OpportunityStatus =
  | "idea"
  | "quoted"
  | "negotiating"
  | "confirmed"
  | "paid"
  | "cancelled";

export interface IncomeOpportunity {
  id: string;
  client: string;
  amount: number;
  expectedDate: string; // ISO date
  status: OpportunityStatus;
  probability: number; // 0-100
  notes?: string;
  createdAt: string;
  paidDate?: string;
}

export type IncomeSourceStatus = "active" | "seasonal" | "paused";

export interface IncomeSource {
  id: string;
  name: string;
  category: string;
  status: IncomeSourceStatus;
  monthlyTarget?: number;
  annualTarget?: number;
  createdAt: string;
}

export type InboxItemType =
  | "expense"
  | "idea"
  | "investment"
  | "reminder"
  | "goal"
  | "task"
  | "note";

export type InboxItemStatus = "new" | "archived";

export interface InboxItem {
  id: string;
  content: string;
  type: InboxItemType;
  status: InboxItemStatus;
  createdAt: string;
  archivedAt?: string;
  convertedAt?: string;
  convertedTo?: { type: "task" | "goal" | "transaction" | "opportunity"; id: string };
}

/**
 * Assigns part of an account's balance to a goal WITHOUT moving money.
 * The account balance is untouched; only its "available to allocate"
 * shrinks. A goal can be funded by several accounts, and an account can
 * fund several goals.
 */
export interface Allocation {
  id: string;
  goalId: string;
  accountId: string;
  amount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NetWorthSnapshot {
  date: string;
  netWorth: number;
  assets: number;
  liabilities: number;
  currency: string;
  missingFxCurrencies: string[];
  recordedAt: string;
}

export interface FinanceState {
  profile: Profile;
  accounts: Account[];
  transactions: Transaction[];
  goals: Goal[];
  reviews: Review[];
  budgets: Budget[];
  recurring: RecurringTransaction[];
  opportunities: IncomeOpportunity[];
  incomeSources: IncomeSource[];
  inbox: InboxItem[];
  decisions: Decision[];
  allocations: Allocation[];
  /** Planning and growth data shares the authenticated finance sync document. */
  personalOS?: PersonalOSData;
  /** Individual liabilities; profile.debt remains the legacy unitemised liability total. */
  debts?: Debt[];
  /** Daily account-level net-worth snapshots, updated when financial data changes. */
  netWorthSnapshots?: NetWorthSnapshot[];
  /** Durable deletion markers prevent stale devices from resurrecting removed records. */
  deletedRecords?: Record<string, string[]>;
}
