begin;

alter table public.candidates add column review_status text not null default 'Registration Pending'
    check (review_status in ('Invitation Created', 'Registration Pending', 'Registration In Progress',
        'Registration Submitted', 'Documents Under Verification', 'Documents Verified', 'Selected', 'Not Selected',
        'Offer Letter Generated', 'Offer Letter Sent', 'Offer Accepted', 'Offer Declined',
        'Appointment Letter Generated', 'Appointment Letter Sent', 'Onboarded'));

alter table public.documents add column verified_at timestamptz;
alter table public.documents add column verified_by uuid references auth.users(id);

create function public.verify_candidate_document(p_document uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    update public.documents set verified_at = now(), verified_by = auth.uid()
    where id = p_document and verified_at is null returning candidate_id into candidate;
    if found then
        insert into public.audit (candidate_id, action, actor, actor_id)
        values (candidate, 'Verified candidate document ' || p_document, auth.jwt()->>'email', auth.uid());
    end if;
end
$$;

create function public.update_candidate_review(p_candidate uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
    previous text;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    select review_status into previous from public.candidates where id = p_candidate for update;
    if not found then raise exception 'Candidate record unavailable'; end if;
    if previous = p_status then return; end if;
    if not coalesce(
        (previous in ('Registration Pending', 'Registration Submitted') and p_status = 'Documents Under Verification')
        or (previous = 'Documents Under Verification' and p_status = 'Documents Verified')
        or (previous = 'Documents Verified' and p_status in ('Selected', 'Not Selected')), false
    ) then
        raise exception 'This candidate status change is not available';
    end if;
    if p_status = 'Documents Verified' and (
        not exists (select 1 from public.documents where candidate_id = p_candidate)
        or exists (select 1 from public.documents where candidate_id = p_candidate and verified_at is null)
    ) then
        raise exception 'Verify the uploaded documents before completing review';
    end if;
    update public.candidates set review_status = p_status where id = p_candidate;
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (p_candidate, previous || ' → ' || p_status, auth.jwt()->>'email', auth.uid());
end
$$;

revoke all on function public.verify_candidate_document(uuid) from public, anon;
revoke all on function public.update_candidate_review(uuid, text) from public, anon;
grant execute on function public.verify_candidate_document(uuid) to authenticated;
grant execute on function public.update_candidate_review(uuid, text) to authenticated;

commit;
