import type { CoverageShift } from "@/lib/team/engines/coverage";
import { datesBetween, leaveImpact, type DayImpact } from "@/lib/team/engines/leave";
import type { StaffingMinimum } from "@/lib/team/engines/coverage";
import type { Segment } from "@/lib/team/engines/time";

export type ImpactRosterRow = {
  staff_id: string;
  business_date: string;
  kind: "work" | "weekly_off";
  segments: Segment[];
  extended_until: string | null;
  role_skill: string | null;
};

export type ImpactLeave = {
  staff_id: string;
  from_date: string;
  to_date: string;
  leaving_at: string | null;
};

/** Roster shifts per date, leaving out anyone already away on full-day approved leave. */
export function shiftsByDate(roster: readonly ImpactRosterRow[], approved: readonly ImpactLeave[]): Map<string, CoverageShift[]> {
  const awayFull = new Set(
    approved
      .filter((r) => !r.leaving_at)
      .flatMap((r) => datesBetween(r.from_date, r.to_date).map((d) => `${r.staff_id}|${d}`)),
  );
  const out = new Map<string, CoverageShift[]>();
  for (const e of roster) {
    if (e.kind !== "work" || awayFull.has(`${e.staff_id}|${e.business_date}`)) continue;
    const list = out.get(e.business_date) ?? [];
    list.push({
      staffId: e.staff_id,
      skill: e.role_skill,
      segments: e.segments,
      extendedUntil: e.extended_until ? e.extended_until.slice(0, 5) : null,
    });
    out.set(e.business_date, list);
  }
  return out;
}

/** The staffing gaps a pending leave request would open, day by day. */
export function impactForRequest(
  request: ImpactLeave,
  roster: readonly ImpactRosterRow[],
  approved: readonly ImpactLeave[],
  minimums: readonly StaffingMinimum[],
): DayImpact[] {
  return leaveImpact({
    staffId: request.staff_id,
    dates: datesBetween(request.from_date, request.to_date),
    shiftsByDate: shiftsByDate(roster, approved),
    minimums,
    leavingAt: request.leaving_at ? request.leaving_at.slice(0, 5) : null,
  });
}

/** The shape team_decide_leave stores as its impact snapshot. */
export function impactSnapshot(impact: readonly DayImpact[]) {
  return impact.map((d) => ({ date: d.date, gaps: d.newGaps, added: d.addedShortfall }));
}

export function isRosteredDuring(request: ImpactLeave, roster: readonly ImpactRosterRow[]): boolean {
  return roster.some((e) => e.staff_id === request.staff_id && e.business_date >= request.from_date && e.business_date <= request.to_date);
}
