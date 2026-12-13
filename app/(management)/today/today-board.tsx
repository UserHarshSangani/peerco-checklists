"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Cake,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileImage,
  HandHelping,
  Inbox,
  PartyPopper,
  Plane,
  RefreshCw,
  Users,
  Wallet,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { formatDateLabel, todayInKolkata } from "@/lib/date";
import { formatINR } from "@/lib/team/money";
import { getTeamSettings } from "@/lib/team/settings/get-team-settings";
import { checkState, clockIST, type AttendanceEvent } from "@/lib/team/engines/attendance";
import { coverageGaps, type CoverageGap, type StaffingMinimum } from "@/lib/team/engines/coverage";
import { balances as sumBalances, formatLeaveDays, splitPaid, type DayImpact } from "@/lib/team/engines/leave";
import { addDays, toMinutes, weekdayOf } from "@/lib/team/engines/time";
import {
  impactForRequest,
  impactSnapshot,
  isRosteredDuring,
  shiftsByDate,
  type ImpactRosterRow,
} from "@/lib/team/leave-impact";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { SkeletonList } from "@/components/ui/skeleton";
import { StatusPill, type PillTone } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { Field, TextInput } from "@/components/team/fields";
import { dateRangeLabel } from "@/app/me/my-leave";
import { skillLabel } from "../team/shifts/minimums-tab";
import { ApproveAdvanceModal, type AdvanceToDecide } from "../team/advances/approve-advance-modal";
import { decideAdvance, RejectAdvanceModal } from "../team/advances/advances-board";

type Person = { id: string; name: string };
type Profile = { staff_id: string; date_of_birth: string | null; joining_date: string | null };
type LeaveRow = {
  id: string;
  staff_id: string;
  leave_type_id: string;
  from_date: string;
  to_date: string;
  leaving_at: string | null;
  reason: string | null;
  proof_path: string | null;
  status: "pending" | "approved";
  requested_minutes: number | null;
  created_at: string;
};
type LeaveTypeRow = { id: string; name: string; paid: boolean };
type AdvanceRow = { id: string; staff_id: string; amount_paise: number; reason: string | null; created_at: string };
type BankRow = { id: string; staff_id: string; account_holder_name: string; account_last4: string; ifsc: string; requested_at: string };
type EventRow = AttendanceEvent & { staff_id: string; business_date: string };
type CoverRow = {
  id: string;
  business_date: string;
  role_skill: string;
  slot_start: string;
  slot_end: string;
  status: "open" | "escalated";
  created_at: string;
};

type Data = {
  people: Person[];
  profiles: Profile[];
  leaveTypes: LeaveTypeRow[];
  pendingLeave: LeaveRow[];
  approvedLeave: LeaveRow[];
  balances: Map<string, Map<string, number>>;
  roster: ImpactRosterRow[];
  minimums: StaffingMinimum[];
  todayEvents: EventRow[];
  toConfirm: EventRow[];
  bank: BankRow[];
  advances: AdvanceRow[];
  maxAdvanceMonths: number;
  cover: CoverRow[];
  proofs: Record<string, string>;
  dayMinutes: number;
  graceMinutes: number;
};

type Approval =
  | { kind: "leave"; at: string; row: LeaveRow }
  | { kind: "bank"; at: string; row: BankRow }
  | { kind: "advance"; at: string; row: AdvanceRow }
  | { kind: "checkout"; at: string; row: EventRow }
  | { kind: "cover"; at: string; row: CoverRow };

type Reject = { kind: "leave" | "bank"; id: string; name: string };

type FloorState = "in" | "done" | "late" | "due" | "leave" | "off";

const FLOOR_TONE: Record<FloorState, PillTone> = {
  in: "success",
  done: "neutral",
  late: "danger",
  due: "info",
  leave: "info",
  off: "neutral",
};

const WEEK_DAYS = 7;

export function TodayBoard({ outletId }: { outletId: string }) {
  const { t } = useLanguage();
  const { showError, showSuccess } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const today = todayInKolkata();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reject, setReject] = useState<Reject | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [advanceDialog, setAdvanceDialog] = useState<{ kind: "approve" | "reject"; advance: AdvanceToDecide } | null>(null);

  const load = useCallback(async () => {
    const weekEnd = addDays(today, WEEK_DAYS);
    const weekAgo = addDays(today, -7);
    const [staffRes, profileRes, typesRes, leaveRes, ledgerRes, minimumsRes, eventsRes, confirmRes, bankRes, coverRes, advanceRes] = await Promise.all([
      supabase.from("staff").select("id, name").eq("outlet_id", outletId).eq("active", true).order("name"),
      supabase.from("staff_profiles").select("staff_id, date_of_birth, joining_date").eq("outlet_id", outletId),
      supabase.from("leave_types").select("id, name, paid").eq("outlet_id", outletId),
      supabase
        .from("leave_requests")
        .select("id, staff_id, leave_type_id, from_date, to_date, leaving_at, reason, proof_path, status, requested_minutes, created_at")
        .eq("outlet_id", outletId)
        .or(`status.eq.pending,and(status.eq.approved,to_date.gte.${today},from_date.lte.${addDays(today, 62)})`)
        .order("from_date"),
      supabase.from("leave_ledger").select("staff_id, leave_type_id, delta_minutes").eq("outlet_id", outletId),
      supabase.from("staffing_minimums").select("role_skill, weekday, slot_start, slot_end, min_count").eq("outlet_id", outletId),
      supabase.from("attendance_events").select("id, staff_id, business_date, kind, at, status, source").eq("outlet_id", outletId).eq("business_date", today).order("at"),
      supabase
        .from("attendance_events")
        .select("id, staff_id, business_date, kind, at, status, source")
        .eq("outlet_id", outletId)
        .eq("status", "needs_confirmation")
        .gte("business_date", weekAgo)
        .order("at"),
      // Only people allowed to see pay get rows back here; for everyone else this is simply empty.
      supabase
        .from("staff_bank_change_requests")
        .select("id, staff_id, account_holder_name, account_last4, ifsc, requested_at")
        .eq("outlet_id", outletId)
        .eq("status", "pending")
        .order("requested_at"),
      supabase
        .from("cover_requests")
        .select("id, business_date, role_skill, slot_start, slot_end, status, created_at")
        .eq("outlet_id", outletId)
        .in("status", ["open", "escalated"])
        .gte("business_date", today)
        .order("business_date"),
      // Like bank changes, only people who can see pay get advance rows.
      supabase
        .from("advances")
        .select("id, staff_id, amount_paise, reason, created_at")
        .eq("outlet_id", outletId)
        .eq("status", "pending")
        .order("created_at"),
    ]);
    const failed = [staffRes, profileRes, typesRes, leaveRes, ledgerRes, minimumsRes, eventsRes, confirmRes, coverRes].find((r) => r.error);
    if (failed?.error) return showError(t("team.today.loadError", { error: failed.error.message }));

    const leave = (leaveRes.data ?? []) as LeaveRow[];
    const pendingLeave = leave.filter((r) => r.status === "pending");
    const approvedLeave = leave.filter((r) => r.status === "approved");

    // Roster for the week ahead, stretched to cover every pending request (capped at ~2 months).
    let from = today;
    let to = weekEnd;
    for (const r of pendingLeave) {
      if (r.from_date < from) from = r.from_date;
      if (r.to_date > to) to = r.to_date;
    }
    if (to > addDays(from, 62)) to = addDays(from, 62);
    const rosterRes = await supabase
      .from("roster_entries")
      .select("staff_id, business_date, kind, segments, extended_until, role_skill")
      .eq("outlet_id", outletId)
      .gte("business_date", from)
      .lte("business_date", to);
    if (rosterRes.error) return showError(t("team.today.loadError", { error: rosterRes.error.message }));

    const proofPaths = pendingLeave.map((r) => r.proof_path).filter((p): p is string => Boolean(p));
    const proofs: Record<string, string> = {};
    if (proofPaths.length) {
      const { data: signed } = await supabase.storage.from("staff-documents").createSignedUrls(proofPaths, 3600);
      for (const d of signed ?? []) if (d.path && d.signedUrl) proofs[d.path] = d.signedUrl;
    }

    let dayMinutes = 480;
    let graceMinutes = 10;
    let maxAdvanceMonths = 3;
    try {
      const settings = await getTeamSettings(supabase, outletId);
      dayMinutes = settings["hours.standard_shift_minutes"];
      graceMinutes = settings["attendance.grace_minutes"];
      maxAdvanceMonths = settings["advances.max_recovery_months"];
    } catch {
      // Defaults are fine for display if settings can't be read.
    }

    setData({
      people: (staffRes.data ?? []) as Person[],
      profiles: (profileRes.data ?? []) as Profile[],
      leaveTypes: (typesRes.data ?? []) as LeaveTypeRow[],
      pendingLeave,
      approvedLeave,
      balances: sumBalances((ledgerRes.data ?? []) as { staff_id: string; leave_type_id: string; delta_minutes: number }[]),
      roster: (rosterRes.data ?? []) as ImpactRosterRow[],
      minimums: (minimumsRes.data ?? []).map((m) => ({
        skill: m.role_skill as string,
        weekday: m.weekday as number | null,
        slotStart: (m.slot_start as string).slice(0, 5),
        slotEnd: (m.slot_end as string).slice(0, 5),
        minCount: m.min_count as number,
      })),
      todayEvents: (eventsRes.data ?? []) as EventRow[],
      toConfirm: (confirmRes.data ?? []) as EventRow[],
      bank: bankRes.error ? [] : ((bankRes.data ?? []) as BankRow[]),
      advances: advanceRes.error ? [] : ((advanceRes.data ?? []) as AdvanceRow[]),
      maxAdvanceMonths,
      cover: (coverRes.data ?? []) as CoverRow[],
      proofs,
      dayMinutes,
      graceMinutes,
    });
  }, [supabase, outletId, today, showError, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the outlet's day
    void load();
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function decide(key: string, fn: string, args: Record<string, unknown>, success: TranslationKey, reasonPrefix: string) {
    setBusy(key);
    const { data: reply, error } = await supabase.rpc(fn, args);
    setBusy(null);
    const result = reply as { ok: boolean; reason?: string } | null;
    if (error || !result?.ok) {
      showError(result?.reason ? t(`${reasonPrefix}${result.reason}` as TranslationKey) : t("team.common.saveError", { error: error?.message ?? "" }));
      return false;
    }
    showSuccess(t(success));
    setReject(null);
    void load();
    return true;
  }

  async function runAdvance(args: Parameters<typeof decideAdvance>[2], success: TranslationKey) {
    const result = await decideAdvance(supabase, t, args);
    if (!result.ok) {
      showError(result.message);
      return false;
    }
    showSuccess(t(success));
    setAdvanceDialog(null);
    void load();
    return true;
  }

  if (!data) {
    return (
      <main className="flex-1 p-4 sm:p-6">
        <h1 className="page-title mb-4">{t("team.today.heading")}</h1>
        <SkeletonList rows={4} rowClassName="h-24" />
      </main>
    );
  }

  const nameOf = (id: string) => data.people.find((p) => p.id === id)?.name ?? t("team.today.someone");
  const days = (m: number) => formatLeaveDays(m, data.dayMinutes);

  // ---- Approvals ----
  const approvals: Approval[] = [
    ...data.pendingLeave.map((row) => ({ kind: "leave" as const, at: row.created_at, row })),
    ...data.bank.map((row) => ({ kind: "bank" as const, at: row.requested_at, row })),
    ...data.advances.map((row) => ({ kind: "advance" as const, at: row.created_at, row })),
    ...data.toConfirm.map((row) => ({ kind: "checkout" as const, at: row.at, row })),
    ...data.cover.filter((row) => row.status === "escalated").map((row) => ({ kind: "cover" as const, at: row.created_at, row })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  // ---- Today on the floor ----
  const nowMinute = toMinutes(clockIST(new Date().toISOString()));
  const awayToday = (staffId: string) =>
    data.approvedLeave.find((r) => r.staff_id === staffId && r.from_date <= today && r.to_date >= today) ?? null;
  const floor = data.people
    .map((person) => {
      const roster = data.roster.find((e) => e.staff_id === person.id && e.business_date === today) ?? null;
      const leave = awayToday(person.id);
      const events = data.todayEvents.filter((e) => e.staff_id === person.id && e.status !== "void");
      const state = checkState(events);
      const firstIn = events.find((e) => e.kind === "in");
      const lastOut = [...events].reverse().find((e) => e.kind === "out");
      const start = roster?.kind === "work" && roster.segments[0] ? roster.segments[0].start : null;
      let status: FloorState;
      let detail = "";
      if (state === "in") {
        status = "in";
        detail = t("team.today.since", { time: firstIn ? clockIST(firstIn.at) : "" });
      } else if (state === "out") {
        status = "done";
        detail = t("team.today.leftAt", { time: lastOut ? clockIST(lastOut.at) : "" });
      } else if (leave && !leave.leaving_at) {
        status = "leave";
      } else if (!roster || roster.kind === "weekly_off") {
        status = "off";
        if (!roster) detail = t("team.roster.notRostered");
      } else if (start && nowMinute > toMinutes(start) + data.graceMinutes) {
        status = "late";
        detail = t("team.today.lateBy", { minutes: nowMinute - toMinutes(start) });
      } else {
        status = "due";
        detail = start ? t("team.today.dueAt", { time: start }) : "";
      }
      return { person, status, detail, start };
    })
    .sort((a, b) => floorOrder(a.status) - floorOrder(b.status) || (a.start ?? "").localeCompare(b.start ?? ""));

  const rostered = floor.filter((f) => f.status !== "off" && f.status !== "leave").length;
  const inNow = floor.filter((f) => f.status === "in").length;
  const late = floor.filter((f) => f.status === "late").length;

  const shifts = shiftsByDate(data.roster, data.approvedLeave);
  const gapsOn = (date: string): CoverageGap[] => coverageGaps(shifts.get(date) ?? [], data.minimums, weekdayOf(date));
  const todayGaps = gapsOn(today);

  // ---- Week ahead ----
  const week = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(today, i + 1)).map((date) => {
    const onLeave = data.approvedLeave.filter((r) => r.from_date <= date && r.to_date >= date).map((r) => nameOf(r.staff_id));
    const off = data.roster.filter((e) => e.business_date === date && e.kind === "weekly_off").map((e) => nameOf(e.staff_id));
    const monthDay = date.slice(5);
    const birthdays = data.profiles.filter((p) => p.date_of_birth?.slice(5) === monthDay).map((p) => nameOf(p.staff_id));
    const anniversaries = data.profiles
      .filter((p) => p.joining_date && p.joining_date.slice(5) === monthDay && p.joining_date.slice(0, 4) < date.slice(0, 4))
      .map((p) => ({ name: nameOf(p.staff_id), years: Number(date.slice(0, 4)) - Number(p.joining_date!.slice(0, 4)) }));
    const openCover = data.cover.filter((c) => c.business_date === date);
    const rosteredCount = data.roster.filter((e) => e.business_date === date && e.kind === "work").length;
    return { date, onLeave, off, birthdays, anniversaries, openCover, gaps: rosteredCount ? gapsOn(date) : [], rosteredCount };
  });

  const gapText = (g: CoverageGap) => t("team.leave.gap", { skill: skillLabel(g.skill), short: g.short, start: g.start, end: g.end });

  return (
    <main className="flex-1 p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title mb-1">{t("team.today.heading")}</h1>
          <p className="text-sm text-muted">{formatDateLabel(today)}</p>
        </div>
        <Button variant="secondary" className="min-h-[44px]" disabled={refreshing} onClick={() => void refresh()}>
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          {t("team.today.refresh")}
        </Button>
      </div>

      <div className="mb-6 grid max-w-5xl grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Inbox} label={t("team.today.statWaiting")} value={String(approvals.length)} tone={approvals.length ? "warning" : "neutral"} />
        <Stat icon={Users} label={t("team.today.statIn")} value={`${inNow}/${rostered}`} tone="neutral" />
        <Stat icon={Clock} label={t("team.today.statLate")} value={String(late)} tone={late ? "danger" : "neutral"} />
        <Stat icon={AlertTriangle} label={t("team.today.statGaps")} value={String(todayGaps.length)} tone={todayGaps.length ? "danger" : "neutral"} />
      </div>

      <div className="grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Approvals */}
        <section className="min-w-0">
          <SectionHeading icon={Inbox} title={t("team.today.approvals")} count={approvals.length} />
          {approvals.length === 0 ? (
            <EmptyState title={t("team.today.allClear")} description={t("team.today.allClearHint")} />
          ) : (
            <div className="flex flex-col gap-3">
              {approvals.map((item) => {
                if (item.kind === "leave") {
                  const r = item.row;
                  const type = data.leaveTypes.find((x) => x.id === r.leave_type_id);
                  const balance = data.balances.get(r.staff_id)?.get(r.leave_type_id) ?? 0;
                  const minutes = r.requested_minutes ?? 0;
                  const split = splitPaid(minutes, balance, type?.paid ?? false);
                  const impact: DayImpact[] = impactForRequest(r, data.roster, data.approvedLeave, data.minimums);
                  const isRostered = isRosteredDuring(r, data.roster);
                  return (
                    <Card key={`leave-${r.id}`}>
                      <ItemHeader icon={Plane} kind={t("team.today.kind.leave")} name={nameOf(r.staff_id)} />
                      <p className="text-sm text-text">
                        {type?.name} · {dateRangeLabel(r.from_date, r.to_date)}
                        {r.leaving_at && ` · ${t("team.leave.halfDayLeaving", { time: r.leaving_at.slice(0, 5) })}`}
                      </p>
                      {r.reason && <p className="text-sm text-muted">“{r.reason}”</p>}
                      <p className="mt-1 text-sm text-text">
                        {t("team.leave.uses", { days: days(minutes) })}{" "}
                        {type?.paid && t("team.leave.balanceLine", { type: type.name, days: days(Math.max(0, balance)) })}
                      </p>
                      {split.unpaid > 0 && (
                        <p className="text-sm text-warning-fg">{t("team.leave.paidUnpaid", { paid: days(split.paid), unpaid: days(split.unpaid) })}</p>
                      )}
                      {isRostered && impact.length > 0 ? (
                        <ul className="mt-2 flex flex-col gap-1 rounded-xl border border-border p-2 text-sm">
                          {impact.map((day) => (
                            <li key={day.date} className="flex items-start gap-2 text-danger-fg">
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>
                                {formatDateLabel(day.date)}: {day.newGaps.map(gapText).join("; ")}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 flex items-center gap-2 text-sm text-success-fg">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          {isRostered ? t("team.leave.noImpact") : t("team.leave.notRostered")}
                        </p>
                      )}
                      {r.proof_path && data.proofs[r.proof_path] && (
                        <a
                          href={data.proofs[r.proof_path]}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-accent"
                        >
                          <FileImage className="h-4 w-4" aria-hidden="true" />
                          {t("team.leave.viewProof")}
                        </a>
                      )}
                      <Actions>
                        <Button variant="secondary" className="flex-1" disabled={busy === r.id} onClick={() => setReject({ kind: "leave", id: r.id, name: nameOf(r.staff_id) })}>
                          {t("team.leave.reject")}
                        </Button>
                        <Button
                          className="flex-1"
                          disabled={busy === r.id}
                          onClick={() =>
                            void decide(
                              r.id,
                              "team_decide_leave",
                              { p_request: r.id, p_approve: true, p_note: null, p_impact: impactSnapshot(impact) },
                              "team.leave.approved",
                              "team.leave.reason.",
                            )
                          }
                        >
                          {t("team.leave.approve")}
                        </Button>
                      </Actions>
                    </Card>
                  );
                }
                if (item.kind === "bank") {
                  const r = item.row;
                  return (
                    <Card key={`bank-${r.id}`}>
                      <ItemHeader icon={Banknote} kind={t("team.today.kind.bank")} name={nameOf(r.staff_id)} />
                      <p className="text-sm text-text">
                        {t("team.today.bankLine", { holder: r.account_holder_name, last4: r.account_last4, ifsc: r.ifsc })}
                      </p>
                      <p className="text-sm text-muted">{t("team.today.bankHint")}</p>
                      <Actions>
                        <Button variant="secondary" className="flex-1" disabled={busy === r.id} onClick={() => setReject({ kind: "bank", id: r.id, name: nameOf(r.staff_id) })}>
                          {t("team.bankRequest.reject")}
                        </Button>
                        <Button
                          className="flex-1"
                          disabled={busy === r.id}
                          onClick={() =>
                            void decide(r.id, "team_decide_bank_change", { p_request: r.id, p_approve: true, p_note: null }, "team.bankRequest.approved", "team.today.bankReason.")
                          }
                        >
                          {t("team.bankRequest.approve")}
                        </Button>
                      </Actions>
                    </Card>
                  );
                }
                if (item.kind === "advance") {
                  const r = item.row;
                  const advance: AdvanceToDecide = { id: r.id, name: nameOf(r.staff_id), amount_paise: r.amount_paise, created_at: r.created_at };
                  return (
                    <Card key={`advance-${r.id}`}>
                      <ItemHeader icon={Wallet} kind={t("team.today.kind.advance")} name={nameOf(r.staff_id)} />
                      <p className="text-sm text-text">
                        {t("team.today.advanceLine", { amount: formatINR(r.amount_paise), date: formatDateLabel(r.created_at.slice(0, 10)) })}
                      </p>
                      {r.reason && <p className="text-sm text-muted">“{r.reason}”</p>}
                      <Actions>
                        <Button variant="secondary" className="flex-1" onClick={() => setAdvanceDialog({ kind: "reject", advance })}>
                          {t("team.leave.reject")}
                        </Button>
                        <Button className="flex-1" onClick={() => setAdvanceDialog({ kind: "approve", advance })}>
                          {t("team.leave.approve")}
                        </Button>
                      </Actions>
                    </Card>
                  );
                }
                if (item.kind === "checkout") {
                  const e = item.row;
                  return (
                    <Card key={`checkout-${e.id}`}>
                      <ItemHeader icon={Clock} kind={t("team.today.kind.checkout")} name={nameOf(e.staff_id)} />
                      <p className="text-sm text-text">{t("team.today.checkoutLine", { date: formatDateLabel(e.business_date), time: clockIST(e.at) })}</p>
                      <Actions>
                        <Link
                          href="/team/attendance"
                          className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-2xl px-5 text-base font-semibold text-text ring-1 ring-border hover:bg-border/40"
                        >
                          {t("team.attendance.change")}
                        </Link>
                        <Button
                          className="flex-1"
                          disabled={busy === e.id}
                          onClick={() => void decide(e.id, "team_confirm_attendance_event", { p_event: e.id }, "team.common.saved", "team.attendance.reason.")}
                        >
                          {t("team.attendance.confirmAt", { time: clockIST(e.at) })}
                        </Button>
                      </Actions>
                    </Card>
                  );
                }
                const c = item.row;
                return (
                  <Card key={`cover-${c.id}`}>
                    <ItemHeader icon={HandHelping} kind={t("team.today.kind.cover")} name={skillLabel(c.role_skill)} />
                    <p className="text-sm text-text">
                      {t("team.today.coverLine", { date: formatDateLabel(c.business_date), start: c.slot_start.slice(0, 5), end: c.slot_end.slice(0, 5) })}
                    </p>
                    <Actions>
                      <LinkButton href="/team/cover">{t("team.today.openCover")}</LinkButton>
                    </Actions>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* Today on the floor */}
        <section className="min-w-0">
          <SectionHeading icon={Users} title={t("team.today.floor")} />
          {todayGaps.length > 0 && (
            <Card className="mb-3 ring-2 ring-danger/40">
              <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-danger-fg">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                {t("team.today.shortToday")}
              </p>
              <ul className="mb-2 flex flex-col gap-1 text-sm text-text">
                {todayGaps.map((g) => (
                  <li key={`${g.skill}-${g.start}`}>{gapText(g)}</li>
                ))}
              </ul>
              <LinkButton href="/team/cover">{t("team.today.askCover")}</LinkButton>
            </Card>
          )}
          {floor.length === 0 ? (
            <EmptyState title={t("team.roster.noStaff")} />
          ) : (
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {floor.map(({ person, status, detail }) => (
                  <li key={person.id} className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-text">{person.name}</span>
                      {detail && <span className="block text-xs text-muted">{detail}</span>}
                    </span>
                    <StatusPill tone={FLOOR_TONE[status]}>{t(`team.today.state.${status}` as TranslationKey)}</StatusPill>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Link href="/team/attendance" className="mt-2 inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-accent">
            {t("team.today.fullAttendance")}
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      </div>

      {/* Week ahead */}
      <section className="mt-6 max-w-5xl">
        <SectionHeading icon={CalendarDays} title={t("team.today.week")} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {week.map((d) => {
            const quiet =
              !d.onLeave.length && !d.birthdays.length && !d.anniversaries.length && !d.openCover.length && !d.gaps.length;
            return (
              <Card key={d.date}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="font-semibold text-text">{formatDateLabel(d.date)}</p>
                  {d.rosteredCount === 0 ? (
                    <StatusPill tone="warning">{t("team.today.noRoster")}</StatusPill>
                  ) : d.gaps.length ? (
                    <StatusPill tone="danger">{t("team.today.gapsCount", { count: d.gaps.length })}</StatusPill>
                  ) : (
                    <StatusPill tone="success">{t("team.today.covered")}</StatusPill>
                  )}
                </div>
                <ul className="flex flex-col gap-1 text-sm text-text">
                  {d.gaps.map((g) => (
                    <li key={`${g.skill}-${g.start}`} className="flex items-start gap-2 text-danger-fg">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      {gapText(g)}
                    </li>
                  ))}
                  {d.onLeave.length > 0 && (
                    <WeekLine icon={Plane}>{t("team.today.onLeave", { names: d.onLeave.join(", ") })}</WeekLine>
                  )}
                  {d.off.length > 0 && <WeekLine icon={Users}>{t("team.today.offList", { names: d.off.join(", ") })}</WeekLine>}
                  {d.openCover.map((c) => (
                    <WeekLine key={c.id} icon={HandHelping}>
                      {t("team.today.coverOpen", { skill: skillLabel(c.role_skill), start: c.slot_start.slice(0, 5), end: c.slot_end.slice(0, 5) })}
                    </WeekLine>
                  ))}
                  {d.birthdays.map((name) => (
                    <WeekLine key={`b-${name}`} icon={Cake}>
                      {t("team.today.birthday", { name })}
                    </WeekLine>
                  ))}
                  {d.anniversaries.map((a) => (
                    <WeekLine key={`a-${a.name}`} icon={PartyPopper}>
                      {t("team.today.anniversary", { name: a.name, years: a.years })}
                    </WeekLine>
                  ))}
                  {quiet && d.rosteredCount > 0 && <li className="text-muted">{t("team.today.quiet")}</li>}
                </ul>
              </Card>
            );
          })}
        </div>
      </section>

      {advanceDialog?.kind === "approve" && (
        <ApproveAdvanceModal
          advance={advanceDialog.advance}
          maxMonths={data.maxAdvanceMonths}
          onClose={() => setAdvanceDialog(null)}
          onSubmit={(months, paidOn, note) =>
            runAdvance({ p_advance: advanceDialog.advance.id, p_approve: true, p_months: months, p_paid_on: paidOn, p_note: note }, "team.advance.approved")
          }
        />
      )}
      {advanceDialog?.kind === "reject" && (
        <RejectAdvanceModal
          advance={advanceDialog.advance}
          onClose={() => setAdvanceDialog(null)}
          onSubmit={(note) => runAdvance({ p_advance: advanceDialog.advance.id, p_approve: false, p_note: note }, "team.advance.rejected")}
        />
      )}
      {reject && (
        <RejectModal
          name={reject.name}
          onClose={() => setReject(null)}
          onSubmit={(note) =>
            reject.kind === "leave"
              ? decide(reject.id, "team_decide_leave", { p_request: reject.id, p_approve: false, p_note: note, p_impact: null }, "team.leave.rejected", "team.leave.reason.")
              : decide(reject.id, "team_decide_bank_change", { p_request: reject.id, p_approve: false, p_note: note }, "team.bankRequest.rejected", "team.today.bankReason.")
          }
        />
      )}
    </main>
  );
}

function floorOrder(state: FloorState): number {
  return ["late", "due", "in", "done", "leave", "off"].indexOf(state);
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Inbox; label: string; value: string; tone: "warning" | "danger" | "neutral" }) {
  const color = tone === "danger" ? "text-danger-fg" : tone === "warning" ? "text-warning-fg" : "text-text";
  return (
    <Card>
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
        <Icon className="h-4 w-4" aria-hidden="true" />
        {label}
      </p>
      <p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p>
    </Card>
  );
}

function SectionHeading({ icon: Icon, title, count }: { icon: typeof Inbox; title: string; count?: number }) {
  return (
    <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
      <Icon className="h-4 w-4" aria-hidden="true" />
      {title}
      {!!count && <span className="rounded-full bg-accent px-2 text-xs text-accent-fg">{count}</span>}
    </h2>
  );
}

function ItemHeader({ icon: Icon, kind, name }: { icon: typeof Inbox; kind: string; name: string }) {
  return (
    <div className="mb-1 flex items-center gap-2">
      <Icon className="h-4 w-4 text-accent" aria-hidden="true" />
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{kind}</span>
      <span className="truncate font-semibold text-text">{name}</span>
    </div>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 flex gap-3">{children}</div>;
}

function LinkButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-accent px-5 text-base font-semibold text-accent-fg hover:bg-accent-pressed"
    >
      {children}
    </Link>
  );
}

function WeekLine({ icon: Icon, children }: { icon: typeof Inbox; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

function RejectModal({ name, onClose, onSubmit }: { name: string; onClose: () => void; onSubmit: (note: string) => Promise<boolean> }) {
  const { t } = useLanguage();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t("team.today.rejectFor", { name })} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onSubmit(note.trim());
          setBusy(false);
        }}
      >
        <Field label={t("team.leave.rejectReason")} htmlFor="today-reject-note">
          <TextInput id="today-reject-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} required autoFocus />
        </Field>
        <div className="flex gap-3">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
            {t("team.common.cancel")}
          </Button>
          <Button type="submit" variant="danger" className="flex-1" disabled={busy || !note.trim()}>
            {t("team.leave.reject")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

