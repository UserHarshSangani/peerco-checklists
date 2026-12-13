"use client";

import { useMemo, useState } from "react";
import { useLanguage } from "@/lib/i18n/language-context";
import { todayInKolkata } from "@/lib/date";
import { formatINR } from "@/lib/team/money";
import { firstRecoveryMonth, recoverySchedule } from "@/lib/team/engines/advances";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field, SelectInput, TextInput } from "@/components/team/fields";
import { monthLabel } from "@/app/me/my-advance";

export type AdvanceToDecide = { id: string; name: string; amount_paise: number; created_at: string };

/** Approve: when it was paid, and over how many months it comes back. */
export function ApproveAdvanceModal({
  advance,
  maxMonths,
  onClose,
  onSubmit,
}: {
  advance: AdvanceToDecide;
  maxMonths: number;
  onClose: () => void;
  onSubmit: (months: number, paidOn: string, note: string) => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const today = todayInKolkata();
  const [months, setMonths] = useState(Math.min(maxMonths, 3));
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const plan = useMemo(
    () => (paidOn ? recoverySchedule(advance.amount_paise, months, firstRecoveryMonth(paidOn)) : []),
    [advance.amount_paise, months, paidOn],
  );

  return (
    <Modal title={t("team.advance.approveFor", { name: advance.name, amount: formatINR(advance.amount_paise) })} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await onSubmit(months, paidOn, note.trim());
          setBusy(false);
        }}
      >
        <Field label={t("team.advance.paidOnLabel")} htmlFor="advance-paid-on" hint={t("team.advance.paidOnHint")}>
          <TextInput
            id="advance-paid-on"
            type="date"
            value={paidOn}
            max={today}
            min={advance.created_at.slice(0, 10)}
            onChange={(e) => setPaidOn(e.target.value)}
            required
          />
        </Field>
        <Field label={t("team.advance.monthsLabel")} htmlFor="advance-months">
          <SelectInput id="advance-months" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {Array.from({ length: maxMonths }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {t("team.advance.monthsOption", { months: n })}
              </option>
            ))}
          </SelectInput>
        </Field>
        {plan.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-xl border border-border p-3 text-sm text-text">
            {plan.map((p) => (
              <li key={p.month} className="flex justify-between">
                <span>{monthLabel(p.month)}</span>
                <span className="font-medium">{formatINR(p.paise)}</span>
              </li>
            ))}
          </ul>
        )}
        <Field label={t("team.advance.noteLabel")} htmlFor="advance-note">
          <TextInput id="advance-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex gap-3">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
            {t("team.common.cancel")}
          </Button>
          <Button type="submit" className="flex-1" disabled={busy || !paidOn}>
            {t("team.advance.approvePaid")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
