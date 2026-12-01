create table foxa_private.vacation_outlook_mail_settings (
  organization_id uuid primary key references public.foxa_organizations(id) on delete cascade,
  recipient text not null,
  enabled boolean not null default false
);

create table foxa_private.vacation_outlook_mail_queue (
  id bigint generated always as identity primary key,
  vacation_id uuid not null,
  organization_id uuid not null references foxa_private.vacation_outlook_mail_settings(organization_id),
  action text not null check (action in ('create', 'cancel')),
  payload jsonb not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease uuid,
  claimed boolean not null default false,
  sent_at timestamptz,
  unique (vacation_id, action)
);

create function foxa_private.queue_vacation_outlook_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mail_action text;
  employee text;
begin
  if not exists (
    select 1 from foxa_private.vacation_outlook_mail_settings where organization_id = new.organization_id
  ) then return new; end if;
  if tg_op = 'INSERT' and new.status = 'recorded' then
    mail_action := 'create';
  elsif tg_op = 'UPDATE' then
    if old.status = 'recorded' and new.status = 'cancelled' then mail_action := 'cancel'; end if;
  end if;
  if mail_action is null then return new; end if;

  select coalesce(nullif(trim(display_name), ''), nullif(trim(full_name), ''), 'Zaměstnanec')
  into employee from public.profiles where id = new.user_id;

  insert into foxa_private.vacation_outlook_mail_queue (vacation_id, organization_id, action, payload)
  values (new.id, new.organization_id, mail_action, jsonb_build_object(
    'action', mail_action, 'vacationId', new.id, 'displayName', coalesce(employee, 'Zaměstnanec'),
    'startDate', new.starts_on, 'endDateExclusive', new.ends_on + 1
  )) on conflict (vacation_id, action) do nothing;
  return new;
end $$;

create trigger foxa_vacation_outlook_mail_queue
after insert or update of status on public.vacation_requests
for each row execute function foxa_private.queue_vacation_outlook_mail();

create function foxa_private.dispatch_vacation_outlook_mail()
returns void language sql set search_path = '' as $$
  with ready as (
    select q.id
    from foxa_private.vacation_outlook_mail_queue q
    join foxa_private.vacation_outlook_mail_settings s using (organization_id)
    where s.enabled and q.sent_at is null and q.attempts < 12 and q.next_attempt_at <= now()
      and not exists (
        select 1 from foxa_private.vacation_outlook_mail_queue earlier
        where earlier.vacation_id = q.vacation_id and earlier.id < q.id and earlier.sent_at is null
      )
    order by q.id limit 10 for update of q skip locked
  ), leased as (
    update foxa_private.vacation_outlook_mail_queue q
    set lease = gen_random_uuid(), claimed = false, attempts = q.attempts + 1,
      next_attempt_at = now() + make_interval(mins => least(60, (1 << least(q.attempts, 6))))
    from ready where q.id = ready.id returning q.lease
  )
  select net.http_post(
    url := 'https://qcbyjxovnffdruiznlnt.supabase.co/functions/v1/foxa-vacation-mail',
    body := jsonb_build_object('lease', lease),
    timeout_milliseconds := 55000
  ) from leased;
$$;

create function public.foxa_take_vacation_outlook_mail(p_lease uuid)
returns jsonb language sql security definer set search_path = '' as $$
  update foxa_private.vacation_outlook_mail_queue q
  set claimed = true, next_attempt_at = greatest(q.next_attempt_at, now() + interval '2 minutes')
  from foxa_private.vacation_outlook_mail_settings s
  where q.organization_id = s.organization_id and s.enabled and q.lease = p_lease and not q.claimed and q.sent_at is null
  returning q.payload || jsonb_build_object('recipient', s.recipient)
$$;

create function public.foxa_finish_vacation_outlook_mail(p_lease uuid)
returns void language sql security definer set search_path = '' as $$
  update foxa_private.vacation_outlook_mail_queue
    set sent_at = now(), lease = null
    where lease = p_lease and claimed and sent_at is null;
$$;

revoke all on function public.foxa_take_vacation_outlook_mail(uuid),
  public.foxa_finish_vacation_outlook_mail(uuid) from public, anon, authenticated;
grant execute on function public.foxa_take_vacation_outlook_mail(uuid),
  public.foxa_finish_vacation_outlook_mail(uuid) to service_role;
revoke all on function foxa_private.dispatch_vacation_outlook_mail() from public, anon, authenticated;

insert into foxa_private.vacation_outlook_mail_settings (organization_id, recipient)
select id, 'sluzebnicek@sbd8.cz' from public.foxa_organizations where slug = 'sbd-praha-8';

select cron.schedule('foxa-vacation-outlook-mail', '* * * * *',
  'select foxa_private.dispatch_vacation_outlook_mail()');
notify pgrst, 'reload schema';
