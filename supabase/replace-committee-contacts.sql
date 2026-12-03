create or replace function public.foxa_replace_committee_contacts(p_contacts jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  building_ids uuid[];
  target_building_id uuid;
  imported_count integer;
begin
  if not coalesce(public.is_isys_admin(), false) then
    raise exception 'Import kontaktů je dostupný pouze administrátorům.' using errcode = '42501';
  end if;

  select array_agg(distinct contact.building_id order by contact.building_id)
  into building_ids
  from jsonb_to_recordset(p_contacts) as contact(building_id uuid);

  if building_ids is null then
    return 0;
  end if;

  if (select count(*) from public.buildings where id = any(building_ids)) <> cardinality(building_ids) then
    raise exception 'Některý objekt z importu není v aktuálním družstvu dostupný.';
  end if;

  -- Serialize imports that touch the same buildings. The sorted IDs give a consistent lock order.
  foreach target_building_id in array building_ids loop
    perform pg_advisory_xact_lock(hashtextextended('foxa_committee:' || target_building_id::text, 0));
  end loop;

  with removed as (
    delete from public.foxa_building_committee_contacts
    where building_id = any(building_ids)
    returning building_id, full_name, position, key_loan_email_enabled
  ), preferences as (
    select building_id, lower(btrim(full_name)) as full_name,
           lower(btrim(coalesce(position, ''))) as position,
           bool_and(key_loan_email_enabled) as email_enabled
    from removed
    group by 1, 2, 3
  )
  insert into public.foxa_building_committee_contacts
    (building_id, organization_id, full_name, position, phone, email, key_loan_email_enabled)
  select contact.building_id, building.organization_id, contact.full_name,
         contact.position, contact.phone, contact.email, coalesce(preferences.email_enabled, true)
  from jsonb_to_recordset(p_contacts)
    as contact(building_id uuid, full_name text, position text, phone text, email text)
  join public.buildings building on building.id = contact.building_id
  left join preferences on preferences.building_id = contact.building_id
    and preferences.full_name = lower(btrim(contact.full_name))
    and preferences.position = lower(btrim(coalesce(contact.position, '')));

  get diagnostics imported_count = row_count;
  if imported_count <> jsonb_array_length(p_contacts) then
    raise exception 'Nepodařilo se uložit všechny kontakty.';
  end if;

  return imported_count;
end;
$$;

revoke execute on function public.foxa_replace_committee_contacts(jsonb) from public, anon;
grant execute on function public.foxa_replace_committee_contacts(jsonb) to authenticated;
