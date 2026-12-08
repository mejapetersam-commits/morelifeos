import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader, SectionTitle } from "@/components/finance-cards";
import { OnboardingModal } from "@/components/OnboardingModal";
import { useFinance } from "@/lib/finance-store";
import { computeWeekSummary, formatMoney, formatSystemDate, isValidAmount, parseAmount } from "@/lib/finance-utils";
import { addDaysToDateKey, computeExecutionWeekSummary, getDateKey } from "@/lib/execution";
import { usePersonalOS } from "@/lib/personal-os-store";
import type { Decision, DecisionOutcome } from "@/lib/finance-types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Plus, Trash2, HelpCircle, ThumbsUp, Minus, ThumbsDown } from "lucide-react";

export const Route = createFileRoute("/reviews")({
  head: () => ({
    meta: [
      { title: "Weekly Review | MoreLifeOS" },
      {
        name: "description",
        content: "Reflect weekly with real data and revisit decisions later.",
      },
    ],
  }),
  component: Reviews,
});

function mondayOf(d = new Date(), timezone = "Africa/Nairobi") {
  const [year, month, day] = getDateKey(d, timezone).split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const weekday = utcDate.getUTCDay();
  utcDate.setUTCDate(utcDate.getUTCDate() - ((weekday + 6) % 7));
  return utcDate;
}

const outcomeMeta: Record<DecisionOutcome, { label: string; className: string }> = {
  good: { label: "Good call", className: "bg-sage/15 text-sage" },
  mixed: { label: "Mixed", className: "bg-amber/15 text-amber" },
  bad: { label: "Not great", className: "bg-coral/15 text-coral" },
};

function Reviews() {
  const { state, addReview, addDecision, recordDecisionOutcome, removeDecision } = useFinance();
  const { data: personalData, loaded: personalLoaded, setData: setPersonalData } = usePersonalOS();
  const [form, setForm] = useState({ wentWell: "", challenged: "", learned: "", focus: "" });
  const currency = state.profile.currency;
  const timezone = personalData.calendar.timezone || "Africa/Nairobi";
  const thisWeekStart = mondayOf(new Date(), timezone);
  const thisWeek = computeWeekSummary(state, thisWeekStart, timezone);
  const thisWeekStartKey = thisWeekStart.toISOString().slice(0, 10);
  const executionThisWeek = computeExecutionWeekSummary(personalData, state.goals, thisWeekStartKey, timezone);
  const nextWeekStart = new Date(thisWeekStart.getTime() + 7 * 86_400_000);
  const nextWeekDateKey = nextWeekStart.toISOString().slice(0, 10);

  const dueDecisions = state.decisions.filter(
    (d) => !d.outcome && new Date(d.followUpDate) <= new Date(),
  );

  const createFocusTask = () => {
    const title = form.focus.trim();
    if (!title || !personalLoaded) return;
    const duplicate = personalData.tasks.some((task) => task.title.trim().toLowerCase() === title.toLowerCase() && task.dueDate === nextWeekDateKey && task.status !== "cancelled");
    if (duplicate) {
      toast.info("A task with this focus is already scheduled for next week.");
      return;
    }
    const now = new Date().toISOString();
    setPersonalData((current) => ({
      ...current,
      tasks: [...current.tasks, {
        id: crypto.randomUUID(),
        title,
        dueDate: nextWeekDateKey,
        priority: "High",
        done: false,
        status: "open",
        description: "Created from the weekly review.",
        createdAt: now,
      }],
      updatedAt: now,
    }));
    toast.success("Next-week focus added to Plan.");
  };
  const submit = () => {
    if (!personalLoaded || !Object.values(form).some((v) => v.trim())) return;
    const weekEndDate = new Date(thisWeekStart);
    weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);
    addReview({
      weekOf: thisWeekStart.toISOString(),
      ...form,
      financeSnapshot: {
        weekStart: thisWeekStartKey,
        weekEnd: weekEndDate.toISOString().slice(0, 10),
        ...thisWeek,
      },
      executionSnapshot: executionThisWeek,
    });
    setForm({ wentWell: "", challenged: "", learned: "", focus: "" });
  };

  const decisionsForWeek = (weekOf: string) => {
    const start = weekOf.slice(0, 10);
    const end = addDaysToDateKey(start, 7);
    return state.decisions.filter((d) => {
      const decisionDate = getDateKey(new Date(d.date), timezone);
      return decisionDate >= start && decisionDate < end;
    });
  };

  return (
    <>
      <OnboardingModal />
      <AppShell>
        <SectionHeader
          title="Weekly review"
          description="Review execution, money, and growth. Learn from the week and choose what changes next."
        />

        {dueDecisions.length > 0 && (
          <div className="mb-8">
            <SectionTitle eyebrow="Looking back" title="Was this the right call?" />
            <div className="space-y-3">
              {dueDecisions.map((d) => (
                <FollowUpCard
                  key={d.id}
                  decision={d}
                  timezone={timezone}
                  currency={currency}
                  onRecord={(outcome, note) => recordDecisionOutcome(d.id, outcome, note)}
                />
              ))}
            </div>
          </div>
        )}

        <div className="rounded-2xl bg-surface-elevated p-6 shadow-soft md:p-8">
          <div className="text-xs uppercase tracking-widest text-muted-foreground">
            Week of {formatSystemDate(thisWeekStartKey, timezone)}
          </div>

          <WeekStats summary={thisWeek} currency={currency} />
          {personalLoaded && <ExecutionWeekStats summary={executionThisWeek} />}

          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <ReflectField
              label="What went well this week?"
              value={form.wentWell}
              onChange={(v) => setForm({ ...form, wentWell: v })}
            />
            <ReflectField
              label="What challenged you?"
              value={form.challenged}
              onChange={(v) => setForm({ ...form, challenged: v })}
            />
            <ReflectField
              label="What did you learn?"
              value={form.learned}
              onChange={(v) => setForm({ ...form, learned: v })}
            />
            <ReflectField
              label="What is your focus for next week?"
              value={form.focus}
              onChange={(v) => setForm({ ...form, focus: v })}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">Turn this focus into a high-priority Plan task due next Monday.</p>
            <Button size="sm" variant="outline" onClick={createFocusTask} disabled={!personalLoaded || !form.focus.trim()}>Create Plan task</Button>
          </div>
          <div className="mt-6 flex justify-end">
            <Button onClick={submit} disabled={!personalLoaded} className="bg-primary text-primary-foreground hover:bg-primary/90">
              Save reflection
            </Button>
          </div>
        </div>

        <div className="mt-8 rounded-2xl border border-dashed border-border bg-surface p-6">
          <div className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Decision log
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Log a real decision, not just a transaction, and MoreLifeOS will ask you in about 3
            months whether it turned out to be the right call.
          </p>
          <AddDecisionForm
            onAdd={(d) => {
              const followUp = new Date();
              followUp.setDate(followUp.getDate() + 90);
              addDecision({ ...d, followUpDate: followUp.toISOString() });
            }}
          />
          {state.decisions.length > 0 && (
            <div className="mt-6 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">Tracked decisions</h3>
                <span className="text-xs text-muted-foreground">{state.decisions.length} total</span>
              </div>
              {state.decisions.map((decision) => (
                <div key={decision.id} className="rounded-xl border border-border/70 bg-surface-elevated p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{decision.description}</p>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>Decided {formatSystemDate(decision.date, timezone)}</span>
                        {decision.amount !== undefined && <span className="num">{formatMoney(decision.amount, currency)}</span>}
                        <span>{decision.outcome ? "Outcome recorded" : `Follow-up ${formatSystemDate(decision.followUpDate, timezone)}`}</span>
                      </div>
                      {decision.expectedOutcome && <p className="mt-2 text-xs text-muted-foreground">Expected: {decision.expectedOutcome}</p>}
                      {decision.outcome && (
                        <div className="mt-2">
                          <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${outcomeMeta[decision.outcome].className}`}>{outcomeMeta[decision.outcome].label}</span>
                          {decision.outcomeNote && <p className="mt-2 text-xs text-muted-foreground">{decision.outcomeNote}</p>}
                        </div>
                      )}
                    </div>
                    <Button size="icon" variant="ghost" aria-label="Delete decision" onClick={() => removeDecision(decision.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {state.reviews.length > 0 && (
          <div className="mt-10">
            <h2 className="mb-4 font-display text-xl font-semibold">Previous reflections</h2>
            <div className="space-y-4">
              {state.reviews.map((r) => {
                const weekStats = r.financeSnapshot;
                const weekExecution = r.executionSnapshot;
                const weekDecisions = decisionsForWeek(r.weekOf);
                return (
                  <div key={r.id} className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
                    <div className="text-xs uppercase tracking-widest text-muted-foreground">
                      Week of {formatSystemDate(r.weekOf.slice(0, 10), timezone)}
                    </div>
                    {weekStats ? <WeekStats summary={weekStats} currency={currency} compact /> : <p className="mt-3 text-xs text-muted-foreground">Financial metrics were not captured when this older review was saved.</p>}
                    {weekExecution ? <ExecutionWeekStats summary={weekExecution} compact /> : <p className="mt-3 text-xs text-muted-foreground">Execution metrics were not captured when this older review was saved.</p>}
                    <div className="mt-4 grid gap-4 text-sm md:grid-cols-2">
                      {r.wentWell && <Entry label="Went well">{r.wentWell}</Entry>}
                      {r.challenged && <Entry label="Challenged">{r.challenged}</Entry>}
                      {r.learned && <Entry label="Learned">{r.learned}</Entry>}
                      {r.focus && <Entry label="Next focus">{r.focus}</Entry>}
                    </div>
                    {weekDecisions.length > 0 && (
                      <div className="mt-4 space-y-2 border-t border-border/60 pt-4">
                        {weekDecisions.map((d) => (
                          <div key={d.id} className="flex items-center justify-between text-xs">
                            <span className="text-foreground/80">{d.description}</span>
                            {d.outcome ? (
                              <span
                                className={`rounded-full px-2 py-0.5 font-medium ${outcomeMeta[d.outcome].className}`}
                              >
                                {outcomeMeta[d.outcome].label}
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-muted-foreground">
                                <HelpCircle className="h-3 w-3" /> Awaiting follow-up
                              </span>
                            )}
                            <button
                              onClick={() => removeDecision(d.id)}
                              className="ml-2 rounded p-1 text-muted-foreground hover:bg-accent"
                              aria-label="Delete decision"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </AppShell>
    </>
  );
}

function WeekStats({
  summary,
  currency,
  compact,
}: {
  summary: ReturnType<typeof computeWeekSummary>;
  currency: string;
  compact?: boolean;
}) {
  if (summary.txCount === 0) {
    return (
      <p className={`text-sm text-muted-foreground ${compact ? "mt-2" : "mt-4"}`}>
        No transactions recorded that week.
      </p>
    );
  }
  return (
    <>
      <div className={`grid grid-cols-3 gap-3 ${compact ? "mt-2" : "mt-4"}`}>
      <div className="rounded-xl bg-accent/40 p-3">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Income</div>
        <div className="mt-0.5 num text-sm font-semibold">
          {formatMoney(summary.income, currency)}
        </div>
      </div>
      <div className="rounded-xl bg-accent/40 p-3">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Spent</div>
        <div className="mt-0.5 num text-sm font-semibold">
          {formatMoney(summary.expenses, currency)}
        </div>
        {summary.topCategory && (
          <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
            mostly {summary.topCategory}
          </div>
        )}
      </div>
      <div className="rounded-xl bg-accent/40 p-3">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Net</div>
        <div
          className={`mt-0.5 num text-sm font-semibold ${summary.net >= 0 ? "text-sage" : "text-coral"}`}
        >
          {formatMoney(summary.net, currency)}
        </div>
      </div>
    </div>
      {summary.goalContributions.length > 0 && <div className="mt-3 rounded-xl border border-border/60 p-3"><div className="mb-2 text-[10px] uppercase tracking-wider text-muted-foreground">Goal contributions</div>{summary.goalContributions.map((item) => <div key={item.goalId} className="flex items-center justify-between gap-2 text-xs"><span className="truncate">{item.goalName}</span><span className="shrink-0 num">{formatMoney(item.amount, currency)}</span></div>)}</div>}
      {summary.missingFxCurrencies.length > 0 && <p className="mt-2 text-xs text-coral">Financial summary is partial; missing exchange rates for {summary.missingFxCurrencies.join(", ")}.</p>}
    </>
  );
}

function ExecutionWeekStats({ summary, compact = false }: { summary: ReturnType<typeof computeExecutionWeekSummary>; compact?: boolean }) {
  const hasActivity = summary.plannedTasks > 0 || summary.routinesScheduled > 0 || summary.challengeCheckIns > 0 || summary.growthMilestonesCompleted > 0 || summary.goalProgressUpdates > 0;
  if (!hasActivity) return <p className={`text-xs text-muted-foreground ${compact ? "mt-3" : "mt-5"}`}>No execution or growth activity recorded for this week.</p>;
  return (
    <div className={`grid grid-cols-2 gap-3 ${compact ? "mt-3" : "mt-5"} sm:grid-cols-4`}>
      <div className="rounded-xl bg-accent/40 p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Tasks</div><div className="mt-1 text-sm font-semibold num">{summary.completedTasks}/{summary.plannedTasks}</div><div className="text-[10px] text-muted-foreground">{summary.taskCompletionRate}% completed · {summary.overdueTasks} overdue</div></div>
      <div className="rounded-xl bg-accent/40 p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Routines</div><div className="mt-1 text-sm font-semibold num">{summary.routinesCompleted}/{summary.routinesScheduled}</div><div className="text-[10px] text-muted-foreground">{summary.routineCompletionRate}% · {summary.routinesSkipped + summary.routinesMissed} skipped/missed</div></div>
      <div className="rounded-xl bg-accent/40 p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Challenge</div><div className="mt-1 text-sm font-semibold num">{summary.challengeCompletedDays} completed</div><div className="text-[10px] text-muted-foreground">{summary.challengePartialDays} partial · {summary.challengeMissedDays} missed</div></div>
      <div className="rounded-xl bg-accent/40 p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Growth</div><div className="mt-1 text-sm font-semibold num">{summary.growthMilestonesCompleted} milestones</div><div className="text-[10px] text-muted-foreground">{summary.goalProgressUpdates} goal updates</div></div>
      {summary.goalProgressChanges.length > 0 && <div className="col-span-2 space-y-1 rounded-xl border border-border/60 p-3 sm:col-span-4"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Goal progress changes</div>{summary.goalProgressChanges.map((goal) => <div key={goal.goalId} className="flex items-center justify-between gap-2 text-xs"><span className="truncate">{goal.name}</span><span className="shrink-0 num">{goal.previousProgress}% → {goal.currentProgress}% ({goal.delta > 0 ? "+" : ""}{goal.delta}%)</span></div>)}</div>}
    </div>
  );
}

function ReflectField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium">{label}</Label>
      <Textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Entry({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-1 leading-relaxed">{children}</div>
    </div>
  );
}

function AddDecisionForm({
  onAdd,
}: {
  onAdd: (d: {
    description: string;
    amount?: number;
    expectedOutcome?: string;
    date: string;
  }) => void;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [expected, setExpected] = useState("");

  const submit = () => {
    if (!description.trim()) return;
    onAdd({
      description: description.trim(),
      amount: isValidAmount(amount) ? parseAmount(amount) : undefined,
      expectedOutcome: expected.trim() || undefined,
      date: new Date().toISOString(),
    });
    setDescription("");
    setAmount("");
    setExpected("");
  };

  return (
    <div className="mt-4 space-y-3">
      <Input
        placeholder='e.g. "Decided to buy a new laptop for work"'
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-3">
        <Input
          placeholder="Amount (optional)"
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <Input
          placeholder="Expected outcome (optional)"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
        />
      </div>
      <Button onClick={submit} variant="outline" className="gap-2">
        <Plus className="h-4 w-4" /> Log this decision
      </Button>
    </div>
  );
}

function FollowUpCard({
  decision,
  timezone,
  currency,
  onRecord,
}: {
  decision: Decision;
  timezone: string;
  currency: string;
  onRecord: (outcome: DecisionOutcome, note?: string) => void;
}) {
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState(false);

  return (
    <div className="rounded-2xl bg-surface-elevated p-5 shadow-soft">
      <div className="text-sm font-medium">{decision.description}</div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
        <span>{formatSystemDate(decision.date, timezone)}</span>
        {decision.amount && <span className="num">{formatMoney(decision.amount, currency)}</span>}
        {decision.expectedOutcome && <span>Expected: {decision.expectedOutcome}</span>}
      </div>
      {!picking ? (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onRecord("good")}>
            <ThumbsUp className="h-3.5 w-3.5" /> Good call
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPicking(true)}>
            <Minus className="h-3.5 w-3.5" /> Mixed
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onRecord("bad")}>
            <ThumbsDown className="h-3.5 w-3.5" /> Not great
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Input
            placeholder="What made it mixed? (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="h-9 text-xs"
          />
          <Button size="sm" onClick={() => onRecord("mixed", note.trim() || undefined)}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}
