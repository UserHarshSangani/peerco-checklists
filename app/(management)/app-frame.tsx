"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { addDaysToDateString, todayInKolkata } from "@/lib/date";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { BottomTabBar } from "./bottom-tab-bar";

// The shell shared by every management-role screen: a permanent sidebar at
// lg and up, a topbar + nav drawer + bottom tab bar below that. Outlets
// pages use this too but without an outlet picker (they manage every
// outlet at once, so filtering by one isn't meaningful there).
export function AppFrame({
  role,
  userName,
  outletPicker,
  children,
}: {
  role: string | null;
  userName: string;
  outletPicker?: ReactNode;
  children: ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);
  // Re-count on navigation so the badge drops after approving something.
  const pathname = usePathname();
  const [openBookingAlerts, setOpenBookingAlerts] = useState(0);
  const [waitingApprovals, setWaitingApprovals] = useState(0);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("booking_alerts")
      .select("id", { count: "exact", head: true })
      .eq("status", "open")
      .then(({ count }) => {
        if (cancelled) return;
        setOpenBookingAlerts(count ?? 0);
      });
    // Everything waiting on a manager across the outlets this login manages
    // (row-level security limits each count to those outlets).
    const weekAgo = addDaysToDateString(todayInKolkata(), -7);
    Promise.all([
      supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      supabase.from("staff_bank_change_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      supabase
        .from("attendance_events")
        .select("id", { count: "exact", head: true })
        .eq("status", "needs_confirmation")
        .gte("business_date", weekAgo),
      supabase.from("cover_requests").select("id", { count: "exact", head: true }).eq("status", "escalated").gte("business_date", todayInKolkata()),
      supabase.from("advances").select("id", { count: "exact", head: true }).eq("status", "pending"),
    ]).then((results) => {
      if (cancelled) return;
      setWaitingApprovals(results.reduce((sum, r) => sum + (r.error ? 0 : (r.count ?? 0)), 0));
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, pathname]);

  const badgeCounts: Record<string, number> = {};
  if (openBookingAlerts > 0) badgeCounts["/bookings"] = openBookingAlerts;
  if (waitingApprovals > 0) badgeCounts["/today"] = waitingApprovals;

  return (
    <div className="flex min-h-dvh bg-bg">
      <Sidebar role={role} badgeCounts={badgeCounts} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar role={role} userName={userName} badgeCounts={badgeCounts} />
        {outletPicker}
        <div className="flex flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0">{children}</div>
        <BottomTabBar badgeCounts={badgeCounts} />
      </div>
    </div>
  );
}
