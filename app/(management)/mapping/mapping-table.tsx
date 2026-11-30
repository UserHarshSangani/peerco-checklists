"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { addDaysToDateString, formatDateLabel, todayInKolkata } from "@/lib/date";
import { formatQuantity } from "@/lib/format";
import { useToast } from "@/components/ui/toast";
import { SkeletonList } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { RecipeCombobox, type RecipeOption } from "./recipe-combobox";

type Tab = "unmapped" | "mapped" | "ignored" | "all";

type PosItem = {
  id: string;
  pos_name: string;
  pos_category: string | null;
  recipe_id: string | null;
  portion: number;
  status: "unmapped" | "mapped" | "ignored";
  last_seen_date: string | null;
};

type Draft = { recipe: RecipeOption | null; portion: string };

type RecipeRow = { id: string; name: string; direct_item_id: string | null };
type StockItemRow = { id: string; name: string; count_unit: string; recipe_factor: number };
type DirectLine = { recipe_id: string; quantity: number };

const STOCK_PREFIX = "item:";

const TABS: { id: Tab; label: string }[] = [
  { id: "unmapped", label: "Unmapped" },
  { id: "mapped", label: "Mapped" },
  { id: "ignored", label: "Ignored" },
  { id: "all", label: "All" },
];

export function MappingTable({
  organizationId,
  outletIds,
}: {
  organizationId: string;
  outletIds: string[];
}) {
  const { showError } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<Tab>("unmapped");
  const [posItems, setPosItems] = useState<PosItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeOption[]>([]);
  const [stockUnitById, setStockUnitById] = useState<Record<string, string>>({});
  const [unitsByPosItem, setUnitsByPosItem] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function fetchAll() {
    const since = addDaysToDateString(todayInKolkata(), -29);
    return Promise.all([
      supabase
        .from("pos_items")
        .select("id, pos_name, pos_category, recipe_id, portion, status, last_seen_date")
        .eq("organization_id", organizationId)
        .order("pos_name"),
      supabase
        .from("menu_recipes")
        .select("id, name, direct_item_id")
        .eq("organization_id", organizationId)
        .eq("active", true)
        .order("name"),
      supabase
        .from("inventory_items")
        .select("id, name, count_unit, recipe_factor")
        .eq("organization_id", organizationId)
        .eq("active", true)
        .order("name"),
      supabase
        .from("recipe_lines")
        .select("recipe_id, quantity, menu_recipes!inner(direct_item_id)")
        .eq("organization_id", organizationId)
        .not("menu_recipes.direct_item_id", "is", null),
      outletIds.length > 0
        ? supabase
            .from("pos_sales_daily")
            .select("pos_item_id, quantity")
            .in("outlet_id", outletIds)
            .gte("business_date", since)
        : Promise.resolve({
            data: [] as { pos_item_id: string; quantity: number }[],
            error: null,
          }),
    ]);
  }

  function applyData(
    itemRows: PosItem[],
    recipeRows: RecipeRow[],
    salesRows: { pos_item_id: string; quantity: number }[],
    stockRows: StockItemRow[] = [],
    directLines: DirectLine[] = [],
  ) {
    const stockById = new Map(stockRows.map((item) => [item.id, item]));
    const lineByRecipe = new Map(directLines.map((line) => [line.recipe_id, line.quantity]));
    // A "sold as is" recipe shows as its stock item; the per-sale amount sits in its one line.
    const optionFor = (recipe: RecipeRow): RecipeOption => {
      const stock = recipe.direct_item_id ? stockById.get(recipe.direct_item_id) : undefined;
      return stock
        ? { id: STOCK_PREFIX + stock.id, name: stock.name, hint: "stock item" }
        : { id: recipe.id, name: recipe.name, hint: "recipe" };
    };
    const recipeById = new Map(recipeRows.map((recipe) => [recipe.id, recipe]));
    setPosItems(itemRows);
    setStockUnitById(Object.fromEntries(stockRows.map((item) => [item.id, item.count_unit])));
    setRecipes([
      ...recipeRows.filter((recipe) => !recipe.direct_item_id).map(optionFor),
      ...stockRows.map((item) => ({
        id: STOCK_PREFIX + item.id,
        name: item.name,
        hint: `stock item · ${item.count_unit}`,
      })),
    ]);
    const units: Record<string, number> = {};
    for (const row of salesRows) {
      units[row.pos_item_id] = (units[row.pos_item_id] ?? 0) + row.quantity;
    }
    setUnitsByPosItem(units);
    setDrafts(
      Object.fromEntries(
        itemRows.map((item) => [
          item.id,
          {
            recipe: item.recipe_id
              ? recipeById.get(item.recipe_id)
                ? optionFor(recipeById.get(item.recipe_id)!)
                : { id: item.recipe_id, name: "" }
              : null,
            portion: (() => {
              const recipe = item.recipe_id ? recipeById.get(item.recipe_id) : undefined;
              const stock = recipe?.direct_item_id ? stockById.get(recipe.direct_item_id) : undefined;
              const line = recipe ? lineByRecipe.get(recipe.id) : undefined;
              return stock && line != null
                ? String(Number((line / (stock.recipe_factor || 1)).toFixed(3)))
                : String(item.portion);
            })(),
          },
        ]),
      ),
    );
  }

  useEffect(() => {
    let cancelled = false;
    fetchAll().then(([itemsRes, recipesRes, stockRes, linesRes, salesRes]) => {
      if (cancelled) return;
      setLoading(false);
      if (itemsRes.error) {
        setLoadError(itemsRes.error.message);
        return;
      }
      if (recipesRes.error) {
        setLoadError(recipesRes.error.message);
        return;
      }
      applyData(
        (itemsRes.data ?? []) as PosItem[],
        (recipesRes.data ?? []) as RecipeRow[],
        salesRes.data ?? [],
        (stockRes.data ?? []) as StockItemRow[],
        (linesRes.data ?? []) as unknown as DirectLine[],
      );
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, outletIds.join(",")]);

  async function refresh() {
    const [itemsRes, recipesRes, stockRes, linesRes, salesRes] = await fetchAll();
    if (itemsRes.error || recipesRes.error) {
      showError((itemsRes.error ?? recipesRes.error)!.message);
      return;
    }
    applyData(
      (itemsRes.data ?? []) as PosItem[],
      (recipesRes.data ?? []) as RecipeRow[],
      salesRes.data ?? [],
      (stockRes.data ?? []) as StockItemRow[],
      (linesRes.data ?? []) as unknown as DirectLine[],
    );
  }

  function updateDraft(id: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function saveMapping(item: PosItem) {
    const draft = drafts[item.id];
    if (!draft.recipe) {
      setRowErrors((prev) => ({ ...prev, [item.id]: "Choose a recipe or stock item." }));
      return;
    }
    const portion = Number(draft.portion);
    if (!Number.isFinite(portion) || portion <= 0) {
      setRowErrors((prev) => ({
        ...prev,
        [item.id]: "Portion must be greater than 0.",
      }));
      return;
    }
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setSavingId(item.id);
    if (draft.recipe.id.startsWith(STOCK_PREFIX)) {
      // Sold as is: each sale uses `portion` count units of the stock item.
      const { data, error } = await supabase.rpc("link_pos_item_to_stock_item", {
        p_pos_item_id: item.id,
        p_item_id: draft.recipe.id.slice(STOCK_PREFIX.length),
        p_per_sale: portion,
      });
      setSavingId(null);
      const result = data as { ok: boolean; reason?: string; unit?: string } | null;
      if (error || !result?.ok) {
        showError(
          error?.message ??
            (result?.reason === "unit_not_supported"
              ? `This stock item is counted in "${result.unit}". Set its recipe unit in Catalog, then link it.`
              : "Couldn't link this item."),
        );
        return;
      }
      await refresh();
      return;
    }
    const { error } = await supabase
      .from("pos_items")
      .update({ recipe_id: draft.recipe.id, portion, status: "mapped" })
      .eq("id", item.id);
    setSavingId(null);
    if (error) {
      showError(error.message);
      return;
    }
    await refresh();
  }

  async function setStatus(item: PosItem, status: "ignored" | "unmapped") {
    setSavingId(item.id);
    const { error } = await supabase
      .from("pos_items")
      .update({ recipe_id: null, status })
      .eq("id", item.id);
    setSavingId(null);
    if (error) {
      showError(error.message);
      return;
    }
    await refresh();
  }

  const totals = posItems.reduce(
    (acc, item) => {
      const units = unitsByPosItem[item.id] ?? 0;
      acc.total += units;
      if (item.status === "unmapped") acc.unmapped += units;
      return acc;
    },
    { total: 0, unmapped: 0 },
  );
  const unmappedPct = totals.total > 0 ? (totals.unmapped / totals.total) * 100 : 0;

  const filtered = tab === "all" ? posItems : posItems.filter((item) => item.status === tab);

  if (loading) return <SkeletonList rows={5} rowClassName="h-16" />;
  if (loadError) {
    return <p className="text-danger">Couldn&apos;t load mappings: {loadError}</p>;
  }

  return (
    <div>
      {totals.total > 0 && (
        <p className="mb-4 rounded-2xl bg-warning/10 p-4 text-sm font-medium text-warning">
          {unmappedPct.toFixed(1)}% of units sold in the last 30 days are from
          unmapped dishes.
        </p>
      )}

      <div className="mb-4 flex flex-wrap gap-1 rounded-full bg-surface p-1 ring-1 ring-border">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] flex-1 rounded-full px-4 py-2 text-sm font-medium transition ${
              tab === item.id ? "bg-accent text-accent-fg" : "text-muted hover:text-text"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="Nothing here." />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-surface shadow-sm ring-1 ring-border">
          <table className="min-w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  POS name
                </th>
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  Category
                </th>
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  Last seen
                </th>
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  Units (30d)
                </th>
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  Recipe or stock item
                </th>
                <th className="px-4 py-3 text-left font-semibold text-muted">
                  Portion / per sale
                </th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const draft = drafts[item.id] ?? { recipe: null, portion: "1" };
                return (
                  <tr key={item.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap text-text">
                      {item.pos_name}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {item.pos_category ?? "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {item.last_seen_date ? formatDateLabel(item.last_seen_date) : "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      {formatQuantity(unitsByPosItem[item.id] ?? 0)}
                    </td>
                    <td className="px-4 py-3">
                      <RecipeCombobox
                        recipes={recipes}
                        value={draft.recipe}
                        onChange={(recipe) => updateDraft(item.id, { recipe })}
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <input
                        type="number"
                        min="0.001"
                        step="any"
                        value={draft.portion}
                        onChange={(event) =>
                          updateDraft(item.id, { portion: event.target.value })
                        }
                        className="w-20 rounded-lg border border-border bg-bg px-3 py-2 text-text focus:border-accent focus:outline-none"
                      />
                      {draft.recipe?.id.startsWith(STOCK_PREFIX) && (
                        <span className="ml-2 text-xs text-muted">
                          {stockUnitById[draft.recipe.id.slice(STOCK_PREFIX.length)] ?? ""} per sale
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-end gap-1">
                        {rowErrors[item.id] && (
                          <p className="text-xs font-medium text-danger">
                            {rowErrors[item.id]}
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={savingId === item.id}
                            onClick={() => saveMapping(item)}
                            className="min-h-[36px] rounded-full bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg disabled:opacity-40"
                          >
                            Save
                          </button>
                          {item.status !== "ignored" && (
                            <button
                              type="button"
                              disabled={savingId === item.id}
                              onClick={() => setStatus(item, "ignored")}
                              className="min-h-[36px] rounded-full bg-border/50 px-3 py-1.5 text-sm font-medium text-muted disabled:opacity-40"
                            >
                              Ignore
                            </button>
                          )}
                          {item.status !== "unmapped" && (
                            <button
                              type="button"
                              disabled={savingId === item.id}
                              onClick={() => setStatus(item, "unmapped")}
                              className="min-h-[36px] rounded-full bg-border/50 px-3 py-1.5 text-sm font-medium text-muted disabled:opacity-40"
                            >
                              Unmap
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
