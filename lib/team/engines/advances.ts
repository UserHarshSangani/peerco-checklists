// Salary advances: how much someone may ask for, and how it's paid back.
// Pure — no I/O. The database (private.team_advance_cap and
// team_decide_advance) follows exactly these rules; keep them in step.

import type { Paise } from "@/lib/team/money";

export type AdvanceDayStatus =
  | "present"
  | "half_day"
  | "absent_unapproved"
  | "leave"
  | "weekly_off"
  | "not_rostered"
  | "needs_confirmation";

export type AdvanceDay = {
  status: AdvanceDayStatus;
  /** For status "leave": true only when the whole day is paid leave. */
  paidLeave?: boolean;
};

export type CapInput = {
  wageType: "monthly" | "daily";
  /** Monthly gross for monthly staff. */
  monthlyGrossPaise: Paise;
  /** Day rate for daily-wage staff. */
  dailyRatePaise: Paise | null;
  /** Attendance this month so far (one entry per computed day). */
  days: readonly AdvanceDay[];
  daysInMonth: number;
  /** advances.cap_bps_of_earned, e.g. 5000 = half. */
  capBps: number;
};

const PAISE_PER_RUPEE = 100;

const floorToRupee = (paise: number): Paise => Math.floor(paise / PAISE_PER_RUPEE) * PAISE_PER_RUPEE;

/**
 * Paid days so far, counted in half days so a half day stays exact.
 * Monthly staff are paid for weekly offs and fully paid leave; daily-wage
 * staff only for days they worked. Unconfirmed days don't count yet.
 */
export function paidHalfDays(days: readonly AdvanceDay[], wageType: "monthly" | "daily"): number {
  let halves = 0;
  for (const d of days) {
    if (d.status === "present") halves += 2;
    else if (d.status === "half_day") halves += 1;
    else if (wageType === "monthly" && d.status === "weekly_off") halves += 2;
    else if (wageType === "monthly" && d.status === "leave" && d.paidLeave) halves += 2;
  }
  return halves;
}

/** Wages earned so far this month, rounded down to the rupee. */
export function earnedSoFarPaise(input: Omit<CapInput, "capBps">): Paise {
  const halves = paidHalfDays(input.days, input.wageType);
  if (input.wageType === "daily") {
    return floorToRupee(((input.dailyRatePaise ?? 0) * halves) / 2);
  }
  if (input.daysInMonth <= 0) return 0;
  return floorToRupee((input.monthlyGrossPaise * halves) / (2 * input.daysInMonth));
}

/** The most someone may ask for right now, rounded down to the rupee. */
export function advanceCapPaise(input: CapInput): Paise {
  return floorToRupee((earnedSoFarPaise(input) * input.capBps) / 10000);
}

/** "2026-12-10" → "2027-01-01": repayments start the month after the advance is paid. */
export function firstRecoveryMonth(paidOn: string): string {
  const [y, m] = paidOn.split("-").map(Number);
  const year = m === 12 ? y + 1 : y;
  const month = m === 12 ? 1 : m + 1;
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

function addMonthsToMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

export type RecoveryInstalment = { month: string; paise: Paise };

/**
 * Equal monthly instalments in whole rupees; any leftover rupees go on the
 * last one, so the plan always adds up to the amount exactly.
 */
export function recoverySchedule(amountPaise: Paise, months: number, firstMonth: string): RecoveryInstalment[] {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error("amount must be positive whole paise");
  if (!Number.isInteger(months) || months < 1) throw new Error("months must be at least 1");
  const each = floorToRupee(amountPaise / months);
  const out: RecoveryInstalment[] = [];
  for (let i = 0; i < months; i++) {
    const paise = i === months - 1 ? amountPaise - each * (months - 1) : each;
    out.push({ month: addMonthsToMonth(firstMonth, i), paise });
  }
  return out;
}

/** What's still owed after the recoveries made so far. */
export function outstandingPaise(amountPaise: Paise, recovered: readonly Paise[]): Paise {
  return Math.max(0, amountPaise - recovered.reduce((sum, p) => sum + p, 0));
}
