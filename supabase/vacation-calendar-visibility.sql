create table foxa_private.vacation_calendar_hidden_employees (
  organization_id uuid not null references public.foxa_organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (organization_id, user_id)
);

alter table foxa_private.vacation_calendar_hidden_employees enable row level security;
revoke all on foxa_private.vacation_calendar_hidden_employees from public, anon, authenticated;

create function foxa_private.can_manage_vacation_calendar(p_org uuid)
returns boolean
language sql stable set search_path = '' as $$
  select foxa_private.can_access_organization(p_org) and (
    foxa_private.is_system_administrator()
    or public.is_isys_admin()
    or exists (
      select 1 from public.foxa_organization_members
      where organization_id = p_org and user_id = auth.uid() and role = 'organization_admin'
    )
  )
$$;
revoke all on function foxa_private.can_manage_vacation_calendar(uuid) from public, anon, authenticated;

create function public.foxa_vacation_calendar_visibility()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  organization uuid := foxa_private.active_organization();
  employees jsonb := '[]'::jsonb;
  hidden jsonb;
  can_manage boolean;
begin
  if organization is null or not foxa_private.can_access_organization(organization) then
    raise exception 'Organizace není dostupná.';
  end if;
  can_manage := foxa_private.can_manage_vacation_calendar(organization);
  if can_manage then
    select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'name',
      coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.full_name), ''), 'Zaměstnanec'))), '[]'::jsonb)
    into employees
    from public.foxa_organization_members m
    left join public.profiles p on p.id = m.user_id
    where m.organization_id = organization;
  end if;
  select coalesce(jsonb_agg(user_id), '[]'::jsonb) into hidden
  from foxa_private.vacation_calendar_hidden_employees where organization_id = organization;
  return jsonb_build_object('can_manage', can_manage, 'employees', employees, 'hidden', hidden);
end;
$$;

create function public.foxa_set_vacation_calendar_hidden(p_user_id uuid, p_hidden boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  organization uuid := foxa_private.active_organization();
begin
  if organization is null or not foxa_private.can_manage_vacation_calendar(organization) then
    raise exception 'Viditelnost může měnit pouze administrátor.';
  end if;
  if p_hidden is null or not exists (
    select 1 from public.foxa_organization_members
    where organization_id = organization and user_id = p_user_id
  ) then
    raise exception 'Zaměstnanec v této organizaci nebyl nalezen.';
  end if;
  if p_hidden then
    insert into foxa_private.vacation_calendar_hidden_employees (organization_id, user_id)
    values (organization, p_user_id) on conflict do nothing;
  else
    delete from foxa_private.vacation_calendar_hidden_employees
    where organization_id = organization and user_id = p_user_id;
  end if;
end;
$$;

revoke all on function public.foxa_vacation_calendar_visibility(),
  public.foxa_set_vacation_calendar_hidden(uuid,boolean) from public, anon;
grant execute on function public.foxa_vacation_calendar_visibility(),
  public.foxa_set_vacation_calendar_hidden(uuid,boolean) to authenticated;
notify pgrst, 'reload schema';
