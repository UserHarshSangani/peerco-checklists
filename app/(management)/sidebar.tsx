"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_SIGNOFF } from "@/lib/brand";
import { NAV_GROUPS, navItemsForRole } from "./nav-items";
import { Wordmark } from "./wordmark";

export function Sidebar({
  role,
  badgeCounts = {},
}: {
  role: string | null;
  badgeCounts?: Record<string, number>;
}) {
  const pathname = usePathname();
  const items = navItemsForRole(role);

  return (
    <aside className="safe-top sticky top-3 m-3 mr-0 hidden h-[calc(100dvh-1.5rem)] w-64 shrink-0 flex-col rounded-3xl bg-surface px-3 py-5 text-text shadow-sm ring-1 ring-border lg:flex">
      <div className="mb-6 px-2">
        <Wordmark />
      </div>

      <nav className="flex-1 overflow-y-auto">
        {NAV_GROUPS.map((group) => {
          const groupItems = items.filter((item) => item.group === group);
          if (groupItems.length === 0) return null;
          return (
            <div key={group} className="mb-6">
              <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-widest text-muted">
                {group}
              </p>
              <ul className="flex flex-col gap-1">
                {groupItems.map((item) => {
                  const active =
                    pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;
                  const badge = badgeCounts[item.href];
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                          active
                            ? "bg-accent text-accent-fg shadow-[0_6px_16px_-8px_rgb(20_112_96/0.6)]"
                            : "text-text/80 hover:bg-accent/10 hover:text-text"
                        }`}
                      >
                        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                        <span className="flex-1">{item.label}</span>
                        {!!badge && (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-fg px-1.5 text-xs font-semibold text-white">
                            {badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <p className="font-hand px-2 pt-4 text-xl text-muted">{APP_SIGNOFF}</p>
    </aside>
  );
}
