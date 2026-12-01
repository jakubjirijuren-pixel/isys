create function public.foxa_vacation_month(p_start date, p_end date)
returns table(employee_id uuid, employee_name text, starts_on date, ends_on date)
language sql stable security definer set search_path = '' as $$
  with allowed_org as (
    select foxa_private.active_organization() as id
    where auth.uid() is not null
      and foxa_private.can_access_organization(foxa_private.active_organization())
      and p_end between p_start and p_start + 31
  ), vacations as (
    select r.user_id, r.starts_on, r.ends_on
    from public.vacation_requests r
    join allowed_org o on o.id = r.organization_id
    where r.status in ('approved','recorded') and r.starts_on <= p_end and r.ends_on >= p_start
  ), employees as (
    select m.user_id from public.foxa_organization_members m
    join allowed_org o on o.id = m.organization_id
    union
    select v.user_id from vacations v
  )
  select e.user_id,
    coalesce(nullif(trim(p.display_name),''),nullif(trim(p.full_name),''),'Zaměstnanec'),
    v.starts_on, v.ends_on
  from employees e
  left join public.profiles p on p.id = e.user_id
  left join vacations v on v.user_id = e.user_id
$$;

revoke all on function public.foxa_vacation_month(date,date) from public, anon;
grant execute on function public.foxa_vacation_month(date,date) to authenticated;
notify pgrst, 'reload schema';
