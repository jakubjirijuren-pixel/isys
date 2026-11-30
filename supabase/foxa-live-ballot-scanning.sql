alter table public.foxa_live_voters add column if not exists paper_code text;
create unique index if not exists foxa_live_voters_paper_code_idx
  on public.foxa_live_voters(meeting_id, paper_code) where paper_code is not null;

alter table public.foxa_live_motions add column if not exists present_share_at_open numeric;

create or replace function public.foxa_live_snapshot_motion_attendance()
returns trigger language plpgsql set search_path = ''
as $$
begin
  select coalesce(sum(share), 0) into new.present_share_at_open
  from public.foxa_live_voters where meeting_id = new.meeting_id and present;
  return new;
end;
$$;
revoke execute on function public.foxa_live_snapshot_motion_attendance() from public, anon, authenticated;

create trigger foxa_live_snapshot_motion_attendance
before update of state on public.foxa_live_motions
for each row when (new.state = 'open' and old.state is distinct from new.state)
execute function public.foxa_live_snapshot_motion_attendance();

alter table public.foxa_live_ballots drop constraint foxa_live_ballots_source_check;
alter table public.foxa_live_ballots add constraint foxa_live_ballots_source_check
  check (source in ('mobile', 'operator', 'paper'));

create or replace function public.foxa_live_paper_ballot(
  p_meeting uuid, p_motion uuid, p_code text, p_choice text, p_voter uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  meeting public.foxa_live_meetings%rowtype;
  voter public.foxa_live_voters%rowtype;
  saved_choice text;
  code text := nullif(btrim(p_code), '');
  candidates uuid[];
begin
  if auth.uid() is null or public.is_isys_admin() is not true then
    raise exception 'Hlasovací lístky může zpracovávat pouze administrátor.' using errcode = '42501';
  end if;

  select * into meeting from public.foxa_live_meetings
  where id = p_meeting and organization_id = public.foxa_get_active_organization()
  for update;
  if not found or meeting.state = 'closed' then
    raise exception 'Schůze není dostupná pro zápis.';
  end if;

  if p_voter is not null and p_motion is null and p_choice is null then
    if length(code) > 250 or code like 'FOXA-PAPER:%' then
      raise exception 'Použij vlastní kód do 250 znaků bez předpony FOXA-PAPER.';
    end if;
    update public.foxa_live_voters set paper_code = code
    where meeting_id = meeting.id and id = p_voter;
    if not found then raise exception 'Hlasovací záznam nebyl nalezen.'; end if;
    insert into public.foxa_live_audit(meeting_id, actor_id, voter_id, action)
    values (meeting.id, auth.uid(), p_voter, 'paper_code_updated');
    return jsonb_build_object('status', 'configured');
  end if;

  if meeting.state <> 'open' or p_motion is null or meeting.active_motion is distinct from p_motion
     or not exists (select 1 from public.foxa_live_motions
                    where id = p_motion and meeting_id = meeting.id and state = 'open') then
    raise exception 'Hlasovací bod se změnil nebo byl uzavřen.';
  end if;
  if p_choice is null or p_choice not in ('PRO', 'PROTI', 'ZDRŽEL SE') then
    raise exception 'Vyber schránku.';
  end if;
  if code is null or length(code) > 250 then raise exception 'Neplatný kód lístku.'; end if;

  if code like 'FOXA-PAPER:%' then
    select * into voter from public.foxa_live_voters
    where meeting_id = meeting.id and 'FOXA-PAPER:' || id::text = code;
  else
    select array_agg(id) into candidates from public.foxa_live_voters
    where meeting_id = meeting.id and (paper_code = code or (paper_code is null and unit = code));
    if cardinality(candidates) > 1 then
      raise exception 'Kód odpovídá více záznamům. Přiřaď jim jedinečné kódy nebo použij QR lístky z FOXA.';
    end if;
    select * into voter from public.foxa_live_voters where id = candidates[1];
  end if;
  if voter.id is null then raise exception 'Kód v této schůzi nebyl nalezen.'; end if;
  if not voter.present then raise exception 'Jednotka % nemá potvrzenou účast.', voter.unit; end if;

  insert into public.foxa_live_ballots(motion_id, voter_id, choice, source)
  values (p_motion, voter.id, p_choice, 'paper')
  on conflict (motion_id, voter_id) do nothing;

  if found then
    insert into public.foxa_live_audit(meeting_id, actor_id, voter_id, action, details)
    values (meeting.id, auth.uid(), voter.id, 'paper_vote',
            jsonb_build_object('motion', p_motion, 'choice', p_choice));
    return jsonb_build_object('status', 'recorded', 'unit', voter.unit, 'choice', p_choice);
  end if;

  select choice into saved_choice from public.foxa_live_ballots
  where motion_id = p_motion and voter_id = voter.id;
  return jsonb_build_object('status', case when saved_choice = p_choice then 'duplicate' else 'conflict' end,
                            'unit', voter.unit, 'choice', saved_choice);
exception
  when unique_violation then raise exception 'Tento kód už má přiřazený jiný hlasovací záznam.';
end;
$$;
revoke execute on function public.foxa_live_paper_ballot(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.foxa_live_paper_ballot(uuid, uuid, text, text, uuid) to authenticated;
