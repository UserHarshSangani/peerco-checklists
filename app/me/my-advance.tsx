"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { formatDateLabel } from "@/lib/date";
import { formatINR } from "@/lib/team/money";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusPill, type PillTone } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { Field, TextInput } from "@/components/team/fields";

export type MyAdvanceRow = {
  id: string;
  amount_paise: number;
  reason: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled" | "recovered";
  paid_on: string | null;
  decision_note: string | null;
  recovery_schedule: { month: string; paise: number }[];
  created_at: string;
};

export type MyAdvance = {
  quote: { cap_paise: number; earned_paise: number; no_salary?: boolean; has_open: boolean; max_months: number };
  rows: MyAdvanceRow[];
};

const TONE: Record<MyAdvanceRow["status"], PillTone> = {
  pending: "warning",
  approved: "info",
  rejected: "danger",
  cancelled: "neutral",
  recovered: "success",
};

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
}

export function MyAdvanceCard({ advance }: { advance: MyAdvance }) {
  const { t } = useLanguage();
  const { showError, showSuccess } = useToast();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [rupees, setRupees] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const { quote, rows } = advance;
  const open = rows.find((r) => r.status === "pending" || r.status === "approved") ?? null;
  const past = rows.filter((r) => r !== open).slice(0, 3);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = Number(rupees);
    if (!Number.isInteger(amount) || amount <= 0) return showError(t("team.advance.reason.bad_amount"));
    setBusy(true);
    const { data, error } = await supabase.rpc("team_request_advance", { p_amount_paise: amount * 100, p_reason: reason });
    setBusy(false);
    const reply = data as { ok: boolean; reason?: string; cap_paise?: number } | null;
    if (error || !reply?.ok) {
      return showError(
        reply?.reason
          ? t(`team.advance.reason.${reply.reason}` as TranslationKey, { amount: formatINR(reply.cap_paise ?? 0) })
          : t("team.common.saveError", { error: error?.message ?? "" }),
      );
    }
    showSuccess(t("team.advance.mine.sent"));
    setRupees("");
    setReason("");
    router.refresh();
  }

  async function cancel(id: string) {
    setBusy(true);
    const { data, error } = await supabase.rpc("team_cancel_advance", { p_advance: id });
    setBusy(false);
    const reply = data as { ok: boolean; reason?: string } | null;
    if (error || !reply?.ok) {
      return showError(reply?.reason ? t(`team.advance.reason.${reply.reason}` as TranslationKey) : t("team.common.saveError", { error: error?.message ?? "" }));
    }
    showSuccess(t("team.advance.mine.cancelled"));
    router.refresh();
  }

  return (
    <Card>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
        <Wallet className="h-4 w-4 text-accent" aria-hidden="true" />
        {t("team.advance.mine.heading")}
      </h2>

      {open ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-lg font-semibold text-text">{formatINR(open.amount_paise)}</p>
            <StatusPill tone={TONE[open.status]}>{t(`team.advance.status.${open.status}` as TranslationKey)}</StatusPill>
          </div>
          {open.status === "pending" ? (
            <>
              <p className="text-sm text-muted">{t("team.advance.mine.waiting")}</p>
              <Button variant="secondary" disabled={busy} onClick={() => void cancel(open.id)}>
                {t("team.advance.mine.cancel")}
              </Button>
            </>
          ) : (
            <>
              {open.paid_on && <p className="text-sm text-text">{t("team.advance.paidOn", { date: formatDateLabel(open.paid_on) })}</p>}
              <p className="text-sm font-medium text-text">{t("team.advance.mine.repay")}</p>
              <ul className="flex flex-col gap-1 text-sm text-text">
                {open.recovery_schedule.map((p) => (
                  <li key={p.month} className="flex justify-between">
                    <span>{monthLabel(p.month)}</span>
                    <span className="font-medium">{formatINR(p.paise)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : quote.no_salary ? (
        <p className="text-sm text-muted">{t("team.advance.mine.noSalary")}</p>
      ) : quote.cap_paise <= 0 ? (
        <p className="text-sm text-muted">{t("team.advance.mine.nothingYet")}</p>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <p className="text-sm text-text">
            {t("team.advance.mine.upTo", { amount: formatINR(quote.cap_paise), earned: formatINR(quote.earned_paise) })}
          </p>
          <Field label={t("team.advance.mine.amount")} htmlFor="advance-amount">
            <TextInput
              id="advance-amount"
              inputMode="numeric"
              pattern="[0-9]*"
              value={rupees}
              onChange={(e) => setRupees(e.target.value.replace(/\D/g, ""))}
              placeholder={String(quote.cap_paise / 100)}
              required
            />
          </Field>
          <Field label={t("team.advance.mine.why")} htmlFor="advance-reason">
            <TextInput id="advance-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">{t("team.advance.mine.howRepay", { months: quote.max_months })}</p>
          <Button type="submit" disabled={busy || !rupees}>
            {t("team.advance.mine.ask")}
          </Button>
        </form>
      )}

      {past.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2 border-t border-border pt-3 text-sm">
          {past.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-text">
                {formatINR(r.amount_paise)} · {formatDateLabel(r.created_at.slice(0, 10))}
              </span>
              <StatusPill tone={TONE[r.status]}>{t(`team.advance.status.${r.status}` as TranslationKey)}</StatusPill>
              {r.status === "rejected" && r.decision_note && <span className="w-full text-xs text-muted">“{r.decision_note}”</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
