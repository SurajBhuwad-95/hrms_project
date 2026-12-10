begin;

create table app_private.candidate_invites (
    id uuid primary key default gen_random_uuid(),
    candidate_id uuid not null references public.candidates(id) on delete cascade,
    token_hash bytea not null unique check (octet_length(token_hash) = 32),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    redeemed_at timestamptz
);
alter table app_private.candidate_invites enable row level security;
create index candidate_invites_candidate_idx on app_private.candidate_invites(candidate_id);

create function public.create_candidate_invite(p_candidate uuid, p_expires_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare
    token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    if p_expires_at is null or p_expires_at <= now() then
        raise exception 'Enter a future expiration time';
    end if;
    perform 1 from public.candidates where id = p_candidate for update;
    if not found then raise exception 'Candidate record unavailable'; end if;
    update app_private.candidate_invites set revoked_at = now()
    where candidate_id = p_candidate and revoked_at is null and redeemed_at is null;
    insert into app_private.candidate_invites (candidate_id, token_hash, created_by, expires_at)
    values (p_candidate, sha256(convert_to(token, 'UTF8')), auth.uid(), p_expires_at);
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (p_candidate, 'Created candidate invitation', auth.jwt()->>'email', auth.uid());
    return token;
end
$$;

create function public.revoke_candidate_invite(p_candidate uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    perform 1 from public.candidates where id = p_candidate for update;
    update app_private.candidate_invites set revoked_at = now()
    where candidate_id = p_candidate and revoked_at is null and redeemed_at is null;
    if found then
        insert into public.audit (candidate_id, action, actor, actor_id)
        values (p_candidate, 'Revoked candidate invitation', auth.jwt()->>'email', auth.uid());
    end if;
end
$$;

revoke all on function public.create_candidate_invite(uuid, timestamptz) from public, anon;
revoke all on function public.revoke_candidate_invite(uuid) from public, anon;
grant execute on function public.create_candidate_invite(uuid, timestamptz) to authenticated;
grant execute on function public.revoke_candidate_invite(uuid) to authenticated;

commit;
