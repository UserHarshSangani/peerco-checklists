"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { formatDateLabel } from "@/lib/date";
import { formatINR } from "@/lib/team/money";
import { outstandingPaise } from "@/lib/team/engines/advances";
import { getTeamSettings } from "@/lib/team/settings/get-team-settings";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { SkeletonList } from "@/components/ui/skeleton";
import { StatusPill, type PillTone } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { Field, TextInput } from "@/components/team/fields";
import { monthLabel, type MyAdvanceRow } from "@/app/me/my-advance";
import { ApproveAdvanceModal, type AdvanceToDecide } from "./approve-advance-modal";

type Row = MyAdvanceRow & { staff_id: string; cap_paise_at_request: number | null; decided_at: string | null };
type Recovery = { advance_id: string; amount_paise: number };

const TONE: Record<Row["status"], PillTone> = {
  pending: "warning",
  approved: "info",
  rejected: "danger",
  cancelled: "neutral",
  recovered: "success",
};

/** Run an advance decision and turn the reply into a toast. Shared with the Today inbox. */
export async function decideAdvance(
  supabase: ReturnType<typeof createClient>,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
  args: { p_advance: string; p_approve: boolean; p_months?: number; p_paid_on?: string; p_note?: string },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await supabase.rpc("team_decide_advance", args);
  const reply = data as { ok: boolean; reason?: string; max_months?: number } | null;
  if (error || !reply?.ok) {
    return {
      ok: false,
      message: reply?.reason
        ? t(`team.advance.reason.${reply.reason}` as TranslationKey, { months: reply.max_months ?? "" })
        : t("team.common.saveError", { error: error?.message ?? "" }),
    };
  }
  return { ok: true };
}

export function AdvancesBoard({ outletId }: { outletId: string }) {
  const { t } = useLanguage();
  const { showError, showSuccess } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [recovered, setRecovered] = useState<Record<string, number[]>>({});
  const [maxMonths, setMaxMonths] = useState(3);
  const [approve, setApprove] = useState<AdvanceToDecide | null>(null);
  const [reject, setReject] = useState<AdvanceToDecide | null>(null);

  const load = useCallback(async () => {
    const [advRes, staffRes, recRes] = await Promise.all([
      supabase
        .from("advances")
        .select("id, staff_id, amount_paise, reason, status, paid_on, decision_note, recovery_schedule, created_at, cap_paise_at_request, decided_at")
        .eq("outlet_id", outletId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase.from("staff").select("id, name").eq("outlet_id", outletId),
      supabase.from("advance_recoveries").select("advance_id, amount_paise").eq("outlet_id", outletId),
    ]);
    const failed = [advRes, staffRes, recRes].find((r) => r.error);
    if (failed?.error) return showError(t("team.advance.loadError", { error: failed.error.message }));
    setNames(Object.fromEntries((staffRes.data ?? []).map((s) => [s.id, s.name])));
    const rec: Record<string, number[]> = {};
    for (const r of (recRes.data ?? []) as Recovery[]) (rec[r.advance_id] ??= []).push(r.amount_paise);
    setRecovered(rec);
    setRows((advRes.data ?? []) as Row[]);
    try {
      setMaxMonths((await getTeamSettings(supabase, outletId))["advances.max_recovery_months"]);
    } catch {
      // Keep the default.
    }
  }, [supabase, outletId, showError, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the outlet's advances
    void load();
  }, [load]);

  async function run(args: Parameters<typeof decideAdvance>[2], success: TranslationKey) {
    const result = await decideAdvance(supabase, t, args);
    if (!result.ok) {
      showError(result.message);
      return false;
    }
    showSuccess(t(success));
    setApprove(null);
    setReject(null);
    void load();
    return true;
  }

  if (!rows) {
    return (
      <main className="flex-1 p-4 sm:p-6">
        <h1 className="page-title mb-4">{t("team.advance.heading")}</h1>
        <SkeletonList />
      </main>
    );
  }

  const nameOf = (id: string) => names[id] ?? "";
  const toDecide = (r: Row): AdvanceToDecide => ({ id: r.id, name: nameOf(r.staff_id), amount_paise: r.amount_paise, created_at: r.created_at });
  const pending = rows.filter((r) => r.status === "pending");
  const open = rows.filter((r) => r.status === "approved");
  const history = rows.filter((r) => r.status !== "pending" && r.status !== "approved");
  const totalOut = open.reduce((sum, r) => sum + outstandingPaise(r.amount_paise, recovered[r.id] ?? []), 0);

  return (
    <main className="flex-1 p-4 sm:p-6">
      <h1 className="page-title mb-1">{t("team.advance.heading")}</h1>
      <p className="mb-4 max-w-3xl text-sm text-muted">{t("team.advance.intro", { months: maxMonths })}</p>

      <section className="mb-6 max-w-3xl">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t("team.advance.waiting")}</h2>
        {pending.length === 0 ? (
          <EmptyState title={t("team.advance.noneWaiting")} description={t("team.advance.payOnlyHint")} />
        ) : (
          <div className="flex flex-col gap-3">
            {pending.map((r) => (
              <Card key={r.id}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-text">{nameOf(r.staff_id)}</p>
                  <p className="text-lg font-semibold text-text">{formatINR(r.amount_paise)}</p>
                </div>
                <p className="text-sm text-muted">
                  {t("team.advance.askedOn", { date: formatDateLabel(r.created_at.slice(0, 10)) })}
                  {r.cap_paise_at_request !== null && ` · ${t("team.advance.limitThen", { amount: formatINR(r.cap_paise_at_request) })}`}
                </p>
                {r.reason && <p className="text-sm text-text">“{r.reason}”</p>}
                <div className="mt-3 flex gap-3">
                  <Button variant="secondary" className="flex-1" onClick={() => setReject(toDecide(r))}>
                    {t("team.leave.reject")}
                  </Button>
                  <Button className="flex-1" onClick={() => setApprove(toDecide(r))}>
                    {t("team.leave.approve")}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="mb-6 max-w-3xl">
        <h2 className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
          <span>{t("team.advance.beingRepaid")}</span>
          {open.length > 0 && <span className="normal-case">{t("team.advance.totalOut", { amount: formatINR(totalOut) })}</span>}
        </h2>
        {open.length === 0 ? (
          <EmptyState title={t("team.advance.noneOpen")} />
        ) : (
          <div className="flex flex-col gap-3">
            {open.map((r) => {
              const left = outstandingPaise(r.amount_paise, recovered[r.id] ?? []);
              return (
                <Card key={r.id}>
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold text-text">{nameOf(r.staff_id)}</p>
                    <p className="text-sm text-text">{t("team.advance.leftOf", { left: formatINR(left), amount: formatINR(r.amount_paise) })}</p>
                  </div>
                  {r.paid_on && <p className="text-sm text-muted">{t("team.advance.paidOn", { date: formatDateLabel(r.paid_on) })}</p>}
                  <p className="mt-1 text-sm text-text">
                    {r.recovery_schedule.map((p) => `${monthLabel(p.month)} ${formatINR(p.paise)}`).join(" · ")}
                  </p>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {history.length > 0 && (
        <section className="max-w-3xl">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t("team.advance.history")}</h2>
          <Card className="p-0">
            <ul className="divide-y divide-border">
              {history.map((r) => (
                <li key={r.id} className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                  <span className="text-text">
                    {nameOf(r.staff_id)} · {formatINR(r.amount_paise)} · {formatDateLabel(r.created_at.slice(0, 10))}
                  </span>
                  <StatusPill tone={TONE[r.status]}>{t(`team.advance.status.${r.status}` as TranslationKey)}</StatusPill>
                  {r.decision_note && <span className="w-full text-xs text-muted">“{r.decision_note}”</span>}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {approve && (
        <ApproveAdvanceModal
          advance={approve}
          maxMonths={maxMonths}
          onClose={() => setApprove(null)}
          onSubmit={(months, paidOn, note) =>
            run({ p_advance: approve.id, p_approve: true, p_months: months, p_paid_on: paidOn, p_note: note }, "team.advance.approved")
          }
        />
      )}
      {reject && <RejectAdvanceModal advance={reject} onClose={() => setReject(null)} onSubmit={(note) => run({ p_advance: reject.id, p_approve: false, p_note: note }, "team.advance.rejected")} />}
    </main>
  );
}

export function RejectAdvanceModal({
  advance,
  onClose,
  onSubmit,
}: {
  advance: AdvanceToDecide;
  onClose: () => void;
  onSubmit: (note: string) => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t("team.advance.rejectFor", { name: advance.name, amount: formatINR(advance.amount_paise) })} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onSubmit(note.trim());
          setBusy(false);
        }}
      >
        <Field label={t("team.leave.rejectReason")} htmlFor="advance-reject-note">
          <TextInput id="advance-reject-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} required autoFocus />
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

