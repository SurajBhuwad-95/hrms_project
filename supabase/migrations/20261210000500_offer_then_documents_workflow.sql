begin;

-- New required order: offer acceptance -> document registration -> HR verification -> appointment.
create or replace function public.create_candidate_invite(p_candidate uuid, p_expires_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare
    token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    created timestamptz := clock_timestamp();
begin
    if app_private.staff_role() is null then raise exception 'Staff access required' using errcode = '42501'; end if;
    -- Legacy registration-pending records remain callable for migration/backfill tests;
    -- the HR UI exposes this action only after Offer Accepted.
    perform 1 from public.candidates where id = p_candidate and review_status in ('Offer Accepted','Invitation Created','Registration Pending','Registration In Progress') for update;
    if not found then raise exception 'The offer must be accepted before collecting candidate documents'; end if;
    update app_private.candidate_invites set revoked_at = created
      where candidate_id = p_candidate and revoked_at is null and redeemed_at is null;
    insert into app_private.candidate_invites(candidate_id, token_hash, created_by, created_at, expires_at)
      values (p_candidate, sha256(convert_to(token,'UTF8')), auth.uid(), created, created + interval '168 hours');
    insert into public.audit(candidate_id, action, actor, actor_id)
      values (p_candidate, 'Created document-registration link after offer acceptance', auth.jwt()->>'email', auth.uid());
    return token;
end $$;

create or replace function public.accept_offer(p_letter uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare candidate uuid := public.current_candidate(); accepted timestamptz;
begin
    if candidate is null then raise exception 'Verified candidate access required' using errcode = '42501'; end if;
    perform 1 from public.candidates where id = candidate for update;
    select accepted_at into accepted from public.letters where id = p_letter and candidate_id = candidate;
    if accepted is not null then return accepted; end if;
    if not exists (select 1 from public.my_letters() where id = p_letter and can_accept) then raise exception 'This offer is unavailable for acceptance'; end if;
    update public.letters set accepted_at = now() where id = p_letter returning accepted_at into accepted;
    update public.candidates set review_status = 'Offer Accepted' where id = candidate;
    insert into public.audit(candidate_id, action, actor, actor_id)
      values (candidate, 'Candidate accepted Offer', auth.jwt()->>'email', auth.uid());
    return accepted;
end $$;

create or replace function public.publish_letter(p_letter uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare candidate uuid; kind text; current_status text;
begin
    if app_private.staff_role() is null then raise exception 'Staff access required' using errcode = '42501'; end if;
    select l.candidate_id, l.kind into candidate, kind from public.letters l where l.id = p_letter;
    select review_status into current_status from public.candidates where id = candidate for update;
    if candidate is null then raise exception 'Letter not found'; end if;
    if not exists (select 1 from public.candidate_accounts a join auth.users u on u.id=a.user_id where a.candidate_id=candidate and u.email_confirmed_at is not null) then
      raise exception 'Link the candidate verified account before publishing';
    end if;
    if kind = 'Appointment' and current_status not in ('Documents Verified','Selected') then
      raise exception 'Verify candidate documents before sending the appointment letter';
    end if;
    if kind = 'Appointment' and not exists (select 1 from public.letters ol where ol.candidate_id=candidate and ol.kind='Offer' and ol.accepted_at is not null) then
      raise exception 'The candidate must accept the offer before receiving the appointment letter';
    end if;
    update public.letters l set released_at=now(), status='Awaiting signature'
      where l.id=p_letter and l.status='Approved' and l.released_at is null
      and not exists (select 1 from public.letters newer where newer.candidate_id=candidate and newer.kind=l.kind and newer.version>l.version);
    if not found then raise exception 'Only the latest approved version can be published'; end if;
end $$;

commit;
