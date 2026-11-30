-- Item sales page + stock on hand + linking a POS item straight to a stock item.

-- A recipe Daybook made to link a POS item straight to one stock item ("sold as is").
alter table public.menu_recipes
  add column if not exists direct_item_id uuid references public.inventory_items(id) on delete set null;

-- ---------- Link a POS item straight to a stock item (1 sold = N count units used) ----------
create or replace function public.link_pos_item_to_stock_item(
  p_pos_item_id uuid,
  p_item_id uuid,
  p_per_sale numeric default 1
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
  v_item public.inventory_items%rowtype;
  v_recipe_unit text;
  v_recipe uuid;
  v_name text;
begin
  select p.organization_id into v_org from public.pos_items p where p.id = p_pos_item_id;
  if v_org is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if not private.can_edit_catalog(v_org) then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  if p_per_sale is null or p_per_sale <= 0 or p_per_sale > 100000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_quantity');
  end if;

  select * into v_item from public.inventory_items i
   where i.id = p_item_id and i.organization_id = v_org and i.active;
  if v_item.id is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_item');
  end if;

  -- Recipes count in g / ml / pcs: give a stock item without one the matching recipe unit.
  if v_item.recipe_unit is null then
    v_recipe_unit := case lower(v_item.count_unit)
      when 'kg' then 'g' when 'g' then 'g' when 'l' then 'ml' when 'ml' then 'ml' when 'pcs' then 'pcs'
      else null end;
    if v_recipe_unit is null then
      return jsonb_build_object('ok', false, 'reason', 'unit_not_supported', 'unit', v_item.count_unit);
    end if;
    update public.inventory_items set recipe_unit = v_recipe_unit where id = v_item.id
      returning * into v_item;
  end if;

  select r.id into v_recipe from public.menu_recipes r
   where r.organization_id = v_org and r.direct_item_id = v_item.id
   order by r.created_at limit 1;
  if v_recipe is null then
    v_name := left(v_item.name, 100) || ' (sold as is)';
    select r.id into v_recipe from public.menu_recipes r
     where r.organization_id = v_org and lower(r.name) = lower(v_name);
    if v_recipe is null then
      insert into public.menu_recipes (organization_id, name, batch_yield, notes, active, direct_item_id)
      values (v_org, v_name, 1, 'Made by Daybook: a POS item linked straight to this stock item.', true, v_item.id)
      returning id into v_recipe;
    else
      update public.menu_recipes set direct_item_id = v_item.id, active = true, batch_yield = 1
       where id = v_recipe;
    end if;
  end if;

  -- One count unit of the stock item per sale (p_per_sale scales it); the portion stays 1.
  delete from public.recipe_lines where recipe_id = v_recipe;
  insert into public.recipe_lines (organization_id, recipe_id, item_id, quantity)
  values (v_org, v_recipe, v_item.id, p_per_sale * v_item.recipe_factor);

  update public.pos_items
     set recipe_id = v_recipe, portion = 1, status = 'mapped'
   where id = p_pos_item_id;

  return jsonb_build_object('ok', true, 'recipe_id', v_recipe);
end
$$;

revoke execute on function public.link_pos_item_to_stock_item(uuid, uuid, numeric) from public, anon;
grant execute on function public.link_pos_item_to_stock_item(uuid, uuid, numeric) to authenticated;

-- ---------- Stock on hand ----------
-- For each tracked stock item of an outlet: the latest count up to the end of p_date (an
-- opening count counts from the start of its day, a closing count from the end of its day),
-- then everything after it up to the end of p_date: + received - used by sales - wasted.
create or replace function public.stock_on_hand(p_outlet_id uuid, p_date date)
returns table (
  item_id uuid,
  item_name text,
  unit text,
  base_qty numeric,
  base_kind text,
  base_date date,
  received_qty numeric,
  sold_qty numeric,
  wasted_qty numeric,
  expected_qty numeric,
  sales_through date,
  in_recipe boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.can_manage_outlet(p_outlet_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  with items as (
    select oi.item_id, i.name, i.count_unit, i.recipe_factor
      from public.outlet_items oi
      join public.inventory_items i on i.id = oi.item_id
     where oi.outlet_id = p_outlet_id and oi.active and i.active
  ),
  base as (
    select distinct on (l.item_id) l.item_id, l.quantity, c.kind::text as kind, c.business_date
      from public.stock_count_lines l
      join public.stock_counts c on c.id = l.count_id
     where c.outlet_id = p_outlet_id and c.business_date <= p_date and l.item_id is not null
     order by l.item_id, c.business_date desc, (c.kind = 'closing') desc, c.submitted_at desc
  ),
  -- First business day whose movements come after the base count.
  span as (
    select it.item_id,
           case when b.kind = 'closing' then b.business_date + 1
                when b.kind = 'opening' then b.business_date
                else date '1900-01-01' end as from_date
      from items it left join base b on b.item_id = it.item_id
  ),
  recv as (
    select l.item_id, sum(l.quantity) as q
      from public.stock_receipt_lines l
      join public.stock_receipts r on r.id = l.receipt_id
      join span s on s.item_id = l.item_id
     where r.outlet_id = p_outlet_id and r.business_date between s.from_date and p_date
     group by l.item_id
  ),
  waste as (
    select w.item_id, sum(w.quantity) as q
      from public.wastage_entries w
      join span s on s.item_id = w.item_id
     where w.outlet_id = p_outlet_id and w.business_date between s.from_date and p_date
     group by w.item_id
  ),
  sold as (
    select rl.item_id,
           sum(sd.quantity * p.portion * rl.quantity / r.batch_yield / i.recipe_factor) as q
      from public.pos_sales_daily sd
      join public.pos_items p on p.id = sd.pos_item_id and p.status = 'mapped'
      join public.menu_recipes r on r.id = p.recipe_id and r.active
      join public.recipe_lines rl on rl.recipe_id = r.id
      join public.inventory_items i on i.id = rl.item_id
      join span s on s.item_id = rl.item_id
     where sd.outlet_id = p_outlet_id and sd.business_date between s.from_date and p_date
     group by rl.item_id
  ),
  linked as (
    select distinct rl.item_id
      from public.recipe_lines rl
      join public.menu_recipes r on r.id = rl.recipe_id and r.active
      join public.pos_items p on p.recipe_id = r.id and p.status = 'mapped'
  ),
  through as (
    select max(sd.business_date) as d from public.pos_sales_daily sd
     where sd.outlet_id = p_outlet_id and sd.business_date <= p_date
  )
  select it.item_id, it.name, it.count_unit,
         b.quantity, b.kind, b.business_date,
         coalesce(rv.q, 0), round(coalesce(sl.q, 0), 3), coalesce(ws.q, 0),
         case when b.item_id is null then null
              else round(b.quantity + coalesce(rv.q, 0) - coalesce(sl.q, 0) - coalesce(ws.q, 0), 3) end,
         (select d from through),
         lk.item_id is not null
    from items it
    left join base b on b.item_id = it.item_id
    left join recv rv on rv.item_id = it.item_id
    left join waste ws on ws.item_id = it.item_id
    left join sold sl on sl.item_id = it.item_id
    left join linked lk on lk.item_id = it.item_id
   order by it.name;
end
$$;

revoke execute on function public.stock_on_hand(uuid, date) from public, anon;
grant execute on function public.stock_on_hand(uuid, date) to authenticated;
