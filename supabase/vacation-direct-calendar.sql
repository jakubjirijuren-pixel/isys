alter table public.vacation_requests
  alter column manager_id drop not null,
  drop constraint vacation_requests_status_check,
  add constraint vacation_requests_status_check
    check (status in ('pending', 'approved', 'rejected', 'cancelled', 'recorded'));

revoke execute on function public.isys_vacation_submit(date,date,text),
  public.isys_vacation_decide(uuid,text,text) from public, anon, authenticated;
drop trigger isys_vacation_notify_trigger on public.vacation_requests;

create table foxa_private.vacation_calendar_links (
  organization_id uuid primary key references public.foxa_organizations(id) on delete cascade,
  token uuid not null unique default gen_random_uuid()
);

create function public.foxa_record_vacation(p_start date, p_end date, p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  employee uuid := auth.uid();
  organization uuid := foxa_private.active_organization();
  entry_id uuid;
begin
  if employee is null or not coalesce(foxa_private.can_access_organization(organization), false) then
    raise exception 'Přístup odepřen.';
  end if;
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or p_end < p_start or p_end - p_start > 365 then
    raise exception 'Neplatné období dovolené.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(employee::text || organization::text, 0));
  if exists (
    select 1 from public.vacation_requests r
    where r.user_id=employee and r.organization_id=organization
      and r.status in ('approved','recorded') and r.starts_on <= p_end and r.ends_on >= p_start
  ) then
    raise exception 'Termín se překrývá s již evidovanou dovolenou.';
  end if;
  insert into public.vacation_requests (user_id, organization_id, starts_on, ends_on, days, note, status)
  values (employee, organization, p_start, p_end, public.isys_vacation_workdays(p_start,p_end),
          left(coalesce(p_note,''),2000), 'recorded')
  returning id into entry_id;
  insert into public.vacation_audit(request_id,actor_id,action) values(entry_id,employee,'recorded');
  return entry_id;
end $$;

create function public.foxa_cancel_vacation(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  employee uuid := auth.uid();
  organization uuid := foxa_private.active_organization();
begin
  if employee is null or not coalesce(foxa_private.can_access_organization(organization), false) then
    raise exception 'Přístup odepřen.';
  end if;
  update public.vacation_requests
  set status='cancelled', decided_at=now(), decided_by=employee
  where id=p_id and user_id=employee and organization_id=organization and status='recorded';
  if not found then raise exception 'Záznam nelze zrušit.'; end if;
  insert into public.vacation_audit(request_id,actor_id,action) values(p_id,employee,'cancelled');
end $$;

create function public.foxa_vacation_calendar_link()
returns uuid language plpgsql security definer set search_path='' as $$
declare
  organization uuid := foxa_private.active_organization();
  result uuid;
begin
  if auth.uid() is null or not coalesce(foxa_private.can_access_organization(organization), false) then
    raise exception 'Přístup odepřen.';
  end if;
  insert into foxa_private.vacation_calendar_links (organization_id)
  values (organization) on conflict (organization_id) do nothing;
  select token into result from foxa_private.vacation_calendar_links where organization_id=organization;
  return result;
end $$;

create function foxa_private.vacation_calendar_entries(p_org uuid, p_start date, p_end date)
returns table(id uuid, starts_on date, ends_on date, employee_name text, created_at timestamptz)
language sql stable set search_path='' as $$
  select r.id,r.starts_on,r.ends_on,
    coalesce(nullif(trim(p.display_name),''),nullif(trim(p.full_name),''),'Zaměstnanec'),r.created_at
  from public.vacation_requests r
  left join public.profiles p on p.id=r.user_id
  where r.organization_id=p_org and r.status in ('approved','recorded')
    and r.starts_on<=p_end and r.ends_on>=p_start
  order by r.starts_on,r.id
$$;

create function public.foxa_vacation_calendar(p_start date, p_end date)
returns table(id uuid, starts_on date, ends_on date, employee_name text, created_at timestamptz)
language sql stable security definer set search_path='' as $$
  select e.* from foxa_private.vacation_calendar_entries(foxa_private.active_organization(),p_start,p_end) e
  where auth.uid() is not null and foxa_private.can_access_organization(foxa_private.active_organization())
    and p_end between p_start and p_start+31
$$;

create function public.foxa_vacation_feed(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((
    select jsonb_agg(to_jsonb(e) order by e.starts_on,e.id)
    from foxa_private.vacation_calendar_entries(l.organization_id,current_date-366,current_date+730) e
  ),'[]'::jsonb)
  from foxa_private.vacation_calendar_links l where l.token=p_token
$$;

revoke all on function foxa_private.vacation_calendar_entries(uuid,date,date) from public,anon,authenticated;
revoke all on function public.foxa_record_vacation(date,date,text),public.foxa_cancel_vacation(uuid),
  public.foxa_vacation_calendar_link(),public.foxa_vacation_calendar(date,date),
  public.foxa_vacation_feed(uuid) from public,anon,authenticated;
grant execute on function public.foxa_record_vacation(date,date,text),public.foxa_cancel_vacation(uuid),
  public.foxa_vacation_calendar_link(),public.foxa_vacation_calendar(date,date) to authenticated;
grant execute on function public.foxa_vacation_feed(uuid) to service_role;
create function public.foxa_vacation_balance_days(p_year integer)
returns numeric language sql stable security invoker set search_path='' as $$
  select coalesce(sum(public.isys_vacation_workdays(
    greatest(r.starts_on,make_date(p_year,1,1)),least(r.ends_on,make_date(p_year,12,31))
  )),0)
  from public.vacation_requests r
  where r.user_id=auth.uid() and r.status in ('approved','recorded') and p_year between 1 and 9999
    and r.starts_on <= make_date(p_year,12,31) and r.ends_on >= make_date(p_year,1,1)
$$;
revoke all on function public.foxa_vacation_balance_days(integer) from public,anon;
grant execute on function public.foxa_vacation_balance_days(integer) to authenticated;
notify pgrst,'reload schema';
