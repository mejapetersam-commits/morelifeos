import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionTitle } from "@/components/finance-cards";
import { useFinance } from "@/lib/finance-store";
import { useSession } from "@/lib/auth-client";
import { usePersonalOS } from "@/lib/personal-os-store";
import { calculateChallengeStats, getDateKey, isRoutineDueOnDate } from "@/lib/execution";
import { computeMetrics, formatMoney, formatSystemDate, greeting } from "@/lib/finance-utils";
import {
  ArrowUpRight, ArrowRight, CalendarDays, CheckCircle2, Wallet, Target, Sparkles,
  ClipboardCheck, Plus, ChevronRight, CalendarCheck, Repeat2, AlertCircle,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Today | MoreLifeOS" },
      { name: "description", content: "Your personal command centre for daily execution, financial clarity and long-term growth." },
      { property: "og:title", content: "Today | MoreLifeOS" },
      { property: "og:description", content: "A calm command centre for what matters today and the life you are building." },
    ],
  }),
  component: Home,
});

function Home() {
  const { state } = useFinance();
  const { data, setData, loaded } = usePersonalOS();
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const { data: session } = useSession();
  const now = new Date();
  const firstName = session?.user?.name?.split(" ")[0];
  const timezone = data.calendar.timezone || "Africa/Nairobi";
  const today = getDateKey(now, timezone);
  const metrics = computeMetrics(state);
  const currency = state.profile.currency;
  const latestReview = state.reviews[0];
  const featuredGoal = state.goals.find((goal) => goal.kind === "personal" && goal.status !== "Archived" && goal.status !== "Completed");
  const goalProgress = Math.max(0, Math.min(100, featuredGoal?.progress ?? 0));

  const scheduledDueTasks = data.tasks.filter((task) => task.status !== "cancelled" && task.dueDate === today);
  const pendingDueTasks = scheduledDueTasks.filter((task) => !task.done && task.status !== "completed");
  const overdueTasks = data.tasks.filter((task) =>
    !task.done && task.status !== "completed" && task.status !== "cancelled" && task.dueDate && task.dueDate < today,
  );
  const completedTasks = scheduledDueTasks.length - pendingDueTasks.length;
  const completedRoutineIdsToday = new Set(
    data.routineCheckIns
      .filter((item) => item.date === today && item.status === "completed")
      .map((item) => item.routineId),
  );
  const scheduledDueRoutines = data.routines.filter((routine) =>
    routine.active !== false &&
    (isRoutineDueOnDate(routine, today, data.routineCheckIns) || completedRoutineIdsToday.has(routine.id)),
  );
  const pendingRoutines = scheduledDueRoutines.filter((routine) => !completedRoutineIdsToday.has(routine.id));
  const completedRoutines = scheduledDueRoutines.length - pendingRoutines.length;
  const plannedCount = scheduledDueTasks.length + scheduledDueRoutines.length;
  const completedCount = completedTasks + completedRoutines;
  const executionRate = plannedCount ? Math.round((completedCount / plannedCount) * 100) : 0;
  const challengeStats = calculateChallengeStats(data.challenge, today);
  const challengeStatus = challengeStats.finished
    ? "Completed"
    : challengeStats.failed
      ? "Failed"
      : challengeStats.expired
        ? "Ended"
        : data.challenge.active
        ? "Active"
        : data.challenge.checkIns.length
          ? "Paused"
          : data.challenge.commitments.length
            ? "Ready"
            : "Not started";
  const tasksToShow = [...overdueTasks, ...pendingDueTasks].slice(0, 5);
  const completedDueTasks = scheduledDueTasks
    .filter((task) => task.done || task.status === "completed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 5);

  return (
    <AppShell>
      <div className="space-y-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">
              {now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: timezone })}
            </div>
            <h1 className="mt-2 font-display text-[32px] font-bold tracking-[-0.045em] md:text-[42px]">
              {greeting(now, firstName, timezone)}<span className="text-sage">.</span>
            </h1>
            <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-muted-foreground">A clearer view of what matters today and where your time is going.</p>
          </div>
          <Link to="/plan" className="inline-flex w-fit items-center gap-2 rounded-xl bg-sage px-4 py-2.5 text-sm font-semibold text-white shadow-soft transition-all hover:-translate-y-0.5 hover:brightness-105">
            <Plus className="h-4 w-4" /> Plan my day
          </Link>
        </header>

        <section className="grid gap-4 xl:grid-cols-[1.55fr_0.85fr]">
          <div className="dashboard-card overflow-hidden rounded-[24px] border border-border/80 bg-surface-elevated shadow-soft">
            <div className="flex items-center justify-between border-b border-border/60 px-5 py-4 md:px-6">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-sage" /> My day</div>
                <p className="mt-1 text-xs text-muted-foreground">Tasks and routines that need your attention</p>
              </div>
              <Link to="/plan" className="text-xs font-semibold text-sage hover:opacity-75">Open Plan <ArrowUpRight className="ml-1 inline h-3 w-3" /></Link>
            </div>
            <div className="p-5 md:p-6">
              {!loaded ? (
                <p className="py-8 text-center text-xs text-muted-foreground">Loading today's execution…</p>
              ) : (
                <>
                  <div className="mb-4 grid grid-cols-3 gap-2">
                    <MiniStat label="Tasks due" value={String(pendingDueTasks.length)} />
                    <MiniStat label="Routines due" value={String(pendingRoutines.length)} />
                    <MiniStat label="Overdue" value={String(overdueTasks.length)} />
                  </div>
                  {overdueTasks.length > 0 && (
                    <div className="mb-3 flex items-center gap-2 rounded-xl bg-coral/10 px-3 py-2 text-xs text-coral">
                      <AlertCircle className="h-3.5 w-3.5" /> {overdueTasks.length} overdue {overdueTasks.length === 1 ? "task needs" : "tasks need"} attention.
                    </div>
                  )}
                  <div className="space-y-2">
                    {tasksToShow.map((task) => {
                      const expanded = expandedTaskId === task.id;
                      const updateTask = (patch: Partial<typeof task>) => setData((current) => ({
                        ...current,
                        tasks: current.tasks.map((item) => item.id === task.id ? { ...item, ...patch } : item),
                      }));
                      return (
                        <div key={task.id} className="rounded-xl border border-border/60 bg-background/80">
                          <button type="button" aria-expanded={expanded} onClick={() => setExpandedTaskId(expanded ? null : task.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${task.dueDate < today ? "bg-coral" : task.priority === "High" ? "bg-amber-500" : "bg-muted-foreground/40"}`} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold">{task.title}</span>
                              <span className="mt-0.5 block text-[10px] text-muted-foreground">
                                {task.dueDate < today ? "Overdue" : "Due today"} · {task.priority} priority
                                {task.startTime ? ` · ${task.startTime}${task.endTime ? `–${task.endTime}` : ""}` : ""}
                              </span>
                            </span>
                            <span className="text-[10px] font-semibold text-sage">{expanded ? "Close" : "Edit"}</span>
                          </button>
                          <button type="button" aria-label={`Mark ${task.title} complete`}
                            onClick={() => setData((current) => ({
                              ...current,
                              tasks: current.tasks.map((item) => item.id === task.id
                                ? { ...item, done: true, status: "completed", completedAt: new Date().toISOString() }
                                : item),
                            }))}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald/10 px-2.5 py-2 text-[10px] font-semibold text-emerald hover:bg-emerald/20">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                          </button>
                          {expanded && (
                            <div className="grid gap-3 border-t border-border/60 p-3 sm:grid-cols-2">
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground sm:col-span-2">Task title
                                <input aria-label={`Task title for ${task.title}`} className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={task.title} onChange={(event) => updateTask({ title: event.target.value })} />
                              </label>
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">Date
                                <input type="date" className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={task.dueDate || ""} onChange={(event) => updateTask({ dueDate: event.target.value })} />
                              </label>
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">Priority
                                <select className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={task.priority} onChange={(event) => updateTask({ priority: event.target.value as typeof task.priority })}>
                                  <option>Low</option><option>Normal</option><option>High</option>
                                </select>
                              </label>
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">Start time
                                <input type="time" className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={task.startTime ?? ""} onChange={(event) => updateTask({ startTime: event.target.value })} />
                              </label>
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground">End time
                                <input type="time" className="rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" value={task.endTime ?? ""} onChange={(event) => updateTask({ endTime: event.target.value })} />
                              </label>
                              <label className="grid gap-1 text-[10px] font-semibold text-muted-foreground sm:col-span-2">Insights / notes
                                <textarea rows={3} className="resize-y rounded-lg border border-input bg-background px-3 py-2 text-xs font-normal text-foreground" placeholder="Add progress, ideas, observations or next steps…" value={task.description ?? ""} onChange={(event) => updateTask({ description: event.target.value })} />
                              </label>
                              <p className="text-[10px] text-muted-foreground sm:col-span-2">Changes save to the same task record used by Plan.</p>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {tasksToShow.length === 0 && (
                      <div className="rounded-2xl bg-background/80 px-4 py-7 text-center">
                        <CheckCircle2 className="mx-auto h-6 w-6 text-sage" />
                        <p className="mt-2 text-sm font-semibold">No pending tasks today</p>
                        <p className="mt-1 text-xs text-muted-foreground">You’re up to date. Add an action in Plan when something needs your attention.</p>
                      </div>
                    )}
                  </div>
                  {completedDueTasks.length > 0 && (
                    <div className="mt-4 border-t border-border/60 pt-3">
                      <div className="mb-2 text-xs font-semibold text-muted-foreground">Completed today</div>
                      <div className="space-y-2">
                        {completedDueTasks.map((task) => (
                          <div key={task.id} className="flex items-center gap-2 rounded-xl bg-sage/5 px-3 py-2">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-sage" />
                            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground line-through">{task.title}</span>
                            <button type="button" onClick={() => setData((current) => ({
                              ...current,
                              tasks: current.tasks.map((item) => item.id === task.id
                                ? { ...item, done: false, status: "open", completedAt: undefined }
                                : item),
                            }))} className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-semibold text-sage hover:bg-accent">
                              Reopen
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="mt-4 border-t border-border/60 pt-3">
                    <div className="flex items-center gap-2 text-xs font-semibold"><Repeat2 className="h-3.5 w-3.5 text-sage" /> Today's routines</div>
                    {pendingRoutines.length ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {pendingRoutines.slice(0, 4).map((routine) => {
                          const done = data.routineCheckIns.some((item) => item.routineId === routine.id && item.date === today && item.status === "completed");
                          return <span key={routine.id} className={`rounded-full px-3 py-1.5 text-[10px] font-medium ${done ? "bg-sage/10 text-sage" : "bg-accent text-muted-foreground"}`}>{done ? "✓ " : ""}{routine.title}</span>;
                        })}
                        {pendingRoutines.length > 4 && <span className="rounded-full bg-accent px-3 py-1.5 text-[10px] text-muted-foreground">+{pendingRoutines.length - 4} more</span>}
                      </div>
                    ) : <p className="mt-2 text-[11px] text-muted-foreground">No routines scheduled for today.</p>}
                  </div>
                  <div className="mt-4 flex items-center justify-between rounded-xl bg-accent/50 px-3 py-2.5">
                    <span className="text-[11px] text-muted-foreground"><CalendarCheck className="mr-1 inline h-3.5 w-3.5" /> Calendar events are managed in Plan</span>
                    <Link to="/plan" className="text-[11px] font-semibold text-sage">View <ChevronRight className="inline h-3 w-3" /></Link>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <div className="dashboard-card relative overflow-hidden rounded-[24px] glass-emerald-card p-5 text-white shadow-soft md:p-6">
              <div className="absolute -right-8 -top-10 h-40 w-40 rounded-full border-[22px] border-white/5" />
              <div className="relative flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold tracking-tight"><Target className="h-4 w-4 text-emerald-100" /> Consistency Challenge</div>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-white/75">{challengeStatus}</span>
              </div>
              <div className="relative mt-6 flex items-end justify-between">
                <div>
                  <div className="font-display text-2xl font-semibold">{data.challenge.active && !challengeStats.expired ? `${challengeStats.completedDays}/${data.challenge.duration} days` : challengeStatus}</div>
                  <p className="mt-2 text-xs text-white/65">{challengeStats.expired ? "The challenge period has ended." : data.challenge.active ? `${challengeStats.currentStreak} day current streak · ${challengeStats.longestStreak} best` : "Your personal consistency challenge"}</p>
                </div>
                <div className="flex h-14 w-14 items-center justify-center rounded-full border-[5px] border-white/15 text-sm font-semibold text-white/80">{challengeStats.completionRate}%</div>
              </div>
              <div className="relative mt-5 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-emerald-200 transition-all" style={{ width: `${challengeStats.completionRate}%` }} /></div>
              <Link to="/plan" className="relative mt-5 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-emerald-100 transition hover:translate-x-1 hover:text-white">{challengeStats.expired || challengeStats.failed ? "Review challenge" : data.challenge.active ? "Record today's check-in" : "Configure challenge"} <ArrowRight className="h-3 w-3" /></Link>
            </div>

            <div className="rounded-[24px] border border-border/80 bg-surface-elevated p-5 shadow-soft md:p-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold tracking-tight"><CheckCircle2 className="h-4 w-4 text-sage" /> Daily execution</div>
                <span className="text-[10px] font-medium text-muted-foreground">Today</span>
              </div>
              <div className="mt-5 flex items-end gap-2">
                <span className="font-display text-3xl font-semibold tabular-nums">{executionRate}%</span>
                <span className="pb-1 text-xs text-muted-foreground">{completedCount} of {plannedCount} completed</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-accent"><div className="h-full rounded-full bg-sage transition-all" style={{ width: `${executionRate}%` }} /></div>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{plannedCount ? "Based on tasks due today and routines scheduled today. Overdue tasks are shown separately." : "No tasks or routines are scheduled yet. Add real commitments in Plan to start measuring execution."}</p>
              <Link to="/plan" className="mt-4 inline-flex items-center gap-1 text-[11px] font-semibold text-sage">View execution details <ArrowRight className="h-3 w-3" /></Link>
            </div>
          </div>
        </section>

        <section className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-[24px] border border-border/80 bg-surface-elevated p-5 shadow-soft md:p-6">
            <SectionTitle eyebrow="Look back, move forward" title="Financial review" />
            {latestReview ? (
              <div className="rounded-2xl bg-background/80 p-4">
                <div className="text-xs text-muted-foreground">Latest review · week of {formatSystemDate(latestReview.weekOf, timezone)}</div>
                <p className="mt-2 text-sm font-medium">Your latest financial reflection is ready to revisit.</p>
              </div>
            ) : (
              <div className="rounded-2xl bg-background/80 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><ClipboardCheck className="h-4 w-4 text-sage" /> Your week, with perspective</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">This review currently covers financial activity and decisions. Daily execution and growth metrics will be connected in the next review phase.</p>
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-4"><Link to="/reviews" className="inline-flex items-center gap-1 text-xs font-semibold text-sage">Open financial review <ChevronRight className="h-3 w-3" /></Link></div>
          </div>

          <div className="rounded-[24px] border border-border/80 bg-surface-elevated p-5 shadow-soft md:p-6">
            <SectionTitle eyebrow="Long-term direction" title="Goals & growth" />
            {featuredGoal ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-semibold">{featuredGoal.name}</span>
                  <span className="text-xs font-semibold text-sage">{goalProgress}%</span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-accent"><div className="h-full rounded-full bg-sage transition-all" style={{ width: goalProgress + "%" }} /></div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {featuredGoal.category ?? "Personal"} · {featuredGoal.status ?? "Not started"}
                  {featuredGoal.deadline ? ` · Target ${formatSystemDate(featuredGoal.deadline, timezone)}` : ""}
                </p>
              </>
            ) : (
              <div className="rounded-2xl bg-background/80 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-sage" /> Make progress visible</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Add a personal or professional goal in Growth to connect today's actions to a longer-term outcome.</p>
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-4"><Link to="/growth" className="inline-flex items-center gap-1 text-xs font-semibold text-sage">Explore Growth <ChevronRight className="h-3 w-3" /></Link></div>
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <SectionTitle eyebrow="Financial snapshot" title="Money at a glance" />
            <Link to="/money" className="mb-5 text-xs font-semibold text-sage">Open Money <ArrowUpRight className="ml-1 inline h-3 w-3" /></Link>
          </div>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <FinanceMetric label="Net worth" value={formatMoney(metrics.netWorth, currency)} detail="Tracked accounts and goal funds" />
            <FinanceMetric label="Available cash" value={formatMoney(metrics.availableCash, currency)} detail="Cash and bank balances" />
            <FinanceMetric label="Monthly surplus" value={formatMoney(metrics.monthIncome - metrics.monthExpenses, currency)} detail="Income less expenses" />
            <FinanceMetric label="Total debt" value={formatMoney(metrics.totalDebt, currency)} detail="Itemised and unitemised liabilities" />
          </div>
          {metrics.missingFxCurrencies.length > 0 && <p className="mt-2 text-xs text-coral">Financial totals are partial. Add exchange rates for {metrics.missingFxCurrencies.join(", ")} in Money.</p>}
        </section>

        <section>
          <SectionTitle eyebrow="Make the next move" title="Quick actions" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <QuickAction to="/plan" icon={CalendarDays} label="Plan my day" />
            <QuickAction to="/money" icon={Wallet} label="Add transaction" />
            <QuickAction to="/growth" icon={Target} label="Set a goal" />
            <QuickAction to="/reviews" icon={ClipboardCheck} label="Weekly review" />
          </div>
        </section>
      </div>
    </AppShell>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-background/70 px-3 py-2.5"><div className="text-[10px] text-muted-foreground">{label}</div><div className="mt-1 break-words text-[11px] font-semibold leading-tight">{value}</div></div>;
}
function FinanceMetric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="rounded-2xl border border-border/80 bg-surface-elevated p-4 transition-colors hover:border-sage/40 md:p-5"><div className="text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">{label}</div><div className="mt-2 truncate font-display text-xl font-semibold tracking-tight md:text-2xl">{value}</div><div className="mt-1 text-[11px] text-muted-foreground">{detail}</div></div>;
}
function QuickAction({ to, icon: Icon, label }: { to: "/plan" | "/money" | "/growth" | "/reviews"; icon: typeof CalendarDays; label: string }) {
  return <Link to={to} className="group flex items-center justify-between gap-2 rounded-2xl border border-border/80 bg-surface-elevated p-4 text-sm font-medium shadow-soft transition-all hover:-translate-y-0.5 hover:border-sage/40 hover:shadow-lift"><span className="flex items-center gap-2.5"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sage/10 text-sage"><Icon className="h-4 w-4" /></span>{label}</span><ArrowUpRight className="h-4 w-4 text-muted-foreground transition group-hover:text-sage" /></Link>;
}
