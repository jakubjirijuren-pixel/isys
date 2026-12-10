begin;

alter table public.foxa_supplier_directory_contacts
  add column if not exists remeslo_organization_id uuid;

alter table public.key_loans
  add column if not exists supplier_contact_id uuid,
  add column if not exists remeslo_organization_id uuid;

create index if not exists key_loans_remeslo_active_idx
  on public.key_loans (remeslo_organization_id, loaned_at desc, id)
  where returned_at is null and remeslo_organization_id is not null;

create or replace function foxa_private.set_key_loan_supplier()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.supplier_contact_id is distinct from old.supplier_contact_id
       or new.remeslo_organization_id is distinct from old.remeslo_organization_id
       or (old.supplier_contact_id is not null and new.organization_id is distinct from old.organization_id) then
      raise exception 'Dodavatele uložené výpůjčky nelze změnit.';
    end if;
    return new;
  end if;
  new.remeslo_organization_id := null;
  if new.supplier_contact_id is not null then
    select c.remeslo_organization_id into new.remeslo_organization_id
    from public.foxa_supplier_directory_contacts c
    where c.id = new.supplier_contact_id
      and c.organization_id = coalesce(new.organization_id, foxa_private.active_organization());
    if not found then
      raise exception 'Dodavatelský kontakt není dostupný v aktivní organizaci.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function foxa_private.set_key_loan_supplier() from public, anon, authenticated;
drop trigger if exists foxa_set_key_loan_supplier on public.key_loans;
create trigger foxa_set_key_loan_supplier
  before insert or update on public.key_loans
  for each row execute function foxa_private.set_key_loan_supplier();

CREATE OR REPLACE FUNCTION public.foxa_delegated_key_loan_create(p_payload jsonb)
 RETURNS key_loans
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE s public.foxa_delegation_sessions%ROWTYPE; result public.key_loans%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_isys_admin() THEN RAISE EXCEPTION 'Administrator required'; END IF;
 SELECT * INTO s FROM public.foxa_delegation_sessions WHERE administrator_id=auth.uid() AND ended_at IS NULL AND started_at>now()-interval '12 hours' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'No active delegation'; END IF;
 IF (p_payload->>'building_id') IS NULL OR NOT EXISTS(SELECT 1 FROM public.buildings WHERE id=(p_payload->>'building_id')::uuid) THEN RAISE EXCEPTION 'Invalid building'; END IF;
 IF coalesce(length(trim(p_payload->>'borrower_name')),0)=0 THEN RAISE EXCEPTION 'Borrower required'; END IF;
 INSERT INTO public.key_loans(building_id,key_description,borrower_name,loaned_at,handover_date_explicit,notes,issued_by,protocol_type,borrower_phone,borrower_company,borrower_email,handover_signer_name,return_office,return_due_at,supplier_contact_id)
 VALUES((p_payload->>'building_id')::uuid,p_payload->>'key_description',p_payload->>'borrower_name',coalesce((p_payload->>'loaned_at')::timestamptz,now()),coalesce((p_payload->>'handover_date_explicit')::boolean,false),p_payload->>'notes',s.represented_user_id,p_payload->>'protocol_type',p_payload->>'borrower_phone',p_payload->>'borrower_company',p_payload->>'borrower_email',p_payload->>'handover_signer_name',nullif(trim(p_payload->>'return_office'),''),(p_payload->>'return_due_at')::timestamptz,(p_payload->>'supplier_contact_id')::uuid)
 RETURNING * INTO result;
 RETURN result;
END $function$
;

CREATE OR REPLACE FUNCTION public.foxa_bulk_key_loan_create(p_borrower text, p_phone text, p_company text, p_email text, p_office text, p_note text, p_items jsonb)
 RETURNS TABLE(loan_id uuid, group_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_group uuid:=gen_random_uuid();v_item jsonb;v_building uuid;v_description text;v_count int;v_user uuid:=auth.uid();v_loan uuid;
begin
 if v_user is null or not exists(select 1 from public.user_roles where user_id=v_user and role in ('admin','technician','referent')) then raise exception 'Nedostatecna opravneni'; end if;
 if length(trim(coalesce(p_borrower,'')))<2 or length(p_borrower)>200 then raise exception 'Vyplnte jmeno vypujcitele'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<2 or jsonb_array_length(p_items)>30 then raise exception 'Vyberte 2 az 30 objektu'; end if;
 if exists(select 1 from jsonb_array_elements(p_items) e where nullif(e->>'building_id','') is null or length(trim(coalesce(e->>'description','')))<2 or length(e->>'description')>500) then raise exception 'U kazdeho objektu uvedte klice'; end if;
 if (select count(distinct e->>'building_id') from jsonb_array_elements(p_items) e)<>jsonb_array_length(p_items) then raise exception 'Kazdy objekt smi byt uveden jednou'; end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
  v_building:=(v_item->>'building_id')::uuid;v_description:=trim(v_item->>'description');
  if not exists(select 1 from public.buildings where id=v_building and organization_id=foxa_private.active_organization()) then raise exception 'Objekt nebyl nalezen'; end if;
  insert into public.key_loans(building_id,key_description,borrower_name,loaned_at,handover_date_explicit,notes,issued_by,protocol_type,borrower_phone,borrower_company,borrower_email,return_office,batch_id,return_due_at,supplier_contact_id)
  values(v_building,v_description,trim(p_borrower),now(),true,nullif(trim(coalesce(p_note,'')),''),v_user,'standard',nullif(trim(coalesce(p_phone,'')),''),nullif(trim(coalesce(p_company,'')),''),nullif(trim(coalesce(p_email,'')),''),nullif(trim(coalesce(p_office,'')),''),v_group,nullif(v_item->>'return_due_at','')::timestamptz,nullif(v_item->>'supplier_contact_id','')::uuid)
  returning id into v_loan;
  loan_id:=v_loan;group_id:=v_group;return next;
 end loop;
end $function$;

create or replace function public.foxa_remeslo_key_loans(p_organization_id uuid, p_offset integer)
returns table (id uuid, object text, description text, borrower_name text,
  loaned_at timestamptz, return_due_at timestamptz, return_office text)
language sql stable security invoker set search_path = '' as $$
  select l.id,
    concat_ws(' · ', nullif(b.object_number, ''), coalesce(nullif(b.name, ''), b.address)),
    coalesce(nullif(l.key_description, ''), k.label),
    l.borrower_name, l.loaned_at, l.return_due_at, l.return_office
  from public.key_loans l
  join public.foxa_supplier_directory_contacts c
    on c.id = l.supplier_contact_id and c.organization_id = l.organization_id
    and c.remeslo_organization_id = l.remeslo_organization_id
  left join public.keys k on k.id = l.key_id and k.organization_id = l.organization_id
  join public.buildings b on b.id = coalesce(l.building_id, k.building_id)
    and b.organization_id = l.organization_id
  where l.remeslo_organization_id = p_organization_id and l.returned_at is null
  order by l.loaned_at desc, l.id
  limit 250 offset greatest(p_offset, 0)
$$;
revoke all on function public.foxa_remeslo_key_loans(uuid, integer) from public, anon, authenticated;
grant execute on function public.foxa_remeslo_key_loans(uuid, integer) to service_role;
notify pgrst, 'reload schema';

commit;
