import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SectionHeader } from "@/components/finance-cards";
import { useFinance } from "@/lib/finance-store";
import { usePersonalOS } from "@/lib/personal-os-store";
import { useTheme, type Theme } from "@/lib/theme";
import { authClient, useSession, signOut } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Sun, Moon, Laptop, Download, Upload, CheckCircle2, Trash2, CalendarDays, Mail } from "lucide-react";
import { toast } from "sonner";
import type { FinanceState } from "@/lib/finance-types";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings | MoreLifeOS" },
      { name: "description", content: "Appearance and data backup." },
    ],
  }),
  component: SettingsPage,
});

const themeOptions: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Laptop },
];

function isValidFinanceState(data: unknown): data is FinanceState {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.profile === "object" &&
    Array.isArray(d.accounts) &&
    Array.isArray(d.transactions) &&
    Array.isArray(d.goals) &&
    Array.isArray(d.reviews)
  );
}

function SettingsPage() {
  const { state, replaceState, resetFinancialData } = useFinance();
  const { theme, setTheme } = useTheme();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<FinanceState | null>(null);

  function handleExport() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `financeos-backup-${date}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Backup downloaded");
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result as string);
        if (!isValidFinanceState(parsed)) {
          toast.error("That file doesn't look like a MoreLifeOS backup");
          return;
        }
        setPendingImport(parsed);
      } catch {
        toast.error("Couldn't read that file. Is it valid JSON?");
      }
    };
    reader.readAsText(file);
  }

  function confirmImport() {
    if (!pendingImport) return;
    replaceState(pendingImport);
    setPendingImport(null);
    toast.success("Backup restored");
  }

  return (
    <AppShell>
      <SectionHeader title="Settings" description="Appearance and your data." />

      <div className="space-y-6">
        {/* Account */}
        <AccountSection />
        <GoogleServicesSection />
        <SystemTimeZoneSection />

        {/* Appearance */}
        <section className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
          <h2 className="font-display text-base font-semibold">Appearance</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose how MoreLifeOS looks on this device.
          </p>
          <div className="mt-4 grid grid-cols-3 gap-3">
            {themeOptions.map((opt) => {
              const active = theme === opt.value;
              return (
                <button
                  key={opt.value}
                  onClick={() => setTheme(opt.value)}
                  className={`flex flex-col items-center gap-2 rounded-xl border px-4 py-4 text-sm transition-colors ${
                    active
                      ? "border-ocean bg-primary text-primary-foreground"
                      : "border-border/60 bg-background text-foreground/80 hover:bg-accent"
                  }`}
                >
                  <opt.icon className="h-5 w-5" />
                  {opt.label}
                  {active && <CheckCircle2 className="h-3.5 w-3.5" />}
                </button>
              );
            })}
          </div>
        </section>

        {/* Backup & Restore */}
        <section className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
          <h2 className="font-display text-base font-semibold">Backup &amp; restore</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your data is stored in this browser and, when you're logged in, synced to your
            account in the cloud. Download a backup periodically as an additional safeguard,
            especially before clearing browser data or switching devices.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button onClick={handleExport} className="gap-2">
              <Download className="h-4 w-4" />
              Download backup (.json)
            </Button>
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-4 w-4" />
              Restore from backup
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={handleFileChosen}
            />
          </div>
        </section>

        <DangerZone onReset={resetFinancialData} />
      </div>

      <AlertDialog open={!!pendingImport} onOpenChange={(open) => !open && setPendingImport(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore this backup?</AlertDialogTitle>
            <AlertDialogDescription>
              This replaces everything currently in MoreLifeOS: accounts, transactions, goals, and
              reviews, with the contents of the file you selected. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmImport}>Restore</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}


function SystemTimeZoneSection() {
  const { data, setData, loaded } = usePersonalOS();
  const [draft, setDraft] = useState("Africa/Nairobi");

  useEffect(() => {
    if (loaded) setDraft(data.calendar.timezone || "Africa/Nairobi");
  }, [loaded, data.calendar.timezone]);

  function saveTimezone() {
    const timezone = draft.trim();
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    } catch {
      toast.error("Enter a valid IANA time zone, such as Africa/Nairobi or Europe/London.");
      return;
    }
    setData((current) => ({
      ...current,
      calendar: { ...current.calendar, timezone },
    }));
    toast.success(`System time zone set to ${timezone}.`);
  }

  return (
    <section className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
      <h2 className="font-display text-base font-semibold">System time zone</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        This controls the day boundary and date calculations across Plan, reviews, routines and financial summaries.
        Default: East Africa Time (Africa/Nairobi, UTC+3). You can enter any valid IANA time zone.
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor="system-timezone">IANA time zone</Label>
          <Input
            id="system-timezone"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Africa/Nairobi"
            disabled={!loaded}
          />
          <p className="text-xs text-muted-foreground">Examples: Africa/Nairobi, Europe/London, America/New_York, Asia/Dubai, UTC.</p>
        </div>
        <Button onClick={saveTimezone} disabled={!loaded || !draft.trim()}>Save time zone</Button>
      </div>
    </section>
  );
}

function GoogleServicesSection() {
  const [status, setStatus] = useState<{ configured: boolean; connected: boolean; calendarAccess: boolean; loading: boolean; error?: string }>({
    configured: false, connected: false, calendarAccess: false, loading: true,
  });
  const [disconnecting, setDisconnecting] = useState(false);

  async function refreshStatus() {
    setStatus((current) => ({ ...current, loading: true, error: undefined }));
    try {
      const response = await fetch("/api/google-calendar", { credentials: "same-origin", cache: "no-store" });
      if (response.status === 401) {
        setStatus({
          configured: true,
          connected: false,
          calendarAccess: false,
          loading: false,
          error: "MoreLifeOS did not recognize this session. Sign in again, then check the connection.",
        });
        return;
      }
      if (!response.ok) {
        const details = await response.json().catch(() => null) as { code?: string; message?: string; error?: string } | null;
        const reason = [details?.code, details?.message || details?.error].filter(Boolean).join(": ")
          || `Calendar check returned HTTP ${response.status}.`;
        setStatus((current) => ({
          ...current,
          configured: true,
          connected: true,
          calendarAccess: false,
          loading: false,
          error: reason,
        }));
        return;
      }
      const data = await response.json() as { configured: boolean; connected: boolean; calendarAccess?: boolean };
      setStatus({ ...data, calendarAccess: Boolean(data.calendarAccess), loading: false });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown network error.";
      setStatus((current) => ({ ...current, loading: false, error: `Connection request failed: ${reason}` }));
    }
  }

  useEffect(() => { void refreshStatus(); }, []);

  async function connectGoogle() {
    try {
      const result = await authClient.linkSocial({
        provider: "google",
        scopes: [
          "https://www.googleapis.com/auth/calendar.events",
          "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
        ],
        callbackURL: "/settings?google=connected",
        errorCallbackURL: "/settings?google=error",
        disableRedirect: true,
      });
      if (result.error) {
        toast.error(result.error.message || "Google connection could not start.");
        return;
      }
      const destination = result.data?.url;
      if (destination) {
        window.location.assign(destination);
        return;
      }
      toast.error("Google did not return an authorization link. Check the OAuth configuration and try again.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Google connection could not start. Check your OAuth setup.");
    }
  }

  async function disconnectGoogle() {
    setDisconnecting(true);
    try {
      const response = await fetch("/api/google-calendar", { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) throw new Error("Disconnect failed.");
      toast.success("Google Calendar connection removed. You can reconnect when ready.");
      await refreshStatus();
    } catch {
      toast.error("Could not remove the Google Calendar connection.");
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-emerald/15 bg-surface-elevated p-6 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold">Connected services</h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Give MoreLifeOS access only to the Google services you choose. Calendar access is separate from signing in.
          </p>
        </div>
        <span className="rounded-full border border-emerald/20 bg-emerald/10 px-3 py-1 text-[10px] font-semibold text-emerald">Google workspace</span>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-border/70 bg-background/55 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-emerald" /> Google Calendar</div>
            <span className={status.calendarAccess ? "rounded-full bg-emerald/10 px-2.5 py-1 text-[10px] font-semibold text-emerald" : "rounded-full bg-muted px-2.5 py-1 text-[10px] font-semibold text-muted-foreground"}>
              {status.loading ? "Checking…" : status.error ? "Status unavailable" : !status.connected ? "Not connected" : status.calendarAccess ? "Access granted" : "Permission needed"}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Read and sync events across your accessible calendars, and create, update or delete events from Plan.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void refreshStatus()} disabled={status.loading || disconnecting}>
              {status.loading ? "Checking…" : "Check connection"}
            </Button>
            <Button size="sm" onClick={() => void connectGoogle()} disabled={status.loading || (!status.configured && !status.error) || disconnecting}>
              {!status.configured && !status.error ? "OAuth setup required" : status.connected ? "Reconnect / refresh permissions" : "Connect Google Calendar"}
            </Button>
            {status.connected && (
              <Button size="sm" variant="ghost" onClick={() => void disconnectGoogle()} disabled={disconnecting}>
                {disconnecting ? "Disconnecting…" : "Disconnect"}
              </Button>
            )}
            {status.connected && status.calendarAccess && (
              <Button size="sm" variant="outline" onClick={() => window.location.assign("/plan")}>Open Plan</Button>
            )}
          </div>
          {status.error && <p role="alert" className="mt-3 rounded-lg bg-coral/10 px-3 py-2 text-[11px] text-coral">{status.error}</p>}
          {!status.loading && !status.error && status.connected && status.calendarAccess && <p className="mt-3 text-[11px] text-emerald">Google account linked and Calendar API responded successfully. Open Plan and use “Sync today” to import today's events.</p>}
          {!status.error && !status.configured && <p className="mt-3 text-[11px] text-muted-foreground">Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel before connecting.</p>}
          {status.connected && !status.calendarAccess && <p className="mt-3 text-[11px] text-muted-foreground">Your Google account is linked, but Calendar permissions are missing. Choose “Reconnect / refresh permissions” and approve the requested access.</p>}
        </div>

        <div className="rounded-2xl border border-border/70 bg-background/55 p-4 opacity-80">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold"><Mail className="h-4 w-4 text-emerald" /> Gmail</div>
            <span className="rounded-full bg-muted px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">Phase 2</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Email search, message reading and drafting will be added after Calendar. Sending will always require your confirmation.
          </p>
          <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
            Gmail permissions are more sensitive and may require Google's app verification and, for restricted scopes, an independent security assessment.
          </p>
        </div>
      </div>
    </section>
  );
}

function AccountSection() {
  const { data: session } = useSession();
  const { syncStatus } = useFinance();

  if (!session) {
    return (
      <section className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
        <h2 className="font-display text-base font-semibold">Account</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          You're using MoreLifeOS without an account. Your data stays only in this browser. Log in
          to sync it across every device.
        </p>
        <Link
          to="/login"
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-ocean px-4 py-2 text-sm font-medium text-ocean-foreground hover:bg-ocean/90"
        >
          Log in or create an account
        </Link>
      </section>
    );
  }

  return (
    <section className="rounded-2xl bg-surface-elevated p-6 shadow-soft">
      <h2 className="font-display text-base font-semibold">Account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Logged in as <span className="font-medium text-foreground">{session.user.email}</span>. Your
        data syncs to the cloud.{" "}
        {syncStatus === "syncing"
          ? "syncing now"
          : syncStatus === "error"
            ? "sync error"
            : "up to date"}
        .
      </p>
      <Button variant="outline" className="mt-4" onClick={() => signOut()}>
        Log out
      </Button>
    </section>
  );
}

/**
 * Destructive actions, deliberately separated and visually distinct so
 * they can't be hit by accident while browsing settings.
 */
function DangerZone({ onReset }: { onReset: () => void }) {
  const [confirmText, setConfirmText] = useState("");

  return (
    <section className="rounded-2xl border border-coral/40 bg-coral/5 p-6">
      <h2 className="font-display text-base font-semibold text-coral">Danger zone</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Irreversible actions. Download a backup first if there's any chance you'll want this data
        back.
      </p>

      <div className="mt-4 flex flex-col gap-3 rounded-xl bg-surface-elevated p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-sm font-medium">Reset all data</div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Permanently deletes every account, transaction, goal, allocation, budget, recurring
            rule, income record, review and inbox item on this device and in the cloud. Your login
            stays intact.
          </p>
        </div>
        <AlertDialog onOpenChange={() => setConfirmText("")}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" className="shrink-0 gap-2">
              <Trash2 className="h-4 w-4" />
              Reset all data
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset all financial data?</AlertDialogTitle>
              <AlertDialogDescription>
                This wipes everything MoreLifeOS knows about your money and returns the app to a
                first-time state, including onboarding. It cannot be undone. Your account and login
                are not affected.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="reset-confirm">
                Type <span className="font-semibold">RESET</span> to confirm
              </Label>
              <Input
                id="reset-confirm"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="RESET"
                autoComplete="off"
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={confirmText.trim().toUpperCase() !== "RESET"}
                onClick={() => {
                  onReset();
                  toast.success("All financial data has been reset");
                }}
              >
                Reset everything
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </section>
  );
}
