import { describe, expect, it } from "vitest";
import {
  advanceCapPaise,
  earnedSoFarPaise,
  firstRecoveryMonth,
  outstandingPaise,
  paidHalfDays,
  recoverySchedule,
  type AdvanceDay,
} from "@/lib/team/engines/advances";

const days = (spec: Record<string, number>): AdvanceDay[] =>
  Object.entries(spec).flatMap(([status, n]) =>
    Array.from({ length: n }, () =>
      status === "paid_leave"
        ? { status: "leave" as const, paidLeave: true }
        : status === "unpaid_leave"
          ? { status: "leave" as const, paidLeave: false }
          : { status: status as AdvanceDay["status"] },
    ),
  );

describe("paid days so far", () => {
  it("counts weekly offs and paid leave for monthly staff only", () => {
    const d = days({ present: 6, half_day: 1, weekly_off: 1, paid_leave: 1, unpaid_leave: 1, absent_unapproved: 1, needs_confirmation: 1 });
    expect(paidHalfDays(d, "monthly")).toBe(12 + 1 + 2 + 2);
    expect(paidHalfDays(d, "daily")).toBe(12 + 1);
  });
});

describe("advance cap", () => {
  it("is half of a monthly wage pro-rated to days paid so far", () => {
    // ₹15,000 a month, 31-day month, 10 paid days → ₹4,838.70 earned → ₹4,838 → cap ₹2,419.
    const input = { wageType: "monthly" as const, monthlyGrossPaise: 1_500_000, dailyRatePaise: null, days: days({ present: 8, weekly_off: 2 }), daysInMonth: 31 };
    expect(earnedSoFarPaise(input)).toBe(483_800);
    expect(advanceCapPaise({ ...input, capBps: 5000 })).toBe(241_900);
  });

  it("uses the day rate for daily-wage staff", () => {
    const input = { wageType: "daily" as const, monthlyGrossPaise: 0, dailyRatePaise: 60_000, days: days({ present: 5, half_day: 1, weekly_off: 2 }), daysInMonth: 30 };
    expect(earnedSoFarPaise(input)).toBe(330_000);
    expect(advanceCapPaise({ ...input, capBps: 5000 })).toBe(165_000);
  });

  it("is zero with no paid days or a zero setting", () => {
    const base = { wageType: "monthly" as const, monthlyGrossPaise: 1_500_000, dailyRatePaise: null, daysInMonth: 30 };
    expect(advanceCapPaise({ ...base, days: [], capBps: 5000 })).toBe(0);
    expect(advanceCapPaise({ ...base, days: days({ present: 10 }), capBps: 0 })).toBe(0);
  });

  it("always rounds down to a whole rupee", () => {
    const cap = advanceCapPaise({ wageType: "monthly", monthlyGrossPaise: 1_234_567, dailyRatePaise: null, days: days({ present: 7 }), daysInMonth: 31, capBps: 3333 });
    expect(cap % 100).toBe(0);
  });
});

describe("recovery schedule", () => {
  it("starts the month after payment, across a year end", () => {
    expect(firstRecoveryMonth("2026-12-10")).toBe("2027-01-01");
    expect(firstRecoveryMonth("2027-01-31")).toBe("2027-02-01");
  });

  it("splits into equal rupees with the leftover on the last month", () => {
    expect(recoverySchedule(1_000_000, 3, "2027-01-01")).toEqual([
      { month: "2027-01-01", paise: 333_300 },
      { month: "2027-02-01", paise: 333_300 },
      { month: "2027-03-01", paise: 333_400 },
    ]);
  });

  it("adds up exactly and runs across a year end", () => {
    const plan = recoverySchedule(500_050, 4, "2026-11-01");
    expect(plan.map((p) => p.month)).toEqual(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(plan.reduce((s, p) => s + p.paise, 0)).toBe(500_050);
  });

  it("is one instalment for one month", () => {
    expect(recoverySchedule(250_000, 1, "2027-01-01")).toEqual([{ month: "2027-01-01", paise: 250_000 }]);
  });

  it("rejects bad input", () => {
    expect(() => recoverySchedule(0, 3, "2027-01-01")).toThrow();
    expect(() => recoverySchedule(100_000, 0, "2027-01-01")).toThrow();
  });
});

describe("outstanding", () => {
  it("subtracts recoveries and never goes negative", () => {
    expect(outstandingPaise(900_000, [300_000, 300_000])).toBe(300_000);
    expect(outstandingPaise(900_000, [600_000, 600_000])).toBe(0);
  });
});
