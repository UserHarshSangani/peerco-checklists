"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatShortDateLabel } from "@/lib/date";
import { formatQuantity } from "@/lib/format";
import { SkeletonList } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";

type OnHandRow = {
  item_id: string;
  item_name: string;
  unit: string;
  base_qty: number | null;
  base_kind: "opening" | "closing" | null;
  base_date: string | null;
  received_qty: number;
  sold_qty: number;
  wasted_qty: number;
  expected_qty: number | null;
  sales_through: string | null;
  in_recipe: boolean;
};

const num = (v: unknown) => Number(v ?? 0);

/**
 * What should be on the shelf at the end of `date`: the latest stock count, plus deliveries,
 * minus what linked POS sales used and logged wastage since that count.
 */
export function OnHandTab({ outletId, date }: { outletId: string; date: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<OnHandRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .rpc("stock_on_hand", { p_outlet_id: outletId, p_date: date })
      .then(({ data, error }) => {
        if (cancelled) return;
        setLoading(false);
        if (error) {
          setLoadError(error.message);
          return;
        }
        setRows((data ?? []) as OnHandRow[]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, outletId, date]);

  if (loading) return <SkeletonList rows={5} rowClassName="h-14" />;
  if (loadError) return <p className="text-danger">Couldn&apos;t load stock on hand: {loadError}</p>;
  if (rows.length === 0) {
    return (
      <EmptyState title="No stock items at this outlet yet. Add them in Catalog to track what's on hand." />
    );
  }

  const salesThrough = rows[0]?.sales_through ?? null;
  const salesBehind = !salesThrough || salesThrough < date;
  const notLinked = rows.filter((row) => !row.in_recipe).length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-surface p-4 text-sm text-muted ring-1 ring-border">
        <p>
          <span className="font-medium text-text">In stock</span> = last count + received − used
          by sales − wasted, up to the end of {formatShortDateLabel(date)}.
        </p>
        {salesBehind && (
          <p className="mt-1 font-medium text-warning">
            {salesThrough
              ? `POS sales are in up to ${formatShortDateLabel(salesThrough)}; later sales aren't deducted yet. They arrive with the next daily Pulse sync.`
              : "No POS sales have come in for this outlet yet, so nothing is deducted for sales."}
          </p>
        )}
        {notLinked > 0 && (
          <p className="mt-1">
            {notLinked} item{notLinked === 1 ? " isn't" : "s aren't"} used by any linked POS item, so
            sales don&apos;t reduce {notLinked === 1 ? "it" : "them"}.{" "}
            <Link href="/mapping" className="font-medium text-accent underline">
              Link POS items
            </Link>
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl bg-surface shadow-sm ring-1 ring-border">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="px-4 py-3 font-semibold text-muted">Item</th>
              <th className="px-4 py-3 font-semibold text-muted">Last count</th>
              <th className="px-4 py-3 text-right font-semibold text-muted">+ Received</th>
              <th className="px-4 py-3 text-right font-semibold text-muted">− Sold</th>
              <th className="px-4 py-3 text-right font-semibold text-muted">− Wasted</th>
              <th className="px-4 py-3 text-right font-semibold text-muted">= In stock</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const expected = row.expected_qty == null ? null : num(row.expected_qty);
              return (
                <tr key={row.item_id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-text">
                    {row.item_name}
                    {!row.in_recipe && (
                      <span className="ml-2 rounded-full bg-border/50 px-2 py-0.5 text-xs text-muted">
                        not linked to sales
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">
                    {row.base_qty == null ? (
                      "Not counted yet"
                    ) : (
                      <>
                        <span className="text-text">
                          {formatQuantity(num(row.base_qty))} {row.unit}
                        </span>{" "}
                        · {row.base_kind === "opening" ? "opening" : "closing"}{" "}
                        {row.base_date ? formatShortDateLabel(row.base_date) : ""}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap text-muted">
                    {num(row.received_qty) ? formatQuantity(num(row.received_qty)) : "–"}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap text-muted">
                    {num(row.sold_qty) ? formatQuantity(num(row.sold_qty)) : "–"}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap text-muted">
                    {num(row.wasted_qty) ? formatQuantity(num(row.wasted_qty)) : "–"}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${
                      expected != null && expected < 0 ? "text-danger" : "text-text"
                    }`}
                  >
                    {expected == null ? "–" : `${formatQuantity(expected)} ${row.unit}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.some((row) => row.expected_qty != null && num(row.expected_qty) < 0) && (
        <p className="text-sm text-danger">
          A negative number means more was sold than was counted and received: a delivery or
          count is probably missing.
        </p>
      )}
    </div>
  );
}
