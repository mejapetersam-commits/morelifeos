import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader } from "@/components/finance-cards";
import { OnboardingModal } from "@/components/OnboardingModal";
import { ImportTransactions } from "@/components/ImportTransactions";
import { useFinance } from "@/lib/finance-store";
import { usePersonalOS } from "@/lib/personal-os-store";
import { accountAllocationView } from "@/lib/allocations";
import { calculateDebtPayoffPlan, computeCashFlowForecast, computeEmergencyFundCoverage, computeMetrics, convertBetweenCurrencies, convertToBase, formatMoney, formatSystemDate, isValidAmount, parseAmount } from "@/lib/finance-utils";
import type {
  AccountType,
  Budget,
  RecurrenceFrequency,
  RecurringTransaction,
  Transaction,
  TxType,
  ExchangeRateSet,
  Profile,
  FinanceState,
  Debt,
  NetWorthSnapshot,
} from "@/lib/finance-types";
import { Button } from "@/components/ui/button";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Trash2, Plus, Pencil, Search, Repeat, AlertCircle, ArrowUpRight } from "lucide-react";

export const Route = createFileRoute("/money")({
  head: () => ({
    meta: [
      { title: "Money | MoreLifeOS" },
      {
        name: "description",
        content: "Track your accounts and money movement with clarity.",
      },
    ],
  }),
  component: Money,
});

const categories = [
  "Food",
  "Transport",
  "Housing",
  "Lifestyle",
  "Business",
  "Investment",
  "Savings",
  "Debt",
  "Income",
  "Other",
];

function NetWorthHistory({ snapshots, currency, timezone }: { snapshots: NetWorthSnapshot[]; currency: string; timezone: string }) {
  const gradientId = "net-worth-" + useId().replace(/:/g, "");
  const currencySnapshots = snapshots.filter((snapshot) => snapshot.currency === currency);
  const partialCount = currencySnapshots.filter((snapshot) => snapshot.missingFxCurrencies.length > 0).length;
  const data = currencySnapshots.filter((snapshot) => snapshot.missingFxCurrencies.length === 0)
    .sort((left, right) => left.date.localeCompare(right.date))
    .slice(-12)
    .map((snapshot) => ({ ...snapshot, label: formatSystemDate(snapshot.date, timezone, { month: "short", day: "numeric" }) }));
  return (
    <section className="dashboard-card mb-6 rounded-2xl border border-border/60 bg-surface-elevated p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-display text-base font-semibold">Net worth history</h2><p className="mt-1 text-xs text-muted-foreground">Your recorded financial position over time.</p></div>
        {data.length > 0 && <div className="text-right"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Latest recorded</div><div className="mt-1 text-sm font-semibold num">{formatMoney(data[data.length - 1].netWorth, currency)}</div></div>}
      </div>
      {data.length === 0 ? <div className="flex min-h-[150px] flex-col items-center justify-center gap-2 text-center"><p className="text-sm text-muted-foreground">Your net-worth history will build as you use Money.</p><p className="max-w-md text-xs text-muted-foreground">MoreLifeOS records a daily snapshot when your financial data changes or the app is opened. Incomplete currency snapshots are excluded from the chart.</p></div> : <div className="mt-4 h-[210px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--emerald)" stopOpacity={0.32} /><stop offset="95%" stopColor="var(--emerald)" stopOpacity={0.02} /></linearGradient></defs>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={18} />
            <YAxis width={64} tickFormatter={(value) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value))} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(value) => [formatMoney(Number(value), currency), "Net worth"]} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 12, color: "var(--foreground)" }} />
            <Area type="monotone" dataKey="netWorth" stroke="var(--emerald)" strokeWidth={2.5} fill={"url(#" + gradientId + ")"} dot={false} activeDot={{ r: 4 }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>{data.length} complete snapshot(s) in the last 12 recorded points</span>
        {partialCount > 0 && <span className="text-coral">{partialCount} incomplete FX snapshot(s) excluded</span>}
        {snapshots.some((snapshot) => snapshot.currency !== currency) && <span>History in other base currencies is not mixed into this chart.</span>}
      </div>
    </section>
  );
}
function Money() {
  const {
    state,
    setProfile,
    addAccountWithOpeningBalance,
    recordOpeningBalance,
    updateAccount,
    removeAccount,
    addTransaction,
    updateTransaction,
    removeTransaction,
    addBudget,
    removeBudget,
    addRecurring,
    updateRecurring,
    removeRecurring,
    addDebt,
    updateDebt,
    removeDebt,
    postDebtPayment,
  } = useFinance();
  const { data: personalData } = usePersonalOS();
  const timezone = personalData.calendar.timezone || "Africa/Nairobi";
  const currency = state.profile.currency;
  const m = computeMetrics(state);
  const foreignCurrencies = Array.from(new Set([...state.accounts.map((account) => account.currency), ...(state.debts ?? []).map((debt) => debt.currency)].filter((value) => value && value !== currency))).sort();

  const mpesaAccount = state.accounts.find((account) => account.type === "mobile" && account.name.trim().toLowerCase() === "m-pesa");
  const fulizaDebt = (state.debts ?? []).find((debt) => debt.name.trim().toLowerCase() === "fuliza m-pesa");
  const setupMpesaWallet = () => {
    if (!mpesaAccount) addAccountWithOpeningBalance({ name: "M-Pesa", type: "mobile", currency }, 0);
    if (!fulizaDebt) addDebt({ name: "Fuliza M-PESA", lender: "Safaricom", type: "other", balance: 256.62, currency, annualInterestRate: 0, annualInterestRateKnown: false, minimumPayment: 0 });
  };

  // Transaction search/filter
  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterAccount, setFilterAccount] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const filteredTx = useMemo(() => {
    return state.transactions.filter((t) => {
      if (filterCategory !== "all" && t.category !== filterCategory) return false;
      if (filterAccount !== "all" && t.accountId !== filterAccount) return false;
      if (dateFrom && new Date(t.date) < new Date(dateFrom)) return false;
      if (dateTo && new Date(t.date) > new Date(`${dateTo}T23:59:59`)) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const acct = state.accounts.find((a) => a.id === t.accountId);
        const haystack = `${t.description ?? ""} ${t.category} ${acct?.name ?? ""}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [state.transactions, state.accounts, search, filterCategory, filterAccount, dateFrom, dateTo]);

  // Any filter change invalidates the current page — e.g. narrowing a
  // filter down to 3 results while on page 4 would otherwise show nothing.
  useEffect(() => {
    setPage(1);
  }, [search, filterCategory, filterAccount, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filteredTx.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedTx = filteredTx.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const filtersActive =
    search.trim() || filterCategory !== "all" || filterAccount !== "all" || dateFrom || dateTo;

  return (
    <>
      <OnboardingModal />
      <AppShell>
        <SectionHeader
          title="Money"
          description="Where your money lives and how it moves. Structure builds understanding."
          action={<Link to="/goals" className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-elevated px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent">Financial goals <ArrowUpRight className="h-3.5 w-3.5" /></Link>}
        />
        {foreignCurrencies.length > 0 && (
          <div className="mb-5 rounded-2xl border border-border bg-surface-elevated p-4 shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">Currency conversion</div>
                <p className="mt-1 text-xs text-muted-foreground">Set manual rates for foreign accounts. Totals are shown in {currency}; no paid FX feed is used.</p>
                {m.missingFxCurrencies.length > 0 && <p className="mt-2 text-xs text-coral">Missing rates: {m.missingFxCurrencies.join(", ")}. Related balances are excluded from totals until rates are added.</p>}
              </div>
              <ExchangeRatesDialog baseCurrency={currency} currencies={foreignCurrencies} value={state.profile.exchangeRates} onSave={(exchangeRates) => setProfile({ exchangeRates })} />
            </div>
          </div>
        )}
        <div className="mb-6 flex flex-wrap gap-2">
          <Link to="/investments" className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground/75 transition-colors hover:border-ocean/50 hover:text-ocean">Investments</Link>
          <Link to="/income" className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground/75 transition-colors hover:border-ocean/50 hover:text-ocean">Income sources</Link>
        </div>
        <NetWorthHistory snapshots={state.netWorthSnapshots ?? []} currency={currency} timezone={timezone} />

        <Tabs defaultValue="accounts">
          <TabsList className="flex h-auto flex-wrap gap-1">
            <TabsTrigger value="accounts">Accounts</TabsTrigger>
            <TabsTrigger value="transactions">Transactions</TabsTrigger>
            <TabsTrigger value="budgets">Budgets</TabsTrigger>
            <TabsTrigger value="recurring">Recurring</TabsTrigger>
            <TabsTrigger value="debts">Debt</TabsTrigger>
            <TabsTrigger value="forecast">Forecast</TabsTrigger>
            <TabsTrigger value="import">Import</TabsTrigger>
          </TabsList>

          <TabsContent value="accounts" className="mt-6">
            {(!mpesaAccount || !fulizaDebt) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface-elevated p-4">
                <div>
                  <p className="text-sm font-semibold">Set up M-Pesa and Fuliza</p>
                  <p className="mt-1 text-xs text-muted-foreground">Create an M-Pesa wallet with a KES 0 opening balance and record the confirmed Fuliza liability of KES 256.62.</p>
                </div>
                <Button size="sm" onClick={setupMpesaWallet}>Set up M-Pesa</Button>
              </div>
            )}
            <div className="mb-4 flex justify-end">
              <AddAccountDialog
                onAdd={(a) =>
                  addAccountWithOpeningBalance(
                    { name: a.name, type: a.type, currency: a.currency },
                    a.balance,
                  )
                }
                defaultCurrency={currency}
              />
            </div>
            {state.accounts.length === 0 ? (
              <EmptyState text="No accounts yet. Add your first to start tracking." />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {state.accounts.map((a) => {
                  const hasOpeningTx = state.transactions.some(
                    (t) => t.accountId === a.id && t.isOpeningBalance,
                  );
                  const view = accountAllocationView(a, state.allocations);
                  return (
                    <div
                      key={a.id}
                      className="group relative rounded-2xl bg-surface-elevated p-6 shadow-soft"
                    >
                      <div className="text-xs uppercase tracking-wider text-muted-foreground">
                        {a.type}
                      </div>
                      <div className="mt-1 font-display text-lg font-semibold">{a.name}</div>
                      <div className="mt-4 font-display text-2xl font-semibold num">
                        {formatMoney(a.balance, a.currency)}
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <div className="uppercase tracking-wider text-muted-foreground">
                            Allocated
                          </div>
                          <div className="num mt-0.5 font-medium text-royal">
                            {formatMoney(view.allocated, a.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="uppercase tracking-wider text-muted-foreground">
                            Available to allocate
                          </div>
                          <div
                            className={
                              view.available < 0
                                ? "num mt-0.5 font-medium text-coral"
                                : "num mt-0.5 font-medium text-sage"
                            }
                          >
                            {formatMoney(view.available, a.currency)}
                          </div>
                        </div>
                      </div>
                      {view.overAllocatedBy > 0 && (
                        <p className="mt-2 text-xs text-coral">
                          Over-allocated by {formatMoney(view.overAllocatedBy, a.currency)} — reduce
                          a goal allocation to resolve.
                        </p>
                      )}
                      <div className="absolute right-4 top-4 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                        <EditAccountDialog
                          account={a}
                          currencyLocked={state.transactions.some((transaction) => transaction.accountId === a.id || transaction.toAccountId === a.id)}
                          onSave={(patch) => updateAccount(a.id, patch)}
                        />
                        <button
                          onClick={() => removeAccount(a.id)}
                          className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
                          aria-label="Delete account"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      {!hasOpeningTx && a.balance !== 0 && (
                        <button
                          onClick={() => recordOpeningBalance(a.id)}
                          className="mt-3 flex items-center gap-1.5 text-xs font-medium text-amber hover:underline"
                        >
                          <AlertCircle className="h-3.5 w-3.5" />
                          This balance isn't backed by a transaction yet — record it
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="transactions" className="mt-6">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search description, category, account…"
                  className="pl-9"
                  aria-label="Search transactions"
                />
              </div>
              <Select value={filterCategory} onValueChange={setFilterCategory}>
                <SelectTrigger className="w-[150px]" aria-label="Filter by category">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterAccount} onValueChange={setFilterAccount}>
                <SelectTrigger className="w-[150px]" aria-label="Filter by account">
                  <SelectValue placeholder="Account" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All accounts</SelectItem>
                  {state.accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-[150px]"
                aria-label="From date"
              />
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-[150px]"
                aria-label="To date"
              />
              {filtersActive && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setFilterCategory("all");
                    setFilterAccount("all");
                    setDateFrom("");
                    setDateTo("");
                  }}
                >
                  Clear
                </Button>
              )}
              <div className="ml-auto">
                <AddTxDialog
                  accounts={state.accounts}
                  incomeSources={state.incomeSources}
                  profile={state.profile}
                  onAdd={addTransaction}
                />
              </div>
            </div>

            {state.transactions.length === 0 ? (
              <EmptyState text="Record income and expenses to build your financial picture." />
            ) : filteredTx.length === 0 ? (
              <EmptyState text="No transactions match these filters." />
            ) : (
              <div className="overflow-x-auto rounded-2xl bg-surface-elevated shadow-soft">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-accent/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Description</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-2 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {pagedTx.map((t) => {
                      const acct = state.accounts.find((a) => a.id === t.accountId);
                      const sign = t.type === "income" ? "+" : t.type === "expense" || (t.type === "transfer" && t.goalId) ? "−" : "";
                      const color =
                        t.type === "income"
                          ? "text-sage"
                          : t.type === "expense"
                            ? "text-foreground"
                            : "text-ocean";
                      return (
                        <tr key={t.id} className="border-t border-border/60">
                          <td className="px-4 py-3 num">{formatSystemDate(t.date, timezone)}</td>
                          <td className="px-4 py-3 capitalize">{t.goalId ? "Goal contribution" : t.type}</td>
                          <td className="px-4 py-3">{t.category}</td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {t.description || acct?.name || "—"}
                          </td>
                          <td className={`px-4 py-3 text-right num font-medium ${color}`}>
                            {sign} {formatMoney(t.amount, currency).replace("-", "")}
                          </td>
                          <td className="px-2 py-3">
                            <div className="flex items-center gap-1">
                              <EditTransactionDialog
                                transaction={t}
                                accounts={state.accounts}
                                profile={state.profile}
                                onSave={(patch) => updateTransaction(t.id, patch)}
                              />
                              <button
                                onClick={() => removeTransaction(t.id)}
                                className="rounded p-2 text-muted-foreground hover:bg-accent"
                                aria-label="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Showing {(currentPage - 1) * PAGE_SIZE + 1}–
                  {Math.min(currentPage * PAGE_SIZE, filteredTx.length)} of {filteredTx.length}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="budgets" className="mt-6">
            <div className="mb-4 flex justify-end">
              <AddBudgetDialog
                existing={state.budgets.map((b) => String(b.category))}
                onAdd={addBudget}
              />
            </div>
            {state.budgets.length === 0 ? (
              <EmptyState text="Set a monthly limit per category to see how you're tracking." />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {state.budgets.map((b) => {
                  const spent = m.byCategory[b.category] || 0;
                  const pct =
                    b.monthlyLimit > 0 ? Math.min(150, (spent / b.monthlyLimit) * 100) : 0;
                  const over = spent > b.monthlyLimit;
                  const near = !over && pct >= 80;
                  return (
                    <div key={b.id} className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="flex items-center gap-2 font-display text-base font-semibold">{b.category}{b.essential && <span className="rounded-full bg-sage/15 px-2 py-0.5 text-[10px] font-medium text-sage">Essential</span>}</div>
                          <div className="mt-1 text-sm num text-muted-foreground">
                            {formatMoney(spent, currency)} of{" "}
                            {formatMoney(b.monthlyLimit, currency)}
                          </div>
                        </div>
                        <button
                          onClick={() => removeBudget(b.id)}
                          className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
                          aria-label="Remove budget"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <Progress
                        value={Math.min(100, pct)}
                        className={`mt-4 h-2 ${over ? "[&>div]:bg-destructive" : near ? "[&>div]:bg-gold" : "[&>div]:bg-sage"}`}
                      />
                      {over && (
                        <p className="mt-2 text-xs font-medium text-destructive">
                          {formatMoney(spent - b.monthlyLimit, currency)} over budget this month
                        </p>
                      )}
                      {near && (
                        <p className="mt-2 text-xs font-medium text-gold">
                          Approaching the limit — {Math.round(pct)}% used
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="recurring" className="mt-6">
            <div className="mb-4 flex justify-end">
              <AddRecurringDialog accounts={state.accounts} onAdd={addRecurring} />
            </div>
            {state.recurring.length === 0 ? (
              <EmptyState text="Add rent, salary, or subscriptions so they post automatically." />
            ) : (
              <div className="overflow-x-auto rounded-2xl bg-surface-elevated shadow-soft">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-accent/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Description</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Frequency</th>
                      <th className="px-4 py-3">Next</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">Active</th>
                      <th className="px-2 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {state.recurring.map((r) => (
                      <tr key={r.id} className="border-t border-border/60">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <Repeat className="h-3.5 w-3.5 text-muted-foreground" />
                            {r.description || r.category}
                          </div>
                        </td>
                        <td className="px-4 py-3 capitalize">{r.type}</td>
                        <td className="px-4 py-3 capitalize">{r.frequency}</td>
                        <td className="px-4 py-3 num">
                          {formatSystemDate(r.nextDate, timezone)}
                        </td>
                        <td className="px-4 py-3 text-right num font-medium">
                          {formatMoney(r.amount, state.accounts.find((account) => account.id === r.accountId)?.currency ?? currency)}
                        </td>
                        <td className="px-4 py-3">
                          <Switch
                            checked={r.active}
                            onCheckedChange={(checked) =>
                              updateRecurring(r.id, { active: checked })
                            }
                            aria-label={`${r.active ? "Deactivate" : "Activate"} ${r.description || r.category}`}
                          />
                        </td>
                        <td className="px-2 py-3">
                          <button
                            onClick={() => removeRecurring(r.id)}
                            className="rounded p-2 text-muted-foreground hover:bg-accent"
                            aria-label="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="debts" className="mt-6">
            <DebtManagement
              debts={state.debts ?? []}
              accounts={state.accounts.filter((account) => account.type !== "investment")}
              onPay={postDebtPayment}
              profile={state.profile}
              legacyDebt={state.profile.debt}
              onSetLegacyDebt={(amount) => setProfile({ debt: amount })}
              onAdd={addDebt}
              onUpdate={updateDebt}
              onRemove={removeDebt}
            />
          </TabsContent>
          <TabsContent value="forecast" className="mt-6">
            <FinancialPlanning state={state} />
          </TabsContent>
          <TabsContent value="import" className="mt-6">
            <ImportTransactions accounts={state.accounts} onImport={addTransaction} />
          </TabsContent>
        </Tabs>
      </AppShell>
    </>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-surface p-12 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function FinancialPlanning({ state }: { state: FinanceState }) {
  const [targetMonths, setTargetMonths] = useState("3");
  const forecast = computeCashFlowForecast(state, 3);
  const emergency = computeEmergencyFundCoverage(state, Number(targetMonths));
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-border bg-surface-elevated p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="font-display text-lg font-semibold">Emergency fund</h2><p className="text-xs text-muted-foreground">Coverage is calculated only from budgets you mark as essential.</p></div>
          <Select value={targetMonths} onValueChange={setTargetMonths}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="3">3 months</SelectItem><SelectItem value="6">6 months</SelectItem><SelectItem value="9">9 months</SelectItem><SelectItem value="12">12 months</SelectItem></SelectContent></Select>
        </div>
        {emergency.essentialMonthlySpend <= 0 ? <p className="mt-4 text-sm text-muted-foreground">No essential budgets are marked yet. Open Budgets and mark housing, food, transport, or other necessary expenses as essential.</p> : <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div><p className="text-xs text-muted-foreground">Essential monthly spend</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(emergency.essentialMonthlySpend, state.profile.currency)}</p></div>
          <div><p className="text-xs text-muted-foreground">Cash coverage</p><p className="mt-1 font-display text-xl font-semibold">{emergency.monthsCovered?.toFixed(1)} months</p></div>
          <div><p className="text-xs text-muted-foreground">Gap to {emergency.targetMonths}-month target</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(emergency.shortfall, state.profile.currency)}</p></div>
        </div>}
        {emergency.missingFxCurrencies.length > 0 && <p className="mt-3 text-xs text-coral">Cash coverage is partial until exchange rates are added for {emergency.missingFxCurrencies.join(", ")}.</p>}
      </section>
      <section className="rounded-2xl border border-border bg-surface-elevated p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-display text-lg font-semibold">Three-month cash-flow forecast</h2><p className="text-xs text-muted-foreground">Historical operating averages plus probability-weighted expected income.</p></div><div className="text-right"><p className="text-xs text-muted-foreground">Starting liquid cash</p><p className="font-display text-lg font-semibold num">{formatMoney(forecast.startingCash, state.profile.currency)}</p></div></div>
        {forecast.historyMonths === 0 ? <p className="mt-4 text-sm text-muted-foreground">There is not enough completed-month transaction history to estimate a baseline yet. Add and categorise income and expenses to activate the forecast.</p> : <div className="mt-4"><p className="mb-3 text-xs text-muted-foreground">Baseline uses {forecast.historyMonths} completed month(s): average income {formatMoney(forecast.averageMonthlyIncome, state.profile.currency)} and expenses {formatMoney(forecast.averageMonthlyExpenses, state.profile.currency)}.</p><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="text-muted-foreground"><tr><th className="py-2">Month</th><th className="py-2 text-right">Income</th><th className="py-2 text-right">Expenses</th><th className="py-2 text-right">Net</th><th className="py-2 text-right">Closing cash</th></tr></thead><tbody>{forecast.months.map((month) => <tr key={month.month} className="border-t border-border/60"><td className="py-3 font-medium">{month.month}{month.pipelineIncome > 0 && <span className="ml-1 text-[10px] text-sage">+pipeline</span>}</td><td className="py-3 text-right num">{formatMoney(month.projectedIncome, state.profile.currency)}</td><td className="py-3 text-right num">{formatMoney(month.projectedExpenses, state.profile.currency)}</td><td className={`py-3 text-right num ${month.projectedNet < 0 ? "text-coral" : "text-sage"}`}>{formatMoney(month.projectedNet, state.profile.currency)}</td><td className="py-3 text-right num">{formatMoney(month.closingCash, state.profile.currency)}</td></tr>)}</tbody></table></div></div>}
        {forecast.missingFxCurrencies.length > 0 && <p className="mt-3 text-xs text-coral">Forecast excludes transactions in {forecast.missingFxCurrencies.join(", ")} until exchange rates are added.</p>}
        <p className="mt-4 text-xs text-muted-foreground">This is a planning estimate, not a guarantee. It assumes recent operating income and expenses continue; pipeline income is weighted by its recorded probability. It does not model one-off events or future changes to recurring commitments.</p>
      </section>
    </div>
  );
}
function DebtManagement({ debts, accounts, onPay, profile, legacyDebt, onSetLegacyDebt, onAdd, onUpdate, onRemove }: {
  debts: Debt[];
  accounts: { id: string; name: string; currency: string; balance: number }[];
  onPay: (debtId: string, accountId: string, principalAmount: number, interestAmount: number, paymentId: string, paidAt?: string) => void;
  profile: Profile;
  legacyDebt: number;
  onSetLegacyDebt: (amount: number) => void;
  onAdd: (debt: Omit<Debt, "id" | "createdAt" | "updatedAt">) => void;
  onUpdate: (id: string, patch: Partial<Debt>) => void;
  onRemove: (id: string) => void;
}) {
  const [extraPayment, setExtraPayment] = useState("0");
  const [strategy, setStrategy] = useState<"snowball" | "avalanche">("avalanche");
  const [legacyInput, setLegacyInput] = useState(String(legacyDebt));
  useEffect(() => setLegacyInput(String(legacyDebt)), [legacyDebt]);
  const plan = calculateDebtPayoffPlan(debts, profile, parseAmount(extraPayment) || 0, strategy);
  const missingFx = new Set<string>(plan.missingFxCurrencies);
  const trackedDebt = debts.reduce((sum, debt) => {
    // A cleared debt contributes nothing and must not require an FX rate.
    if (debt.balance === 0) return sum;
    const amount = convertToBase(debt.balance, debt.currency, profile);
    if (amount === null) { missingFx.add(debt.currency); return sum; }
    return sum + amount;
  }, 0);
  const totalDebt = legacyDebt + trackedDebt;
  const unknownRateCount = debts.filter((debt) => debt.balance > 0 && debt.annualInterestRateKnown === false).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Debt overview</h2>
          <p className="text-xs text-muted-foreground">Track liabilities and compare repayment strategies.</p>
        </div>
        <AddDebtDialog defaultCurrency={profile.currency} onAdd={onAdd} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-surface-elevated p-4"><p className="text-xs text-muted-foreground">Total liabilities</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(totalDebt, profile.currency)}</p>{missingFx.size > 0 && <p className="mt-1 text-xs text-coral">Partial — missing {Array.from(missingFx).join(", ")}</p>}</div>
        <div className="rounded-xl bg-surface-elevated p-4"><p className="text-xs text-muted-foreground">Itemised debts</p><p className="mt-1 font-display text-xl font-semibold num">{debts.length}</p><p className="mt-1 text-xs text-muted-foreground">Tracked separately</p></div>
        <div className="rounded-xl bg-surface-elevated p-4"><p className="text-xs text-muted-foreground">Unitemised legacy debt</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(legacyDebt, profile.currency)}</p><p className="mt-1 text-xs text-muted-foreground">Included in net worth, not payoff projections</p></div>
      </div>
      <div className="rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1"><Label htmlFor="legacy-debt">Unitemised legacy debt ({profile.currency})</Label><p className="mt-1 text-xs text-muted-foreground">Included in net worth but excluded from payoff projections. Reduce this total when you add the same liabilities as individual debts to avoid double-counting.</p></div>
          <div className="flex items-center gap-2"><Input id="legacy-debt" className="w-36" type="number" min="0" value={legacyInput} onChange={(event) => setLegacyInput(event.target.value)} /><Button size="sm" variant="outline" disabled={!Number.isFinite(Number(legacyInput)) || Number(legacyInput) < 0 || Number(legacyInput) === legacyDebt} onClick={() => onSetLegacyDebt(Number(legacyInput))}>Update</Button></div>
        </div>
      </div>
      {debts.length === 0 ? (
        <EmptyState text="No individual debts tracked yet. Add a loan, credit card, or SACCO balance to model repayments." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {debts.map((debt) => (
            <div key={debt.id} className="rounded-xl border border-border bg-surface-elevated p-4">
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-semibold">{debt.name}</p><p className="text-xs text-muted-foreground">{debt.lender || debt.type.replace("_", " ")}</p></div>
                <div className="flex gap-1"><DebtPaymentDialog debt={debt} accounts={accounts.filter((account) => account.currency === debt.currency)} onPay={onPay} /><EditDebtDialog debt={debt} onSave={(patch) => onUpdate(debt.id, patch)} /><DeleteDebtDialog debt={debt} onDelete={() => onRemove(debt.id)} /></div>
              </div>
              <p className="mt-4 font-display text-xl font-semibold num">{formatMoney(debt.balance, debt.currency)}</p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{debt.annualInterestRateKnown === false ? "Rate not provided" : `${debt.annualInterestRate}% APR`}</span><span>Minimum {formatMoney(debt.minimumPayment, debt.currency)}/mo</span>{debt.dueDay ? <span>Due day {debt.dueDay}</span> : null}</div>
            </div>
          ))}
        </div>
      )}
      {unknownRateCount > 0 && <p className="rounded-lg border border-amber/30 bg-amber/5 p-3 text-xs text-muted-foreground">{unknownRateCount} debt rate(s) have not been confirmed. The payoff planner currently treats those rates as 0%, so its interest and payoff estimates may be understated.</p>}
      {debts.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface-elevated p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="font-display text-base font-semibold">Repayment planner</h3><p className="text-xs text-muted-foreground">Compare payoff order using the same monthly payment budget.</p></div>
            <div className="flex gap-1 rounded-lg bg-surface p-1">
              <button onClick={() => setStrategy("avalanche")} className={`rounded-md px-3 py-1.5 text-xs ${strategy === "avalanche" ? "bg-surface-elevated font-semibold shadow-sm" : "text-muted-foreground"}`}>Avalanche</button>
              <button onClick={() => setStrategy("snowball")} className={`rounded-md px-3 py-1.5 text-xs ${strategy === "snowball" ? "bg-surface-elevated font-semibold shadow-sm" : "text-muted-foreground"}`}>Snowball</button>
            </div>
          </div>
          <div className="mt-4 max-w-xs space-y-1.5"><Label htmlFor="debt-extra-payment">Extra monthly payment ({profile.currency})</Label><Input id="debt-extra-payment" type="number" min="0" value={extraPayment} onChange={(event) => setExtraPayment(event.target.value)} /></div>
          {plan.missingFxCurrencies.length > 0 ? <p className="mt-4 text-sm text-coral">Add exchange rates for {plan.missingFxCurrencies.join(", ")} before this plan can include every debt.</p> : plan.monthsToPayoff === null ? <p className="mt-4 text-sm text-coral">Current minimums and extra payment do not reduce the balances. Increase the payment or review the interest rates.</p> : <div className="mt-5 grid gap-3 sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Estimated payoff</p><p className="mt-1 font-display text-xl font-semibold">{plan.monthsToPayoff === 0 ? "Already clear" : `${plan.monthsToPayoff} months`}</p></div><div><p className="text-xs text-muted-foreground">Projected interest</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(plan.totalInterest, profile.currency)}</p></div><div><p className="text-xs text-muted-foreground">Total paid</p><p className="mt-1 font-display text-xl font-semibold num">{formatMoney(plan.totalPaid, profile.currency)}</p></div></div>}
          {plan.schedule.length > 0 && <div className="mt-5 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-muted-foreground"><tr><th className="py-2">Month</th><th className="py-2 text-right">Payment</th><th className="py-2 text-right">Interest</th><th className="py-2 text-right">Remaining</th></tr></thead><tbody>{plan.schedule.slice(0, 6).map((row) => <tr key={row.month} className="border-t border-border/60"><td className="py-2">{row.month}</td><td className="py-2 text-right num">{formatMoney(row.paid, profile.currency)}</td><td className="py-2 text-right num">{formatMoney(row.interest, profile.currency)}</td><td className="py-2 text-right num">{formatMoney(row.remaining, profile.currency)}</td></tr>)}</tbody></table></div>}
          <p className="mt-4 text-xs text-muted-foreground">Projection only. Record actual payments with Repay to debit cash, reduce principal, and expense only the interest portion. Repayments require a cash account in the debt's currency; interest and fees are entered separately.</p>
        </div>
      )}
    </div>
  );
}

function DebtPaymentDialog({ debt, accounts, onPay }: {
  debt: Debt;
  accounts: { id: string; name: string; currency: string; balance: number }[];
  onPay: (debtId: string, accountId: string, principalAmount: number, interestAmount: number, paymentId: string, paidAt?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [principal, setPrincipal] = useState("");
  const [interest, setInterest] = useState("0");
  const account = accounts.find((item) => item.id === accountId);
  const principalAmount = parseAmount(principal);
  const interestAmount = parseAmount(interest);
  const total = principalAmount + interestAmount;
  const valid = !!account && Number.isFinite(principalAmount) && principalAmount > 0 &&
    principalAmount <= debt.balance && Number.isFinite(interestAmount) && interestAmount >= 0 &&
    total <= account.balance;
  const submit = () => {
    if (!valid || !account) return;
    const paymentId = `${debt.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    onPay(debt.id, account.id, principalAmount, interestAmount, paymentId, new Date().toISOString());
    setPrincipal(""); setInterest("0"); setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline" disabled={debt.balance <= 0}>Repay</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Record repayment — {debt.name}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">Choose an account in {debt.currency}. Principal reduces the debt; interest is recorded as an expense.</p>
        {accounts.length === 0 ? <p className="text-sm text-coral">No cash account in {debt.currency}. Add or use an account in the same currency to record this payment.</p> : <>
          <div className="space-y-1.5"><Label>Pay from</Label><Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{accounts.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} · {formatMoney(item.balance, item.currency)}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label>Principal ({debt.currency})</Label><Input type="number" min="0.01" step="any" value={principal} onChange={(event) => setPrincipal(event.target.value)} /></div>
          <div className="space-y-1.5"><Label>Interest / fees ({debt.currency})</Label><Input type="number" min="0" step="any" value={interest} onChange={(event) => setInterest(event.target.value)} /></div>
          <div className="rounded-lg bg-surface p-3 text-sm"><div className="flex justify-between"><span>Total cash outflow</span><strong>{formatMoney(Number.isFinite(total) ? total : 0, debt.currency)}</strong></div><div className="mt-1 flex justify-between text-muted-foreground"><span>Remaining principal</span><span>{formatMoney(Math.max(0, debt.balance - (Number.isFinite(principalAmount) ? principalAmount : 0)), debt.currency)}</span></div></div>
          <Button onClick={submit} disabled={!valid} className="w-full">Post repayment</Button>
        </>}
      </DialogContent>
    </Dialog>
  );
}

function AddDebtDialog({ defaultCurrency, onAdd }: {
  defaultCurrency: string;
  onAdd: (debt: Omit<Debt, "id" | "createdAt" | "updatedAt">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [lender, setLender] = useState("");
  const [type, setType] = useState<Debt["type"]>("loan");
  const [balance, setBalance] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [rate, setRate] = useState("");
  const [minimum, setMinimum] = useState("");
  const [dueDay, setDueDay] = useState("");
  const submit = () => {
    const parsedBalance = parseAmount(balance);
    const parsedRate = Number(rate);
    const parsedMinimum = parseAmount(minimum);
    if (!name.trim() || !Number.isFinite(parsedBalance) || parsedBalance <= 0 || !Number.isFinite(parsedRate) || parsedRate < 0 || !Number.isFinite(parsedMinimum) || parsedMinimum < 0) return;
    const parsedDueDay = dueDay ? Number(dueDay) : undefined;
    if (parsedDueDay !== undefined && (!Number.isFinite(parsedDueDay) || parsedDueDay < 1 || parsedDueDay > 31)) return;
    onAdd({ name: name.trim(), lender: lender.trim() || undefined, type, balance: parsedBalance, currency: currency.trim() || defaultCurrency, annualInterestRate: parsedRate, minimumPayment: parsedMinimum, dueDay: parsedDueDay });
    setName(""); setLender(""); setBalance(""); setRate(""); setMinimum(""); setDueDay(""); setCurrency(defaultCurrency); setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><Plus className="mr-2 h-4 w-4" /> Add debt</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a debt</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="debt-name">Name</Label><Input id="debt-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Personal loan" /></div>
          <div className="space-y-1.5"><Label htmlFor="debt-lender">Lender (optional)</Label><Input id="debt-lender" value={lender} onChange={(event) => setLender(event.target.value)} placeholder="Bank or SACCO" /></div>
          <div className="space-y-1.5"><Label>Type</Label><Select value={type} onValueChange={(value) => setType(value as Debt["type"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="loan">Loan</SelectItem><SelectItem value="credit_card">Credit card</SelectItem><SelectItem value="sacco">SACCO</SelectItem><SelectItem value="other">Other</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><Label htmlFor="debt-currency">Currency</Label><Input id="debt-currency" value={currency} onChange={(event) => setCurrency(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="debt-balance">Outstanding balance</Label><Input id="debt-balance" type="number" min="0" value={balance} onChange={(event) => setBalance(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="debt-rate">Annual interest rate (%)</Label><Input id="debt-rate" type="number" min="0" step="any" value={rate} onChange={(event) => setRate(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="debt-minimum">Minimum monthly payment</Label><Input id="debt-minimum" type="number" min="0" value={minimum} onChange={(event) => setMinimum(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="debt-due-day">Due day (optional)</Label><Input id="debt-due-day" type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></div>
        </div>
        <Button onClick={submit} disabled={!name.trim() || !isValidAmount(balance) || Number(rate) < 0 || !Number.isFinite(parseAmount(minimum)) || parseAmount(minimum) < 0} className="mt-4 w-full">Save debt</Button>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDebtDialog({ debt, onDelete }: { debt: Debt; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><button className="rounded-lg p-2 text-muted-foreground hover:bg-accent" aria-label="Delete debt"><Trash2 className="h-4 w-4" /></button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete {debt.name}?</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">This removes the debt record from MoreLifeOS and changes your tracked liabilities. It does not affect your lender or bank account.</p>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button variant="destructive" onClick={() => { onDelete(); setOpen(false); }}>Delete debt</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function EditDebtDialog({ debt, onSave }: { debt: Debt; onSave: (patch: Partial<Debt>) => void }) {
  const [open, setOpen] = useState(false);
  const [balance, setBalance] = useState(String(debt.balance));
  const [rate, setRate] = useState(String(debt.annualInterestRate));
  const [minimum, setMinimum] = useState(String(debt.minimumPayment));
  const openWithReset = (next: boolean) => { if (next) { setBalance(String(debt.balance)); setRate(String(debt.annualInterestRate)); setMinimum(String(debt.minimumPayment)); } setOpen(next); };
  const submit = () => {
    const parsedBalance = Number(balance);
    const parsedRate = Number(rate);
    const parsedMinimum = Number(minimum);
    if (!Number.isFinite(parsedBalance) || parsedBalance < 0 || !Number.isFinite(parsedRate) || parsedRate < 0 || !Number.isFinite(parsedMinimum) || parsedMinimum < 0) return;
    onSave({ balance: parsedBalance, annualInterestRate: parsedRate, annualInterestRateKnown: true, minimumPayment: parsedMinimum });
    setOpen(false);
  };
  return <Dialog open={open} onOpenChange={openWithReset}><DialogTrigger asChild><button className="rounded-lg p-2 text-muted-foreground hover:bg-accent" aria-label="Edit debt"><Pencil className="h-4 w-4" /></button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Update {debt.name}</DialogTitle></DialogHeader><div className="space-y-3"><div className="space-y-1.5"><Label htmlFor={"debt-edit-balance-" + debt.id}>Outstanding balance ({debt.currency})</Label><Input id={"debt-edit-balance-" + debt.id} type="number" min="0" value={balance} onChange={(event) => setBalance(event.target.value)} /></div><div className="space-y-1.5"><Label htmlFor={"debt-edit-rate-" + debt.id}>Annual interest rate (%)</Label><Input id={"debt-edit-rate-" + debt.id} type="number" min="0" step="any" value={rate} onChange={(event) => setRate(event.target.value)} /></div><div className="space-y-1.5"><Label htmlFor={"debt-edit-minimum-" + debt.id}>Minimum monthly payment</Label><Input id={"debt-edit-minimum-" + debt.id} type="number" min="0" value={minimum} onChange={(event) => setMinimum(event.target.value)} /></div></div><Button onClick={submit} className="mt-4 w-full">Save changes</Button></DialogContent></Dialog>;
}
function ExchangeRatesDialog({
  baseCurrency, currencies, value, onSave,
}: {
  baseCurrency: string;
  currencies: string[];
  value?: ExchangeRateSet;
  onSave: (rates: ExchangeRateSet) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const currentRates = value?.baseCurrency === baseCurrency ? value.rates : {};
  const openWithReset = (next: boolean) => {
    if (next) setDraft(Object.fromEntries(currencies.map((code) => [code, currentRates[code] ? String(currentRates[code]) : ""])));
    setOpen(next);
  };
  const canSave = currencies.every((code) => Number.isFinite(Number(draft[code])) && Number(draft[code]) > 0);
  const save = () => {
    if (!canSave) return;
    const rates: Record<string, number> = { [baseCurrency]: 1 };
    for (const code of currencies) {
      const rate = Number(draft[code]);
      if (!Number.isFinite(rate) || rate <= 0) return;
      rates[code] = rate;
    }
    onSave({ baseCurrency, rates, updatedAt: new Date().toISOString() });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={openWithReset}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Manage exchange rates</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Exchange rates</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Enter how many {baseCurrency} one unit of each foreign currency is worth. These are manual estimates, not live market quotes.</p>
          {currencies.map((code) => (
            <div key={code} className="grid grid-cols-[1fr_1.4fr] items-center gap-3">
              <Label htmlFor={"fx-" + code}>1 {code} =</Label>
              <div className="flex items-center gap-2">
                <Input id={"fx-" + code} type="number" min="0.000001" step="any" value={draft[code] ?? ""} onChange={(event) => setDraft((current) => ({ ...current, [code]: event.target.value }))} placeholder={baseCurrency} />
                <span className="shrink-0 text-xs text-muted-foreground">{baseCurrency}</span>
              </div>
            </div>
          ))}
          <Button onClick={save} disabled={!canSave} className="w-full">Save rates</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddAccountDialog({
  onAdd,
  defaultCurrency,
}: {
  onAdd: (a: { name: string; type: AccountType; balance: number; currency: string }) => void;
  defaultCurrency: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("bank");
  const [currency, setCurrency] = useState(defaultCurrency);
  const submit = () => {
    if (!name.trim()) return;
    onAdd({ name: name.trim(), type, balance: 0, currency: currency.trim() || defaultCurrency });
    setName("");
    setType("bank");
    setCurrency(defaultCurrency);
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
          <Plus className="mr-2 h-4 w-4" /> New account
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add account</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="add-acct-name">Name</Label>
            <Input
              id="add-acct-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Salary account"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-acct-currency">Currency code</Label>
            <Input id="add-acct-currency" value={currency} onChange={(event) => setCurrency(event.target.value)} placeholder="KSh, USD, EUR" />
            <p className="text-xs text-muted-foreground">Use a consistent code such as KSh, USD or EUR.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-acct-type">Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as AccountType)}>
              <SelectTrigger id="add-acct-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bank">Bank</SelectItem>
                <SelectItem value="mobile">Mobile money</SelectItem>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="investment">Investment</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button
            onClick={submit}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Add account
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditAccountDialog({
  account,
  currencyLocked = false,
  onSave,
}: {
  account: { id: string; name: string; type: AccountType; balance: number; currency: string };
  currencyLocked?: boolean;
  onSave: (patch: { name: string; type: AccountType; balance: number; currency: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(account.name);
  const [type, setType] = useState<AccountType>(account.type);
  const [balance, setBalance] = useState(String(account.balance));
  const [currency, setCurrency] = useState(account.currency);
  const uid = useId();

  const openWithReset = (next: boolean) => {
    if (next) {
      setName(account.name);
      setType(account.type);
      setBalance(String(account.balance));
      setCurrency(account.currency);
    }
    setOpen(next);
  };

  const submit = () => {
    if (!name.trim()) return;
    onSave({ name: name.trim(), type, balance: parseAmount(balance) || 0, currency: currency.trim() || account.currency });
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={openWithReset}>
      <DialogTrigger asChild>
        <button
          className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
          aria-label="Edit account"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit account</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-name`}>Name</Label>
            <Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-type`}>Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as AccountType)}>
              <SelectTrigger id={`${uid}-type`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bank">Bank</SelectItem>
                <SelectItem value="mobile">Mobile money</SelectItem>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="investment">Investment</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={uid + "-currency"}>Currency code</Label>
            <Input id={uid + "-currency"} value={currency} onChange={(event) => setCurrency(event.target.value)} disabled={currencyLocked} />
            {currencyLocked && <p className="text-xs text-muted-foreground">Currency is locked after transactions exist to protect historical values. Create a new account if the currency needs to change.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-balance`}>Balance</Label>
            <Input
              id={`${uid}-balance`}
              inputMode="numeric"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Adjusting this directly changes the balance without creating a transaction.
            </p>
          </div>
          <Button
            onClick={submit}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Save changes
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddTxDialog({
  accounts,
  incomeSources,
  profile,
  onAdd,
}: {
  accounts: { id: string; name: string; type: AccountType; currency: string }[];
  incomeSources: { id: string; name: string }[];
  profile: Profile;
  onAdd: (t: {
    type: TxType;
    amount: number;
    category: string;
    accountId: string;
    toAccountId?: string;
    toAmount?: number;
    date: string;
    description?: string;
    sourceId?: string;
  }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<TxType>("expense");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Food");
  const [accountId, setAccountId] = useState(accounts[0]?.id || "");
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id || "");
  const [toAmount, setToAmount] = useState("");
  const investmentAccounts = accounts.filter((a) => a.type === "investment");
  const [toInvestmentAccountId, setToInvestmentAccountId] = useState(
    investmentAccounts[0]?.id || "",
  );
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState<string>("none");
  const [sourceTouched, setSourceTouched] = useState(false);

  const sourceAccount = accounts.find((account) => account.id === accountId);
  const destinationId = type === "transfer" ? toAccountId : type === "investment" ? toInvestmentAccountId : undefined;
  const destinationAccount = accounts.find((account) => account.id === destinationId);
  const differentCurrencies = Boolean(sourceAccount && destinationAccount && sourceAccount.currency !== destinationAccount.currency);
  const suggestedToAmount = differentCurrencies && isValidAmount(amount) && sourceAccount && destinationAccount
    ? convertBetweenCurrencies(parseAmount(amount), sourceAccount.currency, destinationAccount.currency, profile)
    : null;
  const needsManualToAmount = differentCurrencies && suggestedToAmount === null && !isValidAmount(toAmount);

  const disabled =
    !accountId ||
    !amount ||
    !isValidAmount(amount) ||
    (type === "investment" && (!toInvestmentAccountId || toInvestmentAccountId === accountId)) ||
    (type === "transfer" && (!toAccountId || toAccountId === accountId)) ||
    needsManualToAmount;

  const submit = () => {
    if (disabled) return;
    onAdd({
      type,
      amount: parseAmount(amount),
      category: type === "income" ? "Income" : type === "investment" ? "Investment" : category,
      accountId,
      toAccountId: destinationId,
      toAmount: differentCurrencies ? (isValidAmount(toAmount) ? parseAmount(toAmount) : suggestedToAmount ?? undefined) : undefined,
      date: new Date(date).toISOString(),
      description: description.trim() || undefined,
      sourceId: type === "income" && sourceId !== "none" ? sourceId : undefined,
    });
    setAmount("");
    setToAmount("");
    setDescription("");
    setSourceId("none");
    setSourceTouched(false);
    setOpen(false);
  };

  // If the person picks an income account whose name matches an income
  // source they've already set up (e.g. account "Salary" ↔ source
  // "Salary"), default the link instead of leaving it as "None" — this is
  // the connection that's easy to miss, and missing it is why money added
  // here doesn't show up against that source on the Income tab.
  const autoMatchSource = (currentAccountId: string) => {
    if (sourceTouched) return;
    const acct = accounts.find((a) => a.id === currentAccountId);
    if (!acct) return;
    const match = incomeSources.find(
      (s) => s.name.trim().toLowerCase() === acct.name.trim().toLowerCase(),
    );
    setSourceId(match ? match.id : "none");
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          disabled={accounts.length === 0}
          className="bg-gold text-gold-foreground hover:bg-gold/90"
        >
          <Plus className="mr-2 h-4 w-4" /> Record transaction
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New transaction</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Transaction type">
            {(["income", "expense", "transfer", "investment"] as TxType[]).map((t) => (
              <button
                key={t}
                onClick={() => {
                  setType(t);
                  setToAmount("");
                  if (t === "income") autoMatchSource(accountId);
                }}
                aria-pressed={type === t}
                className={`rounded-lg border px-2 py-2 text-xs capitalize transition-colors ${
                  type === t
                    ? "border-ocean bg-primary text-primary-foreground"
                    : "border-border hover:border-ocean/40"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="tx-amount">Amount ({sourceAccount?.currency ?? profile.currency})</Label>
              <Input
                id="tx-amount"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tx-date">Date</Label>
              <Input
                id="tx-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tx-account">
              {type === "transfer" || type === "investment" ? "From account" : "Account"}
            </Label>
            <Select
              value={accountId}
              onValueChange={(v) => {
                setAccountId(v);
                setToAmount("");
                if (type === "income") autoMatchSource(v);
              }}
            >
              <SelectTrigger id="tx-account">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {type === "income" && incomeSources.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-source">Income source</Label>
              <Select
                value={sourceId}
                onValueChange={(v) => {
                  setSourceTouched(true);
                  setSourceId(v);
                }}
              >
                <SelectTrigger id="tx-source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {incomeSources.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sourceId === "none" && (
                <p className="text-xs text-muted-foreground">
                  Not linked to a source — it'll count toward Monthly Income but won't show on
                  that source's card on the Income tab.
                </p>
              )}
            </div>
          )}
          {type === "transfer" && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-to-account">To account</Label>
              <Select value={toAccountId} onValueChange={(value) => { setToAccountId(value); setToAmount(""); }}>
                <SelectTrigger id="tx-to-account">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accounts
                    .filter((a) => a.id !== accountId)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {type === "investment" && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-to-investment">To investment account</Label>
              {investmentAccounts.length > 0 ? (
                <Select value={toInvestmentAccountId} onValueChange={(value) => { setToInvestmentAccountId(value); setToAmount(""); }}>
                  <SelectTrigger id="tx-to-investment">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {investmentAccounts
                      .filter((a) => a.id !== accountId)
                      .map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No investment accounts yet — add one on the Investments tab first, then it'll
                  show up here as a destination.
                </p>
              )}
            </div>
          )}
          {differentCurrencies && destinationAccount && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-to-amount">Amount received ({destinationAccount.currency})</Label>
              <Input id="tx-to-amount" type="number" min="0.01" step="any" value={toAmount} onChange={(event) => setToAmount(event.target.value)} placeholder={suggestedToAmount === null ? "Enter received amount" : suggestedToAmount.toFixed(2)} />
              <p className="text-xs text-muted-foreground">{suggestedToAmount === null ? "No saved rate is available. Enter the actual amount received to record this transfer." : "Suggested using your saved rate. Adjust to the actual amount received if the provider used a different rate."}</p>
            </div>
          )}          {type !== "income" && type !== "transfer" && type !== "investment" && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-category">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="tx-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="tx-note">Note (optional)</Label>
            <Input
              id="tx-note"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <Button
            onClick={submit}
            disabled={disabled}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Save transaction
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditTransactionDialog({
  transaction,
  accounts,
  profile,
  onSave,
}: {
  transaction: Transaction;
  accounts: { id: string; currency: string }[];
  profile: Profile;
  onSave: (patch: Partial<Omit<Transaction, "id">>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<TxType>(transaction.type);
  const [amount, setAmount] = useState(String(transaction.amount));
  const [toAmount, setToAmount] = useState(String(transaction.toAmount ?? transaction.amount));
  const [category, setCategory] = useState(String(transaction.category));
  const [date, setDate] = useState(transaction.date.slice(0, 10));
  const [description, setDescription] = useState(transaction.description || "");
  const uid = useId();

  const openWithReset = (next: boolean) => {
    if (next) {
      setType(transaction.type);
      setAmount(String(transaction.amount));
      setToAmount(String(transaction.toAmount ?? transaction.amount));
      setCategory(String(transaction.category));
      setDate(transaction.date.slice(0, 10));
      setDescription(transaction.description || "");
    }
    setOpen(next);
  };

  const sourceAccount = accounts.find((account) => account.id === transaction.accountId);
  const destinationAccount = accounts.find((account) => account.id === transaction.toAccountId);
  const differentCurrencies = Boolean(sourceAccount && destinationAccount && sourceAccount.currency !== destinationAccount.currency);
  const submit = () => {
    if (!isValidAmount(amount) || (differentCurrencies && !isValidAmount(toAmount))) return;
    onSave({
      type,
      amount: parseAmount(amount),
      toAmount: differentCurrencies ? parseAmount(toAmount) : undefined,
      category: type === "income" ? "Income" : category,
      date: new Date(date).toISOString(),
      description: description.trim() || undefined,
    });
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={openWithReset}>
      <DialogTrigger asChild>
        <button
          className="rounded p-2 text-muted-foreground hover:bg-accent"
          aria-label="Edit transaction"
          disabled={!!transaction.debtPayment}
          title={transaction.debtPayment ? "Edit or reverse this repayment by deleting it and recording the corrected payment." : undefined}
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit transaction</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {transaction.type !== "transfer" && transaction.type !== "investment" && (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Transaction type">
              {(["income", "expense"] as TxType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setType(t)}
                  aria-pressed={type === t}
                  className={`rounded-lg border px-2 py-2 text-xs capitalize transition-colors ${
                    type === t
                      ? "border-ocean bg-primary text-primary-foreground"
                      : "border-border hover:border-ocean/40"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-amount`}>Amount ({sourceAccount?.currency ?? profile.currency})</Label>
              <Input
                id={`${uid}-amount`}
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-date`}>Date</Label>
              <Input
                id={`${uid}-date`}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          {differentCurrencies && destinationAccount && (
            <div className="space-y-1.5">
              <Label htmlFor={uid + "-to-amount"}>Amount received ({destinationAccount.currency})</Label>
              <Input id={uid + "-to-amount"} type="number" min="0.01" step="any" value={toAmount} onChange={(event) => setToAmount(event.target.value)} />
            </div>
          )}
          {type !== "income" && type !== "transfer" && (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-category`}>Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id={`${uid}-category`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-note`}>Note (optional)</Label>
            <Input
              id={`${uid}-note`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {(transaction.type === "transfer" || transaction.type === "investment") && (
            <p className="text-xs text-muted-foreground">
              {transaction.type === "transfer" ? "Transfers" : "Investment contributions"} keep
              their type and accounts fixed here — delete and re-add if you need to change which
              accounts were involved.
            </p>
          )}
          <Button
            onClick={submit}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Save changes
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddBudgetDialog({
  existing,
  onAdd,
}: {
  existing: string[];
  onAdd: (b: Omit<Budget, "id">) => void;
}) {
  const available = categories.filter((c) => c !== "Income" && !existing.includes(c));
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(available[0] || "Food");
  const [limit, setLimit] = useState("");
  const [essential, setEssential] = useState(false);

  const submit = () => {
    if (!isValidAmount(limit)) return;
    onAdd({ category, monthlyLimit: parseAmount(limit), essential });
    setLimit("");
    setEssential(false);
    setOpen(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setCategory(available[0] || "Food");
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          disabled={available.length === 0}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="mr-2 h-4 w-4" /> New budget
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set a category budget</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="budget-category">Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="budget-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {available.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div><Label htmlFor="budget-essential">Essential expense</Label><p className="text-xs text-muted-foreground">Include this budget in emergency-fund coverage.</p></div>
            <Switch id="budget-essential" checked={essential} onCheckedChange={setEssential} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="budget-limit">Monthly limit</Label>
            <Input
              id="budget-limit"
              inputMode="numeric"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </div>
          <Button
            onClick={submit}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Save budget
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function nextOccurrence(frequency: RecurrenceFrequency, anchor: number): string {
  const now = new Date();
  if (frequency === "weekly") {
    const d = new Date(now);
    const diff = (anchor - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + (diff === 0 ? 7 : diff));
    d.setHours(9, 0, 0, 0);
    return d.toISOString();
  }
  const day = Math.min(anchor, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
  let d = new Date(now.getFullYear(), now.getMonth(), day, 9, 0, 0);
  if (d.getTime() <= now.getTime()) {
    const nextMonthDay = Math.min(
      anchor,
      new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate(),
    );
    d = new Date(now.getFullYear(), now.getMonth() + 1, nextMonthDay, 9, 0, 0);
  }
  return d.toISOString();
}

function AddRecurringDialog({
  accounts,
  onAdd,
}: {
  accounts: { id: string; name: string; currency: string }[];
  onAdd: (r: Omit<RecurringTransaction, "id" | "createdAt">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<TxType>("expense");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Housing");
  const [accountId, setAccountId] = useState(accounts[0]?.id || "");
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>("monthly");
  const [anchor, setAnchor] = useState("1");
  const [description, setDescription] = useState("");

  const disabled = !accountId || !isValidAmount(amount);

  const submit = () => {
    if (disabled) return;
    const anchorNum = Number(anchor) || 1;
    onAdd({
      type,
      amount: Number(amount),
      category: type === "income" ? "Income" : category,
      accountId,
      frequency,
      anchor: anchorNum,
      nextDate: nextOccurrence(frequency, anchorNum),
      active: true,
      description: description.trim() || undefined,
    });
    setAmount("");
    setDescription("");
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          disabled={accounts.length === 0}
          className="bg-gold text-gold-foreground hover:bg-gold/90"
        >
          <Plus className="mr-2 h-4 w-4" /> New recurring
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New recurring transaction</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Transaction type">
            {(["income", "expense"] as TxType[]).map((t) => (
              <button
                key={t}
                onClick={() => setType(t)}
                aria-pressed={type === t}
                className={`rounded-lg border px-2 py-2 text-xs capitalize transition-colors ${
                  type === t
                    ? "border-ocean bg-primary text-primary-foreground"
                    : "border-border hover:border-ocean/40"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="rec-amount">Amount ({selectedAccount?.currency ?? "account currency"})</Label>
              <Input
                id="rec-amount"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-frequency">Frequency</Label>
              <Select
                value={frequency}
                onValueChange={(v) => setFrequency(v as RecurrenceFrequency)}
              >
                <SelectTrigger id="rec-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-anchor">
              {frequency === "monthly" ? "Day of month (1-31)" : "Day of week (0=Sun-6=Sat)"}
            </Label>
            <Input
              id="rec-anchor"
              inputMode="numeric"
              value={anchor}
              onChange={(e) => setAnchor(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-account">Account</Label>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="rec-account">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {type !== "income" && (
            <div className="space-y-1.5">
              <Label htmlFor="rec-category">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="rec-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="rec-label">Label (e.g. "Rent", "Salary")</Label>
            <Input
              id="rec-label"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <Button
            onClick={submit}
            disabled={disabled}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
          >
            Save recurring transaction
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
