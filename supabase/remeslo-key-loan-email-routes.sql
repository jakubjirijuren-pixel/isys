begin;

create table if not exists public.foxa_key_loan_email_routes (
  foxa_organization_id uuid not null references public.foxa_organizations(id) on delete cascade,
  email_domain text not null check (email_domain ~ '^[a-z0-9-]+([.][a-z0-9-]+)+$'),
  remeslo_organization_id uuid not null,
  primary key (foxa_organization_id, email_domain)
);
alter table public.foxa_key_loan_email_routes enable row level security;
revoke all on table public.foxa_key_loan_email_routes from public, anon, authenticated;
grant select on table public.foxa_key_loan_email_routes to service_role;
create index if not exists foxa_key_loan_email_routes_destination_idx
  on public.foxa_key_loan_email_routes (remeslo_organization_id);

create or replace function public.foxa_remeslo_key_loans(p_organization_id uuid, p_offset integer)
returns table (id uuid, object text, description text, borrower_name text,
  loaned_at timestamptz, return_due_at timestamptz, return_office text)
language sql stable security invoker set search_path = '' as $$
  select l.id,
    concat_ws(' · ', nullif(b.object_number, ''), coalesce(nullif(b.name, ''), b.address)),
    coalesce(nullif(l.key_description, ''), k.label),
    l.borrower_name, l.loaned_at, l.return_due_at, l.return_office
  from public.key_loans l
  left join public.keys k on k.id = l.key_id and k.organization_id = l.organization_id
  join public.buildings b on b.id = coalesce(l.building_id, k.building_id)
    and b.organization_id = l.organization_id
  where l.returned_at is null and (
    (l.remeslo_organization_id = p_organization_id and exists (
      select 1 from public.foxa_supplier_directory_contacts c
      where c.id = l.supplier_contact_id and c.organization_id = l.organization_id
        and c.remeslo_organization_id = l.remeslo_organization_id
    ))
    or (l.remeslo_organization_id is null
      and btrim(l.borrower_email) ~ '^[^@[:space:],;]+@[^@[:space:],;]+$'
      and exists (
        select 1 from public.foxa_key_loan_email_routes r
        where r.foxa_organization_id = l.organization_id
          and r.email_domain = lower(split_part(btrim(l.borrower_email), '@', 2))
          and r.remeslo_organization_id = p_organization_id
      )
    )
  )
  order by l.loaned_at desc, l.id
  limit 250 offset greatest(p_offset, 0)
$$;
revoke all on function public.foxa_remeslo_key_loans(uuid, integer) from public, anon, authenticated;
grant execute on function public.foxa_remeslo_key_loans(uuid, integer) to service_role;
notify pgrst, 'reload schema';

commit;
