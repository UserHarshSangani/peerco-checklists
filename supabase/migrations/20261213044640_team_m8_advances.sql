-- Daybook Team M8: salary advances.
--
-- Staff ask from their phone; owners (or managers, where the outlet lets
-- managers see pay) approve, record the day they paid it, and set a
-- monthly repayment plan. Payroll (M9) deducts the instalments.
--
-- Rules mirror lib/team/engines/advances.ts:
--   * limit = advances.cap_bps_of_earned of wages earned so far this month,
--     rounded down to the rupee (earned also rounded down to the rupee);
--   * monthly staff are paid for present days, half days (½), weekly offs and
--     fully paid leave; daily-wage staff for present days and half days (½);
--   * one advance at a time: no new request while one is pending or still
--     being repaid (status approved);
--   * repayment in equal whole-rupee instalments over 1..advances.max_recovery_months,
--     starting the month after it was paid, leftover rupees on the last one.

-- ---------- Columns ----------
alter table public.advances
  add column paid_on date,
  add column decision_note text check (decision_note is null or char_length(decision_note) <= 300),
  add column cancelled_at timestamptz;

-- Advances are pay information: only people who can see pay (and the
-- staff member themself) read them.
drop policy advances_select on public.advances;
create policy advances_select on public.advances for select to authenticated
  using (private.team_can_read_pay(outlet_id, staff_id));
drop policy advance_recoveries_select on public.advance_recoveries;
create policy advance_recoveries_select on public.advance_recoveries for select to authenticated
  using (private.team_can_read_pay(outlet_id, staff_id));

-- ---------- Who approves ----------
create or replace function private.team_pay_approvers(p_outlet uuid)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.profiles p
    join public.outlets o on o.organization_id = p.organization_id
   where o.id = p_outlet and p.role = 'owner'
  union
  select p.id from public.profiles p
    join public.outlet_users ou on ou.profile_id = p.id
   where ou.outlet_id = p_outlet and p.role = 'manager'
     and coalesce((private.outlet_setting(p_outlet, 'team.managers_see_pay'))::boolean, false)
$$;

create or replace function private.team_notify_pay_approvers(p_outlet uuid, p_kind text, p_payload jsonb, p_dedupe text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.notifications (recipient_profile_id, outlet_id, kind, payload, dedupe_key)
  select m, p_outlet, p_kind, p_payload, p_dedupe from private.team_pay_approvers(p_outlet) m
  on conflict (recipient_profile_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- ---------- Limit ----------
-- {earned_paise, cap_paise, wage_type} for a staff member on p_on, or
-- {no_salary: true} when they have no salary structure yet.
create or replace function private.team_advance_cap(p_staff uuid, p_on date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_outlet uuid := private.staff_outlet(p_staff);
  v_salary public.salary_structures%rowtype;
  v_month_start date := date_trunc('month', p_on)::date;
  v_days_in_month int;
  v_halves bigint := 0;
  v_gross bigint;
  v_earned bigint;
  v_bps int;
begin
  select * into v_salary from public.salary_structures ss
   where ss.staff_id = p_staff and ss.effective_from <= p_on
   order by ss.effective_from desc limit 1;
  if not found then
    return jsonb_build_object('no_salary', true, 'earned_paise', 0, 'cap_paise', 0);
  end if;

  v_days_in_month := extract(day from (v_month_start + interval '1 month' - interval '1 day'))::int;

  select coalesce(sum(case
           when ad.status = 'present' then 2
           when ad.status = 'half_day' then 1
           when v_salary.wage_type = 'monthly' and ad.status = 'weekly_off' then 2
           when v_salary.wage_type = 'monthly' and ad.status = 'leave'
                and lr.id is not null and coalesce(lr.unpaid_minutes, 0) = 0 then 2
           else 0 end), 0)
    into v_halves
    from public.attendance_days ad
    left join public.leave_requests lr on lr.id = ad.leave_request_id
   where ad.staff_id = p_staff and ad.business_date between v_month_start and p_on;

  if v_salary.wage_type = 'daily' then
    v_earned := (coalesce(v_salary.daily_rate_paise, 0) * v_halves / 2) / 100 * 100;
  else
    v_gross := v_salary.basic_paise + v_salary.da_paise + v_salary.hra_paise
      + coalesce((select sum((a ->> 'paise')::bigint) from jsonb_array_elements(v_salary.other_allowances) a), 0)
      + coalesce((select sum((a ->> 'paise')::bigint) from jsonb_array_elements(v_salary.fixed_incentives) a), 0);
    v_earned := (v_gross * v_halves / (2 * v_days_in_month)) / 100 * 100;
  end if;

  v_bps := private.team_setting_int(v_outlet, 'advances.cap_bps_of_earned', 5000);
  return jsonb_build_object(
    'wage_type', v_salary.wage_type,
    'earned_paise', v_earned,
    'cap_paise', (v_earned * v_bps / 1000000) * 100);
end
$$;

-- ---------- Staff phone ----------
-- What the phone needs to show the "ask for an advance" card.
create or replace function public.team_my_advance_quote()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_staff uuid := private.my_staff_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_staff is null then
    return null;
  end if;
  return private.team_advance_cap(v_staff, v_today) || jsonb_build_object(
    'has_open', exists (select 1 from public.advances a where a.staff_id = v_staff and a.status in ('pending', 'approved')),
    'max_months', private.team_setting_int(private.staff_outlet(v_staff), 'advances.max_recovery_months', 3));
end
$$;

create or replace function public.team_request_advance(p_amount_paise bigint, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_staff uuid := private.my_staff_id();
  v_outlet uuid;
  v_name text;
  v_status text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_cap jsonb;
  v_id uuid;
begin
  if v_staff is null then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  -- One request at a time per person, even with two quick taps.
  perform pg_advisory_xact_lock(hashtext('team_advance:' || v_staff::text));

  select s.outlet_id, s.name, coalesce(sp.employment_status, 'active')
    into v_outlet, v_name, v_status
    from public.staff s left join public.staff_profiles sp on sp.staff_id = s.id
   where s.id = v_staff;
  if v_status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise % 100 <> 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_amount');
  end if;
  p_reason := nullif(btrim(p_reason), '');
  if char_length(p_reason) > 300 then
    return jsonb_build_object('ok', false, 'reason', 'bad_reason');
  end if;
  if exists (select 1 from public.advances a where a.staff_id = v_staff and a.status in ('pending', 'approved')) then
    return jsonb_build_object('ok', false, 'reason', 'has_open');
  end if;
  v_cap := private.team_advance_cap(v_staff, v_today);
  if coalesce((v_cap ->> 'no_salary')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'no_salary');
  end if;
  if p_amount_paise > (v_cap ->> 'cap_paise')::bigint then
    return jsonb_build_object('ok', false, 'reason', 'over_cap', 'cap_paise', (v_cap ->> 'cap_paise')::bigint);
  end if;

  insert into public.advances (staff_id, amount_paise, reason, cap_paise_at_request)
  values (v_staff, p_amount_paise, p_reason, (v_cap ->> 'cap_paise')::bigint)
  returning id into v_id;

  perform private.team_notify_pay_approvers(v_outlet, 'advance_requested',
    jsonb_build_object('request_id', v_id, 'staff_id', v_staff, 'name', v_name, 'amount_paise', p_amount_paise),
    'advance:' || v_id);
  return jsonb_build_object('ok', true, 'request_id', v_id);
end
$$;

create or replace function public.team_cancel_advance(p_advance uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.advances%rowtype;
begin
  select * into v_row from public.advances a where a.id = p_advance for update;
  if not found or v_row.staff_id is distinct from private.my_staff_id() then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;
  update public.advances set status = 'cancelled', cancelled_at = now() where id = p_advance;
  update public.notifications set read_at = now()
   where kind = 'advance_requested' and dedupe_key = 'advance:' || p_advance and read_at is null;
  return jsonb_build_object('ok', true);
end
$$;

-- ---------- Approver ----------
create or replace function public.team_decide_advance(
  p_advance uuid, p_approve boolean, p_months int default null, p_paid_on date default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.advances%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_max int;
  v_each bigint;
  v_schedule jsonb;
begin
  select * into v_row from public.advances a where a.id = p_advance for update;
  if not found or not private.can_see_pay(v_row.outlet_id) then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;
  if p_approve is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  p_note := nullif(btrim(p_note), '');
  if char_length(p_note) > 300 then
    return jsonb_build_object('ok', false, 'reason', 'bad_note');
  end if;

  if not p_approve then
    if p_note is null then
      return jsonb_build_object('ok', false, 'reason', 'note_required');
    end if;
    update public.advances
       set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note
     where id = p_advance;
  else
    v_max := private.team_setting_int(v_row.outlet_id, 'advances.max_recovery_months', 3);
    if p_months is null or p_months < 1 or p_months > v_max then
      return jsonb_build_object('ok', false, 'reason', 'bad_months', 'max_months', v_max);
    end if;
    if p_paid_on is null or p_paid_on > v_today
       or p_paid_on < (v_row.created_at at time zone 'Asia/Kolkata')::date then
      return jsonb_build_object('ok', false, 'reason', 'bad_paid_on');
    end if;
    v_each := (v_row.amount_paise / p_months / 100) * 100;
    select jsonb_agg(jsonb_build_object(
             'month', to_char(date_trunc('month', p_paid_on) + make_interval(months => i + 1), 'YYYY-MM-DD'),
             'paise', case when i = p_months - 1 then v_row.amount_paise - v_each * (p_months - 1) else v_each end)
           order by i)
      into v_schedule
      from generate_series(0, p_months - 1) i;
    update public.advances
       set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = p_note,
           paid_on = p_paid_on, recovery_schedule = v_schedule
     where id = p_advance;
  end if;

  update public.notifications set read_at = now()
   where kind = 'advance_requested' and dedupe_key = 'advance:' || p_advance and read_at is null;
  perform private.team_notify_staff(v_row.staff_id, 'advance_decided',
    jsonb_build_object('request_id', p_advance, 'approved', p_approve, 'amount_paise', v_row.amount_paise,
                       'months', p_months, 'note', coalesce(p_note, '')),
    'advance_decided:' || p_advance);
  return jsonb_build_object('ok', true);
end
$$;

-- ---------- Privileges ----------
revoke execute on function private.team_pay_approvers(uuid) from public, anon, authenticated;
revoke execute on function private.team_notify_pay_approvers(uuid, text, jsonb, text) from public, anon, authenticated;
revoke execute on function private.team_advance_cap(uuid, date) from public, anon, authenticated;
revoke execute on function public.team_my_advance_quote() from public, anon;
revoke execute on function public.team_request_advance(bigint, text) from public, anon;
revoke execute on function public.team_cancel_advance(uuid) from public, anon;
revoke execute on function public.team_decide_advance(uuid, boolean, int, date, text) from public, anon;
grant execute on function public.team_my_advance_quote() to authenticated;
grant execute on function public.team_request_advance(bigint, text) to authenticated;
grant execute on function public.team_cancel_advance(uuid) to authenticated;
grant execute on function public.team_decide_advance(uuid, boolean, int, date, text) to authenticated;
