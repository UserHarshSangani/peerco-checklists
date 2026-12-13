"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_ITEMS, BOTTOM_TAB_HREFS, BOTTOM_TAB_LABELS } from "./nav-items";

// The condensed 4-item bar shown on phones/tablets for management roles.
// Device/tablet logins never render this — they have their own /tablet
// header and no bottom bar at all.
export function BottomTabBar({ badgeCounts = {} }: { badgeCounts?: Record<string, number> }) {
  const pathname = usePathname();
  const items = BOTTOM_TAB_HREFS.map((href) => ({
    href,
    label: BOTTOM_TAB_LABELS[href],
    icon: NAV_ITEMS.find((item) => item.href === href)!.icon,
  }));

  return (
    <nav
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-surface lg:hidden"
      aria-label="Primary"
    >
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium ${
              active ? "text-accent" : "text-muted"
            }`}
          >
            <span
              className={`relative flex h-7 w-12 items-center justify-center rounded-full transition ${
                active ? "bg-accent/15" : ""
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {!!badgeCounts[item.href] && (
                <span className="absolute -right-0.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-fg px-1 text-[10px] font-semibold leading-none text-white">
                  {badgeCounts[item.href]}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </span>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
