"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  addDaysToDateString,
  formatRelativeTime,
  formatShortDateLabel,
  todayInKolkata,
} from "@/lib/date";
import { formatQuantity, formatRupees } from "@/lib/format";
import { SkeletonList } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { useOutletContext } from "../outlet-context";
import { ImportHistory } from "../sales/import-history";

type Channel = "dine_in" | "pickup" | "zomato" | "swiggy" | "delivery_other" | "unknown";

type SaleRow = {
  business_date: string;
  pos_item_id: string;
  channel: Channel;
  quantity: number;
  cancelled_quantity: number;
  revenue: number | null;
};

type PosItem = {
  id: string;
  pos_name: string;
  pos_category: string | null;
  status: "unmapped" | "mapped" | "ignored";
  recipe_id: string | null;
};

type Recipe = { id: string; name: string; direct_item_id: string | null };

type PulseLink = {
  pulse_client_name: string;
  last_synced_at: string | null;
  last_sync_ok: boolean | null;
  last_sync_message: string | null;
};

const CHANNELS: { id: Channel | "all"; label: string }[] = [
  { id: "all", label: "All channels" },
  { id: "dine_in", label: "Dine-in" },
  { id: "pickup", label: "Pickup" },
  { id: "zomato", label: "Zomato" },
  { id: "swiggy", label: "Swiggy" },
  { id: "delivery_other", label: "Other delivery" },
];
const CHANNEL_LABEL: Record<Channel, string> = {
  dine_in: "Dine-in",
  pickup: "Pickup",
  zomato: "Zomato",
  swiggy: "Swiggy",
  delivery_other: "Other",
  unknown: "Unknown",
};

type ItemTotal = {
  id: string;
  name: string;
  category: string;
  units: number;
  cancelled: number;
  revenue: number;
  byChannel: Partial<Record<Channel, number>>;
  byDay: Record<string, number>;
};

export default function ItemSalesPage() {
  const { selectedOutlet } = useOutletContext();
  if (!selectedOutlet) {
    return (
      <main className="flex flex-1 items-center justify-center p-6 text-center">
        <p className="text-muted">Choose an outlet to see its item sales.</p>
      </main>
    );
  }
  return (
    <ItemSales
      key={selectedOutlet.id}
      outletId={selectedOutlet.id}
      organizationId={selectedOutlet.organizationId}
    />
  );
}

function ItemSales({ outletId, organizationId }: { outletId: string; organizationId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [latest, setLatest] = useState<string | null>(null);
  const [link, setLink] = useState<PulseLink | null>(null);
  const [showRevenue, setShowRevenue] = useState(false);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [posItems, setPosItems] = useState<Map<string, PosItem>>(new Map());
  const [recipes, setRecipes] = useState<Map<string, Recipe>>(new Map());
  const [stockNames, setStockNames] = useState<Map<string, string>>(new Map());
  const [channel, setChannel] = useState<Channel | "all">("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Once: latest sales day (to default the range), the Pulse link, who's looking, the catalog.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ data: last }, { data: linkRow }, { data: auth }, items, recipeRes, stockRes] =
        await Promise.all([
          supabase
            .from("pos_sales_daily")
            .select("business_date")
            .eq("outlet_id", outletId)
            .order("business_date", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("outlet_pulse_links")
            .select("pulse_client_name, last_synced_at, last_sync_ok, last_sync_message")
            .eq("outlet_id", outletId)
            .maybeSingle(),
          supabase.auth.getUser(),
          supabase
            .from("pos_items")
            .select("id, pos_name, pos_category, status, recipe_id")
            .eq("organization_id", organizationId),
          supabase
            .from("menu_recipes")
            .select("id, name, direct_item_id")
            .eq("organization_id", organizationId),
          supabase.from("inventory_items").select("id, name").eq("organization_id", organizationId),
        ]);
      let role: string | null = null;
      if (auth.user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", auth.user.id)
          .maybeSingle();
        role = profile?.role ?? null;
      }
      if (cancelled) return;
      const lastDate = (last?.business_date as string | undefined) ?? null;
      setLatest(lastDate);
      setLink((linkRow as PulseLink | null) ?? null);
      setShowRevenue(role === "peerco_admin" || role === "owner");
      setPosItems(new Map(((items.data ?? []) as PosItem[]).map((p) => [p.id, p])));
      setRecipes(new Map(((recipeRes.data ?? []) as Recipe[]).map((r) => [r.id, r])));
      setStockNames(
        new Map(((stockRes.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name])),
      );
      const to = lastDate ?? todayInKolkata();
      setRange({ from: addDaysToDateString(to, -6), to });
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, outletId, organizationId]);

  // Sales for the range, paged past the 1000-row API limit.
  useEffect(() => {
    if (!range) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const out: SaleRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("pos_sales_daily")
          .select("business_date, pos_item_id, channel, quantity, cancelled_quantity, revenue")
          .eq("outlet_id", outletId)
          .gte("business_date", range.from)
          .lte("business_date", range.to)
          .order("id")
          .range(from, from + 999);
        if (cancelled) return;
        if (error) {
          setLoadError(error.message);
          setLoading(false);
          return;
        }
        out.push(...((data ?? []) as SaleRow[]));
        if (!data || data.length < 1000) break;
      }
      setSales(out);
      setLoadError(null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, outletId, range]);

  const totals = useMemo(() => {
    const byItem = new Map<string, ItemTotal>();
    for (const row of sales) {
      if (channel !== "all" && row.channel !== channel) continue;
      const pos = posItems.get(row.pos_item_id);
      const t = byItem.get(row.pos_item_id) ?? {
        id: row.pos_item_id,
        name: pos?.pos_name ?? "Unknown item",
        category: pos?.pos_category ?? "",
        units: 0,
        cancelled: 0,
        revenue: 0,
        byChannel: {},
        byDay: {},
      };
      const q = Number(row.quantity);
      t.units += q;
      t.cancelled += Number(row.cancelled_quantity);
      t.revenue += Number(row.revenue ?? 0);
      t.byChannel[row.channel] = (t.byChannel[row.channel] ?? 0) + q;
      t.byDay[row.business_date] = (t.byDay[row.business_date] ?? 0) + q;
      byItem.set(row.pos_item_id, t);
    }
    return [...byItem.values()].sort((a, b) => b.units - a.units);
  }, [sales, channel, posItems]);

  const term = search.trim().toLowerCase();
  const shown = term
    ? totals.filter((t) => `${t.name} ${t.category}`.toLowerCase().includes(term))
    : totals;

  const linkOf = (posItemId: string) => {
    const pos = posItems.get(posItemId);
    if (!pos || pos.status === "unmapped") return { kind: "none" as const, label: "Not linked" };
    if (pos.status === "ignored") return { kind: "ignored" as const, label: "Ignored" };
    const recipe = pos.recipe_id ? recipes.get(pos.recipe_id) : undefined;
    if (recipe?.direct_item_id)
      return {
        kind: "stock" as const,
        label: stockNames.get(recipe.direct_item_id) ?? recipe.name,
      };
    return { kind: "recipe" as const, label: recipe?.name ?? "Recipe" };
  };

  const sum = totals.reduce(
    (a, t) => {
      a.units += t.units;
      a.revenue += t.revenue;
      if (linkOf(t.id).kind === "none") a.unlinked += t.units;
      return a;
    },
    { units: 0, revenue: 0, unlinked: 0 },
  );
  const days = range
    ? Array.from(
        { length: Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / 864e5) + 1) },
        (_, i) => addDaysToDateString(range.from, i),
      )
    : [];

  return (
    <main className="flex-1 space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl font-bold text-text">Item sales</h2>
          <p className="text-sm text-muted">
            {link ? (
              <>
                From PeerCo Pulse ({link.pulse_client_name})
                {link.last_synced_at && <> · synced {formatRelativeTime(link.last_synced_at)}</>}
              </>
            ) : (
              "From sales imports"
            )}
            {latest ? <> · sales up to {formatShortDateLabel(latest)}</> : " · no sales yet"}
          </p>
          {link?.last_sync_ok === false && link.last_sync_message && (
            <p className="text-sm text-danger">Last sync failed: {link.last_sync_message}</p>
          )}
        </div>
        {range && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <input
              type="date"
              value={range.from}
              max={range.to}
              onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })}
              className="min-h-[40px] rounded-lg border border-border bg-surface px-3 py-2 text-text"
            />
            to
            <input
              type="date"
              value={range.to}
              min={range.from}
              max={todayInKolkata()}
              onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })}
              className="min-h-[40px] rounded-lg border border-border bg-surface px-3 py-2 text-text"
            />
          </div>
        )}
      </div>

      <div className={`grid gap-3 ${showRevenue ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <Stat label="Units sold" value={formatQuantity(sum.units)} />
        <Stat label="Items sold" value={String(totals.length)} />
        {showRevenue && <Stat label="Revenue" value={formatRupees(sum.revenue)} />}
        <Stat
          label="Units not linked to stock"
          value={sum.units ? `${((sum.unlinked / sum.units) * 100).toFixed(0)}%` : "–"}
          hint={
            sum.unlinked ? (
              <Link href="/mapping" className="text-accent underline">
                Link them
              </Link>
            ) : undefined
          }
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search item or category…"
          className="min-h-[40px] w-64 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text"
        />
        <div className="flex flex-wrap gap-1 rounded-full bg-surface p-1 ring-1 ring-border">
          {CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setChannel(c.id)}
              className={`min-h-[36px] rounded-full px-3 py-1.5 text-sm font-medium ${
                channel === c.id ? "bg-accent text-accent-fg" : "text-muted hover:text-text"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <SkeletonList rows={6} rowClassName="h-12" />
      ) : loadError ? (
        <p className="text-danger">Couldn&apos;t load item sales: {loadError}</p>
      ) : shown.length === 0 ? (
        <EmptyState title="No item sales in this period." />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-surface shadow-sm ring-1 ring-border">
          <table className="min-w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="px-4 py-3 font-semibold text-muted">Item</th>
                <th className="px-4 py-3 text-right font-semibold text-muted">Units</th>
                <th className="px-4 py-3 font-semibold text-muted">By channel</th>
                {showRevenue && (
                  <th className="px-4 py-3 text-right font-semibold text-muted">Revenue</th>
                )}
                <th className="px-4 py-3 font-semibold text-muted">Reduces stock of</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => {
                const linked = linkOf(t.id);
                return (
                  <Fragment key={t.id}>
                    <tr
                      className="cursor-pointer border-b border-border last:border-0 hover:bg-border/20"
                      onClick={() => setOpen(open === t.id ? null : t.id)}
                    >
                      <td className="px-4 py-3">
                        <div className="text-text">{t.name}</div>
                        {t.category && <div className="text-xs text-muted">{t.category}</div>}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-text">
                        {formatQuantity(t.units)}
                        {t.cancelled > 0 && (
                          <div className="text-xs text-muted">{formatQuantity(t.cancelled)} cancelled</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {(Object.entries(t.byChannel) as [Channel, number][])
                          .sort((a, b) => b[1] - a[1])
                          .map(([c, q]) => `${CHANNEL_LABEL[c]} ${formatQuantity(q)}`)
                          .join(" · ")}
                      </td>
                      {showRevenue && (
                        <td className="px-4 py-3 text-right whitespace-nowrap text-muted">
                          {formatRupees(t.revenue)}
                        </td>
                      )}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {linked.kind === "none" ? (
                          <Link
                            href="/mapping"
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning"
                          >
                            Not linked · link
                          </Link>
                        ) : (
                          <span className="text-muted">
                            {linked.label}
                            <span className="ml-1 text-xs">
                              {linked.kind === "stock"
                                ? "(stock item)"
                                : linked.kind === "recipe"
                                  ? "(recipe)"
                                  : ""}
                            </span>
                          </span>
                        )}
                      </td>
                    </tr>
                    {open === t.id && (
                      <tr className="border-b border-border bg-bg/50">
                        <td colSpan={showRevenue ? 5 : 4} className="px-4 py-3">
                          <div className="flex flex-wrap gap-2 text-xs">
                            {days.map((d) => (
                              <span
                                key={d}
                                className="rounded-lg bg-surface px-2 py-1 ring-1 ring-border"
                              >
                                <span className="text-muted">{formatShortDateLabel(d)}</span>{" "}
                                <span className="font-medium text-text">
                                  {t.byDay[d] ? formatQuantity(t.byDay[d]) : "–"}
                                </span>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section>
        <h3 className="mb-3 text-base font-semibold text-text">What has come in</h3>
        <ImportHistory outletId={outletId} />
      </section>
    </main>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface p-4 ring-1 ring-border">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold text-text">{value}</p>
      {hint && <p className="mt-1 text-xs">{hint}</p>}
    </div>
  );
}
