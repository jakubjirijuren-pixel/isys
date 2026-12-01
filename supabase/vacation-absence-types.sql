create table foxa_private.employee_absences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.foxa_organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('illness', 'home_office', 'free_friday')),
  starts_on date not null,
  ends_on date not null,
  check (ends_on between starts_on and starts_on + 366),
  check (kind <> 'free_friday' or (starts_on = ends_on and extract(isodow from starts_on) = 5)),
  unique (organization_id, user_id, kind, starts_on, ends_on)
);

alter table foxa_private.employee_absences enable row level security;
revoke all on foxa_private.employee_absences from public, anon, authenticated;

create function public.foxa_record_absence(p_kind text, p_start date, p_end date)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  employee uuid := auth.uid();
  organization uuid := foxa_private.active_organization();
begin
  if employee is null or not coalesce(foxa_private.can_access_organization(organization), false) then
    raise exception 'Organizace není dostupná.';
  end if;
  if p_kind is null or p_kind not in ('illness', 'home_office', 'free_friday')
     or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
     or p_end - p_start not between 0 and 366 then
    raise exception 'Vyberte platný typ a období do 367 dnů.';
  end if;
  if p_kind = 'free_friday' and (p_start <> p_end or extract(isodow from p_start) <> 5) then
    raise exception 'Pro volný pátek vyberte datum, které připadá na pátek.';
  end if;

  insert into foxa_private.employee_absences (organization_id, user_id, kind, starts_on, ends_on)
  values (organization, employee, p_kind, p_start, p_end)
  on conflict (organization_id, user_id, kind, starts_on, ends_on) do nothing;
end;
$$;

create function public.foxa_cancel_absence(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  employee uuid := auth.uid();
  organization uuid := foxa_private.active_organization();
begin
  if employee is null or not coalesce(foxa_private.can_access_organization(organization), false) then
    raise exception 'Organizace není dostupná.';
  end if;

  delete from foxa_private.employee_absences
  where id = p_id and user_id = employee and organization_id = organization;
end;
$$;

create function public.foxa_team_absence_month(p_start date, p_end date)
returns table(employee_id uuid, employee_name text, starts_on date, ends_on date, kind text, own_absence_id uuid)
language sql stable security definer set search_path = '' as $$
  with allowed_org as (
    select foxa_private.active_organization() as id
    where auth.uid() is not null
      and foxa_private.can_access_organization(foxa_private.active_organization())
      and isfinite(p_start) and isfinite(p_end)
      and p_end between p_start and p_start + 31
  ), other_periods as (
    select a.user_id, a.starts_on, a.ends_on, a.kind,
      case when a.user_id = auth.uid() then a.id end as own_absence_id
    from foxa_private.employee_absences a
    join allowed_org o on o.id = a.organization_id
    where a.starts_on <= p_end and a.ends_on >= p_start
    union all
    select s.user_id, s.day, s.day, 'sick_day', null::uuid
    from public.sick_days s
    join allowed_org o on o.id = s.organization_id
    where s.status = 'used' and s.day between p_start and p_end
  )
  select v.employee_id, v.employee_name, v.starts_on, v.ends_on,
    case when v.starts_on is not null then 'vacation' end, null::uuid
  from allowed_org o cross join lateral public.foxa_vacation_month(p_start, p_end) v
  union all
  select a.user_id, coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.full_name), ''), 'Zaměstnanec'),
    a.starts_on, a.ends_on, a.kind, a.own_absence_id
  from other_periods a
  left join public.profiles p on p.id = a.user_id
  union all
  select null::uuid, null::text, p_start + d, p_start + d, 'holiday', null::uuid
  from allowed_org o cross join lateral generate_series(0, p_end - p_start) d
  where public.isys_cz_public_holiday(p_start + d)
$$;

revoke all on function public.foxa_record_absence(text,date,date),
  public.foxa_cancel_absence(uuid), public.foxa_team_absence_month(date,date) from public, anon;
grant execute on function public.foxa_record_absence(text,date,date),
  public.foxa_cancel_absence(uuid), public.foxa_team_absence_month(date,date) to authenticated;
notify pgrst, 'reload schema';
