import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader, SectionTitle } from "@/components/finance-cards";
import { useFinance } from "@/lib/finance-store";
import { usePersonalOS } from "@/lib/personal-os-store";
import { formatSystemDate } from "@/lib/finance-utils";
import type { InboxItem, InboxItemType } from "@/lib/finance-types";
import { CaptureBar, inboxTypeMeta } from "@/components/CaptureBar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Archive, Trash2, Inbox as InboxIcon, ArrowRight } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Account, Goal, GoalCategory, IncomeOpportunity, Transaction } from "@/lib/finance-types";
import type { PlanTask } from "@/lib/personal-os-types";
import { getDateKey } from "@/lib/execution";

export const Route = createFileRoute("/inbox")({
  head: () => ({
    meta: [
      { title: "Inbox | MoreLifeOS" },
      { name: "description", content: "Capture anything instantly, sort it out later." },
    ],
  }),
  component: InboxPage,
});

function InboxPage() {
  const { state, addInboxItem, updateInboxItem, archiveInboxItem, removeInboxItem, convertInboxItemToTask, convertInboxItemToGoal, convertInboxItemToExpense, convertInboxItemToTransaction, convertInboxItemToOpportunity } = useFinance();
  const { data: personalData } = usePersonalOS();
  const timezone = personalData.calendar.timezone || "Africa/Nairobi";
  const newItems = state.inbox.filter((i) => i.status === "new");
  const archivedItems = state.inbox.filter((i) => i.status === "archived");

  return (
    <AppShell>
      <SectionHeader title="Inbox" description="Capture it now, decide where it belongs later." />

      <CaptureBar onCapture={(content, type) => addInboxItem({ content, type })} />

      <div className="mt-8">
        <SectionTitle eyebrow={`${newItems.length} waiting`} title="To sort" />
        {newItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface p-12 text-center">
            <InboxIcon className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">
              Nothing waiting — capture a thought above whenever one comes up.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {newItems.map((item) => (
              <InboxRow
                key={item.id}
                item={item}
                timezone={timezone}
                onRetype={(type) => updateInboxItem(item.id, { type })}
                onArchive={() => archiveInboxItem(item.id)}
                onRemove={() => removeInboxItem(item.id)}
                accounts={state.accounts}
                currency={state.profile.currency}
                goals={state.goals}
                onConvertTask={(task) => convertInboxItemToTask(item.id, task)}
                onConvertGoal={(goal) => convertInboxItemToGoal(item.id, goal)}
                onConvertExpense={(transaction) => convertInboxItemToExpense(item.id, transaction)}
                onConvertTransaction={(transaction) => convertInboxItemToTransaction(item.id, transaction)}
                onConvertOpportunity={(opportunity) => convertInboxItemToOpportunity(item.id, opportunity)}
              />
            ))}
          </div>
        )}
      </div>

      {archivedItems.length > 0 && (
        <div className="mt-10">
          <SectionTitle eyebrow={`${archivedItems.length} handled`} title="Archived" />
          <div className="space-y-2 opacity-70">
            {archivedItems.map((item) => (
              <InboxRow
                key={item.id}
                item={item}
                archived
                timezone={timezone}
                onRetype={(type) => updateInboxItem(item.id, { type })}
                onArchive={() => {}}
                onRemove={() => removeInboxItem(item.id)}
                accounts={state.accounts}
                currency={state.profile.currency}
                goals={state.goals}
              />
            ))}
          </div>
        </div>
      )}
    </AppShell>
  );
}

function ConvertTaskDialog({ item, goals, onConvert }: { item: InboxItem; goals: Goal[]; onConvert: (task: Omit<PlanTask, "id">) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(item.content);
  const [dueDate, setDueDate] = useState(getDateKey());
  const [priority, setPriority] = useState<PlanTask["priority"]>("Normal");
  const [goalId, setGoalId] = useState("");
  const submit = () => {
    if (!title.trim() || !dueDate) return;
    onConvert({ title: title.trim(), dueDate, priority, done: false, status: "open", description: item.content, goalId: goalId || undefined });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => { setTitle(item.content); setDueDate(getDateKey()); setOpen(true); }}>{item.type === "reminder" ? "Schedule as task" : "Create task"}</Button>
      <DialogContent>
        <DialogHeader><DialogTitle>{item.type === "reminder" ? "Schedule this reminder" : "Convert capture to a Plan task"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor={"capture-task-title-" + item.id}>Task title</Label><Input id={"capture-task-title-" + item.id} value={title} onChange={(event) => setTitle(event.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor={"capture-task-date-" + item.id}>Due date</Label><Input id={"capture-task-date-" + item.id} type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></div>
            <div className="space-y-1.5"><Label>Priority</Label><Select value={priority} onValueChange={(value) => setPriority(value as PlanTask["priority"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Low">Low</SelectItem><SelectItem value="Normal">Normal</SelectItem><SelectItem value="High">High</SelectItem></SelectContent></Select></div>
          </div>
          {goals.filter((goal) => goal.status !== "Archived" && goal.status !== "Completed").length > 0 && <div className="space-y-1.5"><Label>Related goal (optional)</Label><Select value={goalId || "none"} onValueChange={(value) => setGoalId(value === "none" ? "" : value)}><SelectTrigger><SelectValue placeholder="No goal linked" /></SelectTrigger><SelectContent><SelectItem value="none">No goal linked</SelectItem>{goals.filter((goal) => goal.status !== "Archived" && goal.status !== "Completed").map((goal) => <SelectItem key={goal.id} value={goal.id}>{goal.name}</SelectItem>)}</SelectContent></Select></div>}
          {item.type === "reminder" && <p className="text-xs text-muted-foreground">This creates a dated task in Plan. It does not send a push notification.</p>}
          <p className="text-xs text-muted-foreground">The original capture is preserved in the archived inbox with a link to this task.</p>
          <Button className="w-full" onClick={submit} disabled={!title.trim() || !dueDate}>Create task</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ConvertGoalDialog({ item, currency, onConvert }: { item: InboxItem; currency: string; onConvert: (goal: Omit<Goal, "id" | "createdAt">) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(item.content);
  const [kind, setKind] = useState<"personal" | "financial">("personal");
  const [category, setCategory] = useState<GoalCategory>("Personal");
  const [target, setTarget] = useState("");
  const [deadline, setDeadline] = useState("");
  const submit = () => {
    if (!name.trim() || (kind === "financial" && !(Number(target) > 0))) return;
    onConvert({ name: name.trim(), kind, category: kind === "financial" ? "Financial" : category, description: item.content, target: kind === "financial" ? Number(target) : 0, saved: 0, deadline, status: "Not started", progress: 0 });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => { setName(item.content); setOpen(true); }}>Create goal</Button>
      <DialogContent>
        <DialogHeader><DialogTitle>Convert capture to a personal goal</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor={"capture-goal-name-" + item.id}>Goal name</Label><Input id={"capture-goal-name-" + item.id} value={name} onChange={(event) => setName(event.target.value)} /></div>
          <div className="space-y-1.5"><Label>Goal type</Label><Select value={kind} onValueChange={(value) => setKind(value as "personal" | "financial")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="personal">Personal goal</SelectItem><SelectItem value="financial">Financial goal</SelectItem></SelectContent></Select></div>
          <div className="grid grid-cols-2 gap-3">
            {kind === "personal" ? <div className="space-y-1.5"><Label>Category</Label><Select value={category} onValueChange={(value) => setCategory(value as GoalCategory)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Personal">Personal</SelectItem><SelectItem value="Career">Career</SelectItem><SelectItem value="Health">Health</SelectItem><SelectItem value="Learning">Learning</SelectItem><SelectItem value="Business">Business</SelectItem><SelectItem value="Custom">Custom</SelectItem></SelectContent></Select></div> : <div className="space-y-1.5"><Label htmlFor={"capture-goal-target-" + item.id}>Target ({currency})</Label><Input id={"capture-goal-target-" + item.id} type="number" min="1" step="any" value={target} onChange={(event) => setTarget(event.target.value)} /></div>}
            <div className="space-y-1.5"><Label htmlFor={"capture-goal-date-" + item.id}>Target date (optional)</Label><Input id={"capture-goal-date-" + item.id} type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></div>
          </div>
          <Button className="w-full" onClick={submit} disabled={!name.trim() || (kind === "financial" && !(Number(target) > 0))}>Create goal</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ConvertOpportunityDialog({ item, onConvert }: {
  item: InboxItem;
  onConvert: (opportunity: Omit<IncomeOpportunity, "id" | "createdAt">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState(item.content);
  const [amount, setAmount] = useState("");
  const [expectedDate, setExpectedDate] = useState(getDateKey());
  const submit = () => {
    if (!client.trim() || (amount.trim() && (!Number.isFinite(Number(amount)) || Number(amount) < 0)) || !expectedDate) return;
    onConvert({
      client: client.trim(),
      amount: amount.trim() ? Number(amount) : 0,
      expectedDate,
      status: "idea",
      probability: 25,
      notes: item.content,
    });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => { setClient(item.content); setAmount(""); setExpectedDate(getDateKey()); setOpen(true); }}>Create opportunity</Button>
      <DialogContent>
        <DialogHeader><DialogTitle>Convert idea to an income opportunity</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor={"capture-opportunity-client-" + item.id}>Client or opportunity</Label><Input id={"capture-opportunity-client-" + item.id} value={client} onChange={(event) => setClient(event.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor={"capture-opportunity-amount-" + item.id}>Estimated value (optional)</Label><Input id={"capture-opportunity-amount-" + item.id} type="number" min="0" step="any" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={"capture-opportunity-date-" + item.id}>Expected date</Label><Input id={"capture-opportunity-date-" + item.id} type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Saved as an idea with a 25% probability. You can update its stage and estimate in Income.</p>
          <Button className="w-full" onClick={submit} disabled={!client.trim() || !expectedDate}>Create opportunity</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ConvertExpenseDialog({ item, accounts, currency, transactionType, onConvert }: {
  item: InboxItem;
  accounts: Account[];
  currency: string;
  transactionType: "expense" | "investment";
  onConvert: (transaction: Omit<Transaction, "id">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts.find((account) => account.type !== "investment")?.id ?? accounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(accounts.find((account) => account.type === "investment")?.id ?? "");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Other");
  const [date, setDate] = useState(getDateKey());
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const investmentAccounts = accounts.filter((account) => account.type === "investment");
  const submit = () => {
    if (!selectedAccount || !(Number(amount) > 0) || !date || (transactionType === "investment" && (!toAccountId || toAccountId === accountId))) return;
    onConvert({ type: transactionType, amount: Number(amount), category: transactionType === "investment" ? "Investment" : category, accountId, ...(transactionType === "investment" ? { toAccountId } : {}), date: new Date(date + "T12:00:00").toISOString(), description: item.content });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => { setAccountId(accounts.find((account) => account.type !== "investment")?.id ?? accounts[0]?.id ?? ""); setToAccountId(accounts.find((account) => account.type === "investment")?.id ?? ""); setAmount(""); setCategory("Other"); setDate(getDateKey()); setOpen(true); }}>{transactionType === "investment" ? "Log investment" : "Log expense"}</Button>
      <DialogContent>
        <DialogHeader><DialogTitle>{transactionType === "investment" ? "Convert capture to an investment" : "Convert capture to an expense"}</DialogTitle></DialogHeader>
        {accounts.length === 0 ? <p className="text-sm text-muted-foreground">Create an account in Money before logging an expense.</p> : <div className="space-y-3">
          <div className="space-y-1.5"><Label>Account</Label><Select value={accountId} onValueChange={setAccountId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{accounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.name} · {account.currency}</SelectItem>)}</SelectContent></Select></div>
          {transactionType === "investment" && <div className="space-y-1.5"><Label>Destination investment account</Label>{investmentAccounts.length === 0 ? <p className="text-xs text-muted-foreground">Create an investment account in Investments first. An investment must move money from a funding account into an investment account.</p> : <Select value={toAccountId} onValueChange={setToAccountId}><SelectTrigger><SelectValue placeholder="Choose investment account" /></SelectTrigger><SelectContent>{investmentAccounts.filter((account) => account.id !== accountId).map((account) => <SelectItem key={account.id} value={account.id}>{account.name} · {account.currency}</SelectItem>)}</SelectContent></Select>}</div>}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor={"capture-expense-amount-" + item.id}>Amount ({selectedAccount?.currency ?? currency})</Label><Input id={"capture-expense-amount-" + item.id} type="number" min="0.01" step="any" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={"capture-expense-date-" + item.id}>Date</Label><Input id={"capture-expense-date-" + item.id} type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div>
          </div>
          <div className="space-y-1.5"><Label>Category</Label><Select value={category} onValueChange={setCategory}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Food", "Transport", "Housing", "Lifestyle", "Business", "Investment", "Savings", "Debt", "Other"].map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>
          {selectedAccount && selectedAccount.currency !== currency && <p className="text-xs text-muted-foreground">This expense will be saved in {selectedAccount.currency}. Add its exchange rate in Money to include it in base-currency totals.</p>}
          <Button className="w-full" onClick={submit} disabled={!selectedAccount || !(Number(amount) > 0) || !date || (transactionType === "investment" && (!toAccountId || toAccountId === accountId || investmentAccounts.length === 0))}>Save {transactionType}</Button>
        </div>}
      </DialogContent>
    </Dialog>
  );
}
function InboxRow({
  item,
  archived,
  timezone,
  onRetype,
  onArchive,
  onRemove,
  accounts,
  currency,
  goals,
  onConvertTask,
  onConvertGoal,
  onConvertExpense,
  onConvertTransaction,
  onConvertOpportunity,
}: {
  item: InboxItem;
  archived?: boolean;
  timezone: string;
  onRetype: (type: InboxItemType) => void;
  onArchive: () => void;
  onRemove: () => void;
  accounts: Account[];
  currency: string;
  goals: Goal[];
  onConvertTask?: (task: Omit<PlanTask, "id">) => void;
  onConvertGoal?: (goal: Omit<Goal, "id" | "createdAt">) => void;
  onConvertExpense?: (transaction: Omit<Transaction, "id">) => void;
  onConvertTransaction?: (transaction: Omit<Transaction, "id">) => void;
  onConvertOpportunity?: (opportunity: Omit<IncomeOpportunity, "id" | "createdAt">) => void;
}) {
  const meta = inboxTypeMeta[item.type];
  const Icon = meta.icon;
  return (
    <div className="rounded-2xl bg-surface-elevated p-4 shadow-soft">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent">
          <Icon className="h-4 w-4 text-foreground/70" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm">{item.content}</p>
          <div className="mt-1.5 text-xs text-muted-foreground">
            {formatSystemDate(item.createdAt, timezone)}
            {archived && item.convertedTo && <span className="ml-2 text-sage">· Converted to {item.convertedTo.type === "transaction" ? "transaction" : item.convertedTo.type}</span>}
          </div>
        </div>
        {!archived && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={onArchive}
              className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
              aria-label="Archive"
            >
              <Archive className="h-4 w-4" />
            </button>
            <button
              onClick={onRemove}
              className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
              aria-label="Delete"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
        {archived && (
          <button
            onClick={onRemove}
            className="shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-accent"
            aria-label="Delete"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {!archived && (
        <div className="mt-3 flex flex-wrap items-center gap-2 pl-11">
          <Select value={item.type} onValueChange={(v) => onRetype(v as InboxItemType)}>
            <SelectTrigger className="h-7 w-[170px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(inboxTypeMeta) as InboxItemType[]).map((t) => (
                <SelectItem key={t} value={t}>
                  {inboxTypeMeta[t].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {meta.hintTo && (
            <Link
              to={meta.hintTo}
              className="flex items-center gap-1 text-xs font-medium text-ocean hover:underline"
            >
              {meta.hint}
              <ArrowRight className="h-3 w-3" />
            </Link>
          )}
          {item.type === "expense" && onConvertExpense && <ConvertExpenseDialog item={item} accounts={accounts} currency={currency} transactionType="expense" onConvert={onConvertExpense} />}
          {item.type === "investment" && onConvertTransaction && <ConvertExpenseDialog item={item} accounts={accounts} currency={currency} transactionType="investment" onConvert={onConvertTransaction} />}
          {item.type === "idea" && onConvertOpportunity && <ConvertOpportunityDialog item={item} onConvert={onConvertOpportunity} />}
          {(item.type === "task" || item.type === "reminder" || item.type === "note") && onConvertTask && <ConvertTaskDialog item={item} goals={goals} onConvert={onConvertTask} />}
          {item.type === "goal" && onConvertGoal && <ConvertGoalDialog item={item} currency={currency} onConvert={onConvertGoal} />}
        </div>
      )}
    </div>
  );
}
