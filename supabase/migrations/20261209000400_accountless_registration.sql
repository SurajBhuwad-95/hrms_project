begin;

create table public.candidate_registrations (
    candidate_id uuid primary key references public.candidates(id),
    application jsonb not null check (jsonb_typeof(application) = 'object'),
    consent_version text not null,
    submitted_at timestamptz not null default now()
);
alter table public.candidate_registrations enable row level security;
revoke all on public.candidate_registrations from anon, authenticated;
grant select on public.candidate_registrations to authenticated;
create policy registration_staff_read on public.candidate_registrations for select to authenticated
    using ((select app_private.staff_role()) is not null);

-- Keep the previous RPC signature usable by the existing app during migration.
create or replace function public.create_candidate_invite(p_candidate uuid, p_expires_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare
    token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    created timestamptz := clock_timestamp();
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    perform 1 from public.candidates where id = p_candidate and review_status in
        ('Invitation Created', 'Registration Pending', 'Registration In Progress') for update;
    if not found then raise exception 'Candidate is not awaiting registration'; end if;
    update app_private.candidate_invites set revoked_at = created
    where candidate_id = p_candidate and revoked_at is null and redeemed_at is null;
    insert into app_private.candidate_invites (candidate_id, token_hash, created_by, created_at, expires_at)
    values (p_candidate, sha256(convert_to(token, 'UTF8')), auth.uid(), created, created + interval '168 hours');
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (p_candidate, 'Created seven-day candidate invitation', auth.jwt()->>'email', auth.uid());
    return token;
end
$$;

create function public.candidate_invite_status(p_candidate uuid)
returns table (created_at timestamptz, expires_at timestamptz, status text)
language sql stable security definer set search_path = '' as $$
    select i.created_at, i.expires_at, case when i.redeemed_at is not null then 'Submitted'
      when i.revoked_at is not null then 'Revoked' when i.expires_at <= now() then 'Expired' else 'Active' end
    from app_private.candidate_invites i
    where i.candidate_id = p_candidate and app_private.staff_role() is not null
    order by i.created_at desc limit 1
$$;

create function public.registration_candidate(p_token text)
returns uuid language sql stable security definer set search_path = '' as $$
    select i.candidate_id from app_private.candidate_invites i join public.candidates c on c.id = i.candidate_id
    where i.token_hash = sha256(convert_to(p_token, 'UTF8')) and i.expires_at > now()
      and i.revoked_at is null and i.redeemed_at is null and c.review_status in
        ('Invitation Created', 'Registration Pending', 'Registration In Progress')
$$;

create function public.submit_candidate_registration(p_token text, p_application jsonb, p_files jsonb, p_consent text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid := public.registration_candidate(p_token);
begin
    if candidate is null then raise exception 'Invitation unavailable'; end if;
    perform 1 from public.candidates where id = candidate for update;
    if public.registration_candidate(p_token) is distinct from candidate then raise exception 'Invitation unavailable'; end if;
    insert into public.candidate_registrations(candidate_id, application, consent_version)
    values (candidate, p_application, p_consent);
    update public.candidates set review_status = 'Registration Submitted',
        details = details || jsonb_build_object('name', concat_ws(' ', p_application->>'first_name',
            nullif(p_application->>'middle_name',''), p_application->>'last_name'), 'email', p_application->>'email',
            'phone', p_application->>'mobile', 'address', p_application->>'current_address')
        where id = candidate;
    insert into public.documents(candidate_id, kind, path, name)
      select candidate, f.kind, f.path, f.name from jsonb_to_recordset(p_files) as f(kind text, path text, name text);
    update app_private.candidate_invites set redeemed_at = now() where token_hash = sha256(convert_to(p_token, 'UTF8'));
    insert into public.audit(candidate_id, action) values (candidate, 'Candidate registration submitted');
    return candidate;
end
$$;

revoke all on function public.candidate_invite_status(uuid) from public, anon;
grant execute on function public.candidate_invite_status(uuid) to authenticated;
revoke all on function public.registration_candidate(text) from public, anon, authenticated;
revoke all on function public.submit_candidate_registration(text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.registration_candidate(text) to service_role;
grant execute on function public.submit_candidate_registration(text, jsonb, jsonb, text) to service_role;

commit;
